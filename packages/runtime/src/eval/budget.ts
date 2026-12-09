import { AxiomError, assertNever } from '../model/errors.js';
import { childNodes } from '../model/expr-children.js';
import { toContextRootKey } from '../model/types.js';
import type {
  CompiledField,
  CompiledSuggestion,
  ContextRoot,
  ExprNode,
  WireValue,
} from '../model/types.js';
import type { EvaluationInput } from '../model/access.js';
import type { CompiledSchema } from '../model/schema.js';
import { isRecord } from '../model/values.js';
import { noteArtifactStaticDerivation } from './state/measurement.js';

/**
 * The cost budget one evaluation pass may spend.
 *
 * A single counter for a whole pass made scale a correctness defect: twelve item rules over
 * thirty thousand rows spent one rule's allowance before the last rules ran, so the later
 * rows were reported `UNKNOWN` on an artifact that is entirely legal. The budget therefore
 * scales with the work the artifact declares — the nodes one rule may visit grow with the
 * rows it addresses — while an absolute pass ceiling keeps a hostile artifact bounded. The
 * cap and the ceiling are budgets, not semantics: crossing one still refuses the evaluation
 * rather than truncating it.
 *
 * A source cap alone does not bound a nesting either: 900 rows of 900 marks is a legal
 * 900-element source evaluated 900 times, 810,000 materialised elements. The ledger therefore
 * charges every element a *nested* comprehension materialises, cumulatively, against the source
 * ceiling `EXPR-17.1.1` states. A nesting whose product stays at or below that ceiling is
 * admitted — 810,000 is inside it — and one above it is refused. The outermost comprehension is
 * charged nothing: it reads the declared source once, which is the work the rule's rows already
 * bought, so charging it would refuse two aggregates over one admissible array. The charge
 * resets with the node allowance at each rule boundary (`beginRule`) and is restored when a
 * nested rule returns, exactly as that allowance is; a pass-wide counter would refuse twelve
 * legal rules that each nest inside the ceiling, the same defect the node allowance fixed.
 * One rule's nesting never spends another's, and the ledger is created by the evaluator, so no
 * counter outlives one pass.
 */

/** Nodes one rule may visit before its rows are addressed. */
const BASE_RULE_NODES = 1_000_000;

/**
 * The nodes one additional declared row buys a rule.
 *
 * A row predicate is a compiled expression bounded by the compiler's token and depth
 * budgets, so its visit count is a small multiple of its node count. 128 leaves room for a
 * predicate several times the size of the one the scale test calls extreme (a 40-conjunct
 * `and`, 121 visits) without letting a hostile artifact spend an unbounded number of visits
 * per row.
 */
const NODE_ALLOWANCE_PER_ROW = 128;

/**
 * The most nodes one pass may visit, however many rules and rows the artifact declares.
 *
 * This is the hostile-artifact backstop, not a limit a declared form should reach: a
 * twelve-rule, thirty-thousand-row form with a 121-visit predicate spends about 44 million
 * visits, which is a third of this ceiling.
 */
const MAX_PASS_NODES = 128_000_000;

/**
 * The most report decisions one pass may produce.
 *
 * A decision is one `rules[]` entry: a whole-record rule answers once, and an item rule answers
 * once per row, so `rules × rows` is the count. The report carries roughly 301 bytes per
 * decision (the measured canonical text of a 100,000-row audit at two item rules is 60.2 MB for
 * 200,000 decisions, a measurement that moves with the rule kind and the record's fields), so a
 * million decisions is about a third of a gigabyte of report — enough for a large artifact to
 * exhaust a device's memory before any node budget notices.
 *
 * 500,000 is chosen from that measurement: two and a half times the measured 100,000-row,
 * two-rule audit (200,000 decisions, 60.2 MB) so the realistic case passes with room for
 * another item rule or two, and about 150 MB of report at the measured bytes per decision —
 * comfortably below the memory a hostile million-row shape would demand. The ceiling is a
 * budget, not truncation: crossing it refuses the evaluation rather than returning a partial
 * report.
 */
const MAX_DECISIONS = 500_000;

/** The smallest comprehension source a rule may iterate, the historical published cap. */
const MIN_COMPREHENSION_ELEMENTS = 10_000;

/**
 * The read-cap for a single comprehension, before any element is bound.
 *
 * At thirty thousand declared rows the historical ten-thousand cap refused a legal
 * aggregate and surfaced it as an engine error. The cap now follows the declared rows —
 * a comprehension may iterate the record the artifact declares — with the historical floor
 * for a source no declaration backs (a list literal). The ceiling stops a hostile literal
 * from materialising an unbounded binding list; the node budget still bounds the work.
 */
const MAX_COMPREHENSION_ELEMENTS = 1_000_000;

/** The budget one pass runs under. */
export interface EvaluationBudget {
  /** Nodes one rule may visit. */
  readonly perRule: number;
  /** Nodes the whole pass may visit. */
  readonly total: number;
  /** Elements one comprehension source may carry before its first binding. */
  readonly elements: number;
  /**
   * Elements one rule may materialise across every nested comprehension it evaluates.
   *
   * This is the ceiling `EXPR-17.1.1` states, not the per-source allowance in `elements`: one
   * source at the ceiling is legal, and the cumulative charge exists to stop a nesting from
   * multiplying past it. 900 rows of 900 marks is 810,000 and admitted; 1,200 rows of 1,200
   * marks is 1,440,000 and refused.
   */
  readonly nestedElements: number;
  /**
   * Report entries one pass may produce, `rules × rows`.
   *
   * This is its own dimension because the report is the allocation nobody watches: the node
   * budget bounds the work an expression does, and this bounds the evidence the report retains
   * after every rule has run.
   */
  readonly decisions: number;
}

/** The largest declared row count one budget will scale for. */
function declaredRowsWithinCeiling(rows: number): number {
  return Math.min(MAX_COMPREHENSION_ELEMENTS, rows);
}

/** The raw value at a dotted path of the submitted record, without reading it as a field. */
function rawAt(values: Readonly<Record<string, unknown>>, path: string): unknown {
  let current: unknown = values;
  for (const segment of path.split('.')) {
    if (!isRecord(current) || !Object.hasOwn(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

/**
 * The rows the record declares: the summed length of every declared array.
 *
 * This is what the budget scales with. It is read from the raw submission rather than through
 * the record reader, so measuring the budget does not validate, copy or mark considered the
 * values the evaluation is about to read.
 */
export function declaredRowCount(
  fields: readonly CompiledField[] | undefined,
  values: Readonly<Record<string, unknown>>,
): number {
  let rows = 0;
  const visit = (members: readonly CompiledField[], prefix: string): void => {
    for (const field of members) {
      const path = prefix === '' ? field.fieldId : `${prefix}.${field.fieldId}`;
      if (field.primitive === 'array') {
        const raw = rawAt(values, path);
        if (Array.isArray(raw)) rows += raw.length;
        // An item's own arrays are per row; the row count is the container's length, and a
        // nested array is bounded by the node budget when it is actually iterated.
        continue;
      }
      visit(field.fields ?? [], path);
    }
  };
  visit(fields ?? [], '');
  return rows;
}

/** The rows a declared context array contributes, read from the raw context values. */
export function contextRowCount(
  roots: readonly ContextRoot[] | undefined,
  context: Readonly<Record<string, unknown>> | undefined,
): number {
  let rows = 0;
  for (const root of roots ?? []) {
    if (root.primitive !== 'array') continue;
    const raw = context?.[toContextRootKey(root.path)];
    if (Array.isArray(raw)) rows += raw.length;
  }
  return rows;
}

/**
 * The budget an artifact's declared shape earns: one rule's allowance scales with the rows
 * it addresses, and the pass ceiling is the sum of those allowances, bounded.
 */
export function evaluationBudget(rows: number, ruleCount: number): EvaluationBudget {
  const declared = declaredRowsWithinCeiling(rows);
  const perRule = Math.max(BASE_RULE_NODES, declared * NODE_ALLOWANCE_PER_ROW);
  const total = Math.min(MAX_PASS_NODES, Math.max(perRule, Math.max(1, ruleCount) * perRule));
  return {
    perRule,
    total,
    elements: Math.max(MIN_COMPREHENSION_ELEMENTS, declared),
    // The ceiling, not the per-source allowance: `elements` can be the 10,000 literal floor on
    // a small record, and a legal 900×900 nesting is 810,000 elements. `EXPR-17.1.1` admits a
    // source up to the ceiling, so a nesting is charged against that same ceiling.
    nestedElements: MAX_COMPREHENSION_ELEMENTS,
    decisions: MAX_DECISIONS,
  };
}

/** The budget a caller that declares no work runs under: one standalone expression. */
export const STANDALONE_BUDGET: EvaluationBudget = evaluationBudget(0, 1);

/** The rule-like allowance units one expression earns, weighted by its actual AST size. */
function expressionCostUnits(node: ExprNode): number {
  let nodes = 0;
  const pending = [node];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined) break;
    nodes += 1;
    for (const child of childNodes(current)) pending.push(child);
  }
  return Math.max(1, Math.ceil(nodes / NODE_ALLOWANCE_PER_ROW));
}

/** The allowance units one declared alternative's expressions earn. */
function alternativeCostUnits(suggestions: readonly CompiledSuggestion[] | undefined): number {
  let count = 0;
  for (const suggestion of suggestions ?? []) {
    for (const operation of suggestion.operations) {
      switch (operation.kind) {
        case 'value':
          count += expressionCostUnits(operation.value);
          break;
        case 'append':
          for (const node of Object.values(operation.row)) count += expressionCostUnits(node);
          break;
        case 'null':
        case 'remove':
        case 'removeRow':
          break;
        default:
          assertNever(operation);
      }
    }
  }
  return count;
}

/** The option conditions an artifact declares, each one rule-like work in the pass total. */
function declaredOptionConditionCount(fields: readonly CompiledField[]): number {
  let count = 0;
  for (const field of fields) {
    for (const option of field.options ?? []) {
      if (option.availableWhen !== undefined) count += 1;
    }
    count += declaredOptionConditionCount(field.fields ?? []);
  }
  return count;
}

/** The allowance units an artifact's alternative expressions earn, options included. */
function declaredAlternativeCostUnits(compiled: CompiledSchema): number {
  let count = 0;
  for (const rule of compiled.rules ?? []) count += alternativeCostUnits(rule.suggests);
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      for (const option of field.options ?? []) {
        count += alternativeCostUnits(option.suggests);
      }
      visit(field.fields ?? []);
    }
  };
  visit(compiled.fields);
  return count;
}

/** The budget a compiled artifact earns against one record. */
export function budgetForSchema(
  compiled: CompiledSchema,
  input: EvaluationInput,
): EvaluationBudget {
  return evaluationBudget(
    declaredRowCount(compiled.fields, input.values) +
      contextRowCount(compiled.context?.roots, input.context),
    declaredRuleWeight(compiled),
  );
}

/**
 * The rule-like allowance units one artifact declares.
 *
 * Counting the options and walking every alternative's expression tree is a fact about the
 * artifact alone, so it is computed once per compiled artifact and reused by every pass, every
 * evaluation isolate and every session over it. Only the row count scales with the record.
 */
const RULE_WEIGHTS: WeakMap<CompiledSchema, number> = new WeakMap();

function declaredRuleWeight(compiled: CompiledSchema): number {
  const cached = RULE_WEIGHTS.get(compiled);
  if (cached !== undefined) return cached;
  noteArtifactStaticDerivation();
  const weight =
    (compiled.rules?.length ?? 0) +
    declaredOptionConditionCount(compiled.fields) +
    declaredAlternativeCostUnits(compiled);
  RULE_WEIGHTS.set(compiled, weight);
  return weight;
}

/** The budget dimension a refusal names, so a report can state which limit was crossed. */
export type BudgetDimension = 'rule_nodes' | 'pass_nodes' | 'comprehension_elements' | 'decisions';

/**
 * A refusal that crossed a declared budget.
 *
 * It extends the runtime's own refusal so the evaluator's single error path still carries it,
 * and it keeps the limit and the dimension, which the report states as parameters. Mapping a
 * cost overrun to a bare `ENGINE_ERROR` hid which budget was crossed and by how much.
 */
export class BudgetExceededError extends AxiomError {
  readonly limit: number;
  readonly dimension: BudgetDimension;
  /**
   * The operation that crossed the budget, when the caller can name one.
   *
   * A decision refusal is produced by an item rule or by the report fold, and naming which
   * lets an operator size the right thing — one rule's row count rather than the whole pass —
   * without reading the evaluator.
   */
  readonly operation: string | undefined;

  constructor(dimension: BudgetDimension, limit: number, detail: string, operation?: string) {
    super('COST_BUDGET_EXCEEDED', `${detail} (limit ${String(limit)})`);
    this.name = 'BudgetExceededError';
    this.limit = limit;
    this.dimension = dimension;
    this.operation = operation;
  }
}

/**
 * The work one pass has spent, and the allowance of the rule currently running.
 *
 * A nested rule — `rule_ok` evaluating another rule mid-expression — begins its own
 * allowances and restores the interrupted ones, so one rule's spend never shortens another's.
 * The element charge and the comprehension depth are part of that same boundary: a nested rule
 * starts at depth zero, so a comprehension it evaluates is charged to the nested rule and not to
 * the rule whose body asked about it.
 */
export class NodeLedger {
  private readonly budget: EvaluationBudget;
  private ruleVisited = 0;
  private passVisited = 0;
  private chargedElements = 0;
  private comprehensionDepth = 0;
  private producedDecisions = 0;

  constructor(budget: EvaluationBudget) {
    this.budget = budget;
  }

  /** Starts one rule's allowances, returning the interrupted counters to restore later. */
  beginRule(): RuleAllowance {
    const previous: RuleAllowance = {
      visited: this.ruleVisited,
      charged: this.chargedElements,
      depth: this.comprehensionDepth,
    };
    this.ruleVisited = 0;
    this.chargedElements = 0;
    this.comprehensionDepth = 0;
    return previous;
  }

  /** Restores the allowances of the rule that asked about this one. */
  endRule(previous: RuleAllowance): void {
    this.ruleVisited = previous.visited;
    this.chargedElements = previous.charged;
    this.comprehensionDepth = previous.depth;
  }

  /** Counts one visited node against both allowances. */
  spend(): void {
    this.ruleVisited += 1;
    this.passVisited += 1;
    if (this.ruleVisited > this.budget.perRule) {
      throw new BudgetExceededError(
        'rule_nodes',
        this.budget.perRule,
        'one rule visited more nodes than its rows allow',
      );
    }
    if (this.passVisited > this.budget.total) {
      throw new BudgetExceededError(
        'pass_nodes',
        this.budget.total,
        'the evaluation visited more nodes than this pass allows',
      );
    }
  }

  /** Enters one comprehension, returning the depth it interrupted. */
  beginComprehension(): number {
    const previous = this.comprehensionDepth;
    this.comprehensionDepth = previous + 1;
    return previous;
  }

  /** Leaves one comprehension, restoring the depth it interrupted. */
  endComprehension(previous: number): void {
    this.comprehensionDepth = previous;
  }

  /**
   * Refuses a comprehension source before the first element is bound.
   *
   * This is the per-source cap: one source no listing may exceed, and a list literal is held
   * to the historical 10,000 floor through `elements`.
   */
  refuseElements(count: number): void {
    if (count <= this.budget.elements) return;
    throw new BudgetExceededError(
      'comprehension_elements',
      this.budget.elements,
      'a comprehension source carries more elements than this pass allows',
    );
  }

  /**
   * Counts the elements one nested comprehension materialised, against the rule's cumulative
   * charge.
   *
   * The caller charges only a comprehension that is itself inside another: the outermost one
   * reads the declared source once, which is the work the rule's rows already bought, so two
   * aggregates over one admissible array are not refused. The cumulative ceiling is the source
   * ceiling `EXPR-17.1.1` states, not the per-source allowance, so the 900×900 shape is
   * admitted and a nesting that multiplies past 1,000,000 elements is refused.
   */
  chargeElements(count: number): void {
    this.chargedElements += count;
    if (this.chargedElements <= this.budget.nestedElements) return;
    throw new BudgetExceededError(
      'comprehension_elements',
      this.budget.nestedElements,
      'nested comprehensions materialised more elements than this rule allows',
    );
  }

  /**
   * Refuses a block of report entries before any of them is allocated.
   *
   * An item rule knows its row count before it evaluates the first row, so checking here keeps
   * an over-ceiling shape from allocating a result per row only to throw on the last one. The
   * check does not commit the count; `spendDecisions` records the entries actually produced.
   */
  ensureDecisionRoom(count: number, operation: string): void {
    if (this.producedDecisions + count <= this.budget.decisions) return;
    throw new BudgetExceededError(
      'decisions',
      this.budget.decisions,
      `the ${operation} would produce more report decisions than this evaluation allows`,
      operation,
    );
  }

  /** Counts the report entries one rule produced against the pass-wide decision ceiling. */
  spendDecisions(count: number, operation: string): void {
    this.producedDecisions += count;
    if (this.producedDecisions <= this.budget.decisions) return;
    throw new BudgetExceededError(
      'decisions',
      this.budget.decisions,
      `the ${operation} produced more report decisions than this evaluation allows`,
      operation,
    );
  }
}

/** The counters one rule's allowances interrupted, restored when the rule returns. */
export interface RuleAllowance {
  /** Nodes the interrupted rule had visited. */
  readonly visited: number;
  /** Nested elements the interrupted rule had materialised. */
  readonly charged: number;
  /** Comprehension depth the interrupted rule was evaluating at. */
  readonly depth: number;
}

/**
 * The parameters a report states for a budget refusal, or `undefined` when the error is not
 * one. The report names the limit and the dimension so a reader can size the record or split
 * the expression without reading the evaluator.
 */
export function budgetRefusalParams(
  error: AxiomError,
): Readonly<Record<string, WireValue>> | undefined {
  if (!(error instanceof BudgetExceededError)) return undefined;
  return {
    limit: error.limit,
    dimension: error.dimension,
    ...(error.operation === undefined ? {} : { operation: error.operation }),
  };
}

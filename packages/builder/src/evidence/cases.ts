import {
  AxiomError,
  DATASET_BUILTINS,
  DEFAULT_EVIDENCE_TIER,
  andAll,
  asDecimalString,
  assertNever,
  evaluateForm,
  firingBranch,
  isRecord,
  isWireValue,
  subtractDecimalTexts,
  sumDecimalTexts,
  toContextRootKey,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  Observation,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * Deriving the case a declared gap is asking for.
 *
 * A repair is only evidence if the case it writes holds. An embedded case is a record of values
 * plus the outcome the artifact decides for them, so both members have to come from the artifact:
 * the values from a search over the fields the rule reads, and the expectation from evaluating
 * those values and reading the rule's own result back. This module is that derivation, kept
 * apart from the sentence a repair states so a host can prove the search directly.
 *
 * The search is bounded on purpose. A rule can name context, a table or a capability that a
 * record cannot carry in `values`; a large rule can read more fields than a synchronously
 * requested repair can vary. Both are reported as the reason no case was written rather than
 * papered over with an expectation the rule never reaches — the author is told the check cannot
 * be proved by a test instead of being handed a button that cannot succeed.
 */

/** The two branches publishing asks a rule's own evidence to prove. */
export type EvidenceBranch = 'firing' | 'non_firing';

/** The values one embedded case submits, keyed by top-level field id. */
type CaseValues = Readonly<Record<string, WireValue>>;

/** One case the repair can write: complete, runnable and expected to hold. */
interface SynthesizedCase {
  readonly caseId: string;
  /** What the rule decides for `values`, read back from an evaluation of the artifact. */
  readonly expected: WireValue;
  readonly values: CaseValues;
}

/** One branch a repair needs, with the case ID the authoring document will name it by. */
export interface WantedBranch {
  readonly branch: EvidenceBranch;
  readonly caseId: string;
}

/** The case for one branch, or the reason no case writes that branch. */
export type BranchSearch =
  | { readonly ok: true; readonly branch: EvidenceBranch; readonly testCase: SynthesizedCase }
  | { readonly ok: false; readonly branch: EvidenceBranch; readonly reason: string };

/** One declared field a case can vary, with the top-level path it travels under. */
interface LeafField {
  readonly field: CompiledField;
  /** The declared path, `['f_site_access', 'f_access_contact']` for a record member. */
  readonly path: readonly string[];
}

/** The distinct assignments one rule's search may evaluate before it states its budget. */
const MAX_EVALUATIONS = 512;

/** The number of leaves whose values the search enumerates in full; beyond it, singly and pairwise. */
const FULL_PRODUCT_LEAVES = 3;

/**
 * The declarations a writer owns, which a case must not submit as an input.
 *
 * A `compute` rule produces its target and a `defaultCompute` rule keeps its override's stored
 * value instead of producing one — a case that supplied either would be claiming the record
 * already held what the artifact decides. Leaving them out is also what keeps a writer's case
 * creditable: the vector path refuses a retained stored value as evidence, so a case that
 * supplied the override field would pass without proving the branch.
 */
function writerOwnedFieldIds(schema: CompiledSchema): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const rule of schema.rules ?? []) {
    if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') continue;
    if (rule.fieldId !== undefined) ids.add(rule.fieldId);
    if (rule.overrideFieldId !== undefined) ids.add(rule.overrideFieldId);
  }
  return ids;
}

/**
 * Every scalar declaration a case can supply, flattened to the path it travels under.
 *
 * A record's members are the fields a case supplies inside the record; a scalar array is one
 * value. A record array is left out: a case that varies its rows needs row identity, which this
 * search does not invent. A field a writer owns is left out too (`writerOwnedFieldIds`).
 */
function leafFields(
  fields: readonly CompiledField[],
  excluded: ReadonlySet<string>,
  prefix: readonly string[] = [],
): LeafField[] {
  const leaves: LeafField[] = [];
  for (const field of fields) {
    const path = [...prefix, field.fieldId];
    // A record array is rows whose identity a case would have to invent, so it is not a leaf the
    // search varies. A record's members are: they travel inside the record the case supplies.
    if (field.primitive === 'array' && field.fields !== undefined) continue;
    if (field.fields !== undefined) {
      leaves.push(...leafFields(field.fields, excluded, path));
      continue;
    }
    if (excluded.has(field.fieldId)) continue;
    leaves.push({ field, path });
  }
  return leaves;
}

/**
 * The schema-wide facts one repair walk reuses across every rule it visits.
 *
 * Every member is derived from the schema alone, so a walk that repairs twenty rules derives it
 * once instead of once per missing branch. Nothing outlives the call that built it: the context
 * is the walk's workspace, not a cache.
 */
export interface SynthesisContext {
  readonly schema: CompiledSchema;
  readonly leaves: readonly LeafField[];
  /** The writer that owns each field, so a rule over a produced value searches its inputs. */
  readonly writers: ReadonlyMap<string, CompiledRule>;
  /** The rule an ID names, so a `rule_ok` reference resolves without a scan. */
  readonly rulesById: ReadonlyMap<string, CompiledRule>;
  /**
   * Every rule's expressions, computed only when a gate or a screen repair reads them.
   *
   * A gate or a screen decides through the rules its items and conditions name, so its literals
   * and the fields an `is_email` call reads belong to those rules too. Reading only the composing
   * rule's own expression would miss the valid address its item delegates to another rule.
   */
  readonly allRuleExpressions: () => readonly ExprNode[];
}

/** The schema-wide context a repair walk computes once and hands to every rule it repairs. */
export function synthesisContext(schema: CompiledSchema): SynthesisContext {
  const rules = schema.rules ?? [];
  const writers = new Map<string, CompiledRule>();
  const rulesById = new Map<string, CompiledRule>();
  for (const rule of rules) {
    // A rule ID names its first declaration; a later duplicate cannot take the name.
    if (!rulesById.has(rule.ruleId)) rulesById.set(rule.ruleId, rule);
    if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') continue;
    if (rule.fieldId !== undefined) writers.set(rule.fieldId, rule);
  }
  let all: readonly ExprNode[] | undefined;
  return {
    schema,
    leaves: leafFields(schema.fields, writerOwnedFieldIds(schema)),
    writers,
    rulesById,
    allRuleExpressions: () => {
      all ??= rules.flatMap(ruleExpressionsOf);
      return all;
    },
  };
}

/** One expression's path operands and calls, without a second walk per question. */
interface ExpressionFacts {
  readonly paths: readonly string[];
  readonly calls: readonly { readonly op: string; readonly args: readonly ExprNode[] }[];
}

function expressionFacts(expressions: readonly ExprNode[]): ExpressionFacts {
  const paths: string[] = [];
  const calls: { readonly op: string; readonly args: readonly ExprNode[] }[] = [];
  const visit = (node: ExprNode): void => {
    switch (node.kind) {
      case 'literal':
        return;
      case 'path':
        paths.push(node.path);
        return;
      case 'list':
        for (const item of node.items) visit(item);
        return;
      case 'and':
      case 'or':
      case 'coalesce':
        for (const arg of node.args) visit(arg);
        return;
      case 'not':
        visit(node.args[0]);
        return;
      case 'compare':
        visit(node.args[0]);
        visit(node.args[1]);
        return;
      case 'if':
        for (const arg of node.args) visit(arg);
        return;
      case 'call':
        calls.push({ op: node.op, args: node.args });
        for (const arg of node.args) visit(arg);
        return;
      case 'comprehension':
        visit(node.source);
        if (node.valueExpr !== undefined) visit(node.valueExpr);
        if (node.predicate !== undefined) visit(node.predicate);
        return;
      default:
        return assertNever(node);
    }
  };
  for (const expression of expressions) visit(expression);
  return { paths, calls };
}

/** Every literal value an expression states, with the domain it states it in. */
interface LiteralValue {
  readonly domain: string;
  readonly value: WireValue;
}

function literalValues(expressions: readonly ExprNode[]): readonly LiteralValue[] {
  const literals: LiteralValue[] = [];
  const visit = (node: ExprNode): void => {
    switch (node.kind) {
      case 'literal':
        literals.push({ domain: node.domain, value: node.value });
        return;
      case 'path':
        return;
      case 'list':
        for (const item of node.items) visit(item);
        return;
      case 'and':
      case 'or':
      case 'coalesce':
        for (const arg of node.args) visit(arg);
        return;
      case 'not':
        visit(node.args[0]);
        return;
      case 'compare':
        visit(node.args[0]);
        visit(node.args[1]);
        return;
      case 'if':
        for (const arg of node.args) visit(arg);
        return;
      case 'call':
        for (const arg of node.args) visit(arg);
        return;
      case 'comprehension':
        visit(node.source);
        if (node.valueExpr !== undefined) visit(node.valueExpr);
        if (node.predicate !== undefined) visit(node.predicate);
        return;
      default:
        return assertNever(node);
    }
  };
  for (const expression of expressions) visit(expression);
  return literals;
}

/** Every expression slot of one rule, including the items and reasons a composing kind carries. */
function ruleExpressionsOf(rule: CompiledRule): readonly ExprNode[] {
  return [
    rule.expr,
    ...(rule.referWhen === undefined ? [] : [rule.referWhen]),
    ...Object.values(rule.params ?? {}),
    ...(rule.kind === 'screen' ? (rule.reasons ?? []).map((reason) => reason.when) : []),
    ...(rule.gate?.activeWhen === undefined ? [] : [rule.gate.activeWhen]),
    ...(rule.gate?.items ?? []).flatMap((item) => [item.expr, ...Object.values(item.params ?? {})]),
  ];
}

/** The rule IDs an expression reads through `rule_ok`, so their own inputs stay in the search. */
function referencedRuleIds(facts: ExpressionFacts): readonly string[] {
  const ids: string[] = [];
  for (const call of facts.calls) {
    if (call.op !== 'rule_ok') continue;
    const [first] = call.args;
    if (first?.kind === 'literal' && typeof first.value === 'string') ids.push(first.value);
  }
  return ids;
}

/** Whether an expression folds a whole step or a sibling rule, so every declaration matters. */
function foldsOtherRules(facts: ExpressionFacts): boolean {
  return facts.calls.some(
    (call) => call.op === 'rule_ok_in' || call.op === 'no_blocking_in' || call.op === 'required_in',
  );
}

/**
 * The leaves a rule's outcome can depend on.
 *
 * The walk follows the two ways one rule reads another: `rule_ok` reads a sibling rule's verdict,
 * and a path naming a writer's target reads the value that writer produces. Both are followed
 * transitively, so a validate over a computed total searches the inputs the writer reads rather
 * than declaring the total impossible to vary.
 */
function dependencyLeaves(context: SynthesisContext, rule: CompiledRule): readonly LeafField[] {
  const { leaves, writers, rulesById } = context;
  const facts = expressionFacts(ruleExpressionsOf(rule));
  if (rule.kind === 'gate' || rule.kind === 'screen' || foldsOtherRules(facts)) return leaves;
  const wanted = new Set<string>();
  const visitRule = (current: CompiledRule, seen: ReadonlySet<string>): void => {
    if (seen.has(current.ruleId)) return;
    const next = new Set(seen);
    next.add(current.ruleId);
    const currentFacts = expressionFacts(ruleExpressionsOf(current));
    if (currentFacts.calls.some((call) => call.op === 'rule_ok_in'))
      for (const leaf of leaves) wanted.add(leaf.field.fieldId);
    for (const path of currentFacts.paths) {
      const match = leaves.find((leaf) => leaf.path.join('.') === path);
      if (match !== undefined) {
        wanted.add(match.field.fieldId);
        continue;
      }
      const writer = writers.get(path);
      if (writer !== undefined) visitRule(writer, next);
    }
    for (const id of referencedRuleIds(currentFacts)) {
      const referenced = rulesById.get(id);
      if (referenced !== undefined) visitRule(referenced, next);
    }
  };
  visitRule(rule, new Set());
  const target = rule.scope === 'item' ? rule.targetFieldId : rule.fieldId;
  if (target !== undefined) {
    const match = leaves.find((leaf) => leaf.field.fieldId === target);
    if (match !== undefined) wanted.add(match.field.fieldId);
  }
  return leaves.filter((leaf) => wanted.has(leaf.field.fieldId));
}

/** The field IDs an `is_email` call reads, so their preferred value is a valid address. */
function emailFieldsOf(
  expressions: readonly ExprNode[],
  leaves: readonly LeafField[],
): Set<string> {
  const fields = new Set<string>();
  const facts = expressionFacts(expressions);
  for (const call of facts.calls) {
    if (call.op !== 'is_email') continue;
    for (const path of expressionFacts(call.args).paths) {
      const match = leaves.find((leaf) => leaf.path.join('.') === path);
      if (match !== undefined) fields.add(match.field.fieldId);
    }
  }
  return fields;
}

/** The expression's context roots, for the sentence that says a record cannot supply them. */
function contextPathsOf(
  schema: CompiledSchema,
  expressions: readonly ExprNode[],
): readonly string[] {
  const declared = new Set(
    (schema.context?.roots ?? []).map((root) => `context.${toContextRootKey(root.path)}`),
  );
  return expressionFacts(expressions).paths.filter(
    (path) => path.startsWith('context.') || declared.has(path),
  );
}

/** The tables an expression reads, for the same sentence. */
function tableIdsOf(expressions: readonly ExprNode[]): readonly string[] {
  const tables = new Set<string>();
  for (const call of expressionFacts(expressions).calls) {
    if (!DATASET_BUILTINS.has(call.op)) continue;
    const [first] = call.args;
    if (first?.kind === 'path') tables.add(first.path);
  }
  return [...tables];
}

/** A stable key for a candidate, so a dedupe cannot lose a value two spellings share. */
function valueKey(value: WireValue | undefined): string {
  return value === undefined ? 'absent' : JSON.stringify(value);
}

/** The preferred value for one field: the one a plain "all answers supplied" case uses. */
function preferredValue(
  field: CompiledField,
  emailFields: ReadonlySet<string>,
): WireValue | undefined {
  switch (field.primitive) {
    case 'boolean':
      return true;
    case 'integer':
      return 1;
    case 'string':
      if (field.options !== undefined) return field.options[0]?.code ?? 'x';
      return emailFields.has(field.fieldId) ? 'a@example.co' : 'x';
    case 'array':
      return [];
    case 'timeslot':
      // A slot is a closed record, not a scalar the search can adapt. One well-formed slot is
      // enough to prove a presence check's passing branch; a rule that needs a particular
      // window states that dependency in its own literals.
      return {
        slotId: 'slot_case',
        localDate: '2026-09-02',
        start: '2026-09-02T09:00:00.000Z',
        end: '2026-09-02T11:00:00.000Z',
      };
    case 'decimal':
    case 'money':
    case 'date':
    case 'instant':
    case 'time':
    case 'media_ref':
    case 'signature_ref':
    case 'quantity':
    case 'duration':
    case 'address':
    case 'coordinate':
    case 'record':
      return undefined;
    default:
      return assertNever(field.primitive);
  }
}

/** The values one field may take in the search, preferred first, `undefined` meaning absent. */
function candidateValues(
  field: CompiledField,
  literals: readonly LiteralValue[],
  emailFields: ReadonlySet<string>,
): readonly (WireValue | undefined)[] {
  const preferred = preferredValue(field, emailFields);
  const sameDomain = literals
    .filter((literal) => literal.domain === field.primitive)
    .map((literal) => literal.value);
  const options = (field.options ?? []).map((option) => option.code);
  const strings = [
    ...sameDomain,
    ...options,
    ...(emailFields.has(field.fieldId) ? ['a@example.co'] : []),
    'a@example.co',
    'x',
    '',
  ];
  const numbers = sameDomain.filter(
    (value): value is number => typeof value === 'number' && Number.isSafeInteger(value),
  );
  const candidates: (WireValue | undefined)[] = [preferred, undefined];
  switch (field.primitive) {
    case 'boolean':
      for (const value of [true, false]) candidates.push(value);
      break;
    case 'integer':
      for (const value of [0, 1, -1, ...numbers, ...numbers.flatMap((n) => [n + 1, n - 1])]) {
        candidates.push(value);
      }
      break;
    case 'string':
      for (const value of strings) candidates.push(value);
      break;
    case 'array':
      candidates.push([]);
      break;
    case 'decimal':
      for (const value of sameDomain) {
        candidates.push(value);
        // A threshold is the operand a comparison reads, so the value just past it is the one
        // that decides the other branch. `sumDecimalTexts` keeps the literal's scale and sign.
        if (typeof value === 'string') {
          try {
            candidates.push(sumDecimalTexts([asDecimalString(value), asDecimalString('1')]));
            candidates.push(subtractDecimalTexts(asDecimalString(value), asDecimalString('1')));
          } catch {
            // A literal this constructor refuses is not one the search can step past.
          }
        }
      }
      break;
    case 'money':
    case 'date':
    case 'instant':
    case 'time':
    case 'media_ref':
    case 'signature_ref':
    case 'timeslot':
    case 'quantity':
    case 'duration':
    case 'address':
    case 'coordinate':
      for (const value of sameDomain) candidates.push(value);
      break;
    case 'record':
      break;
    default:
      return assertNever(field.primitive);
  }
  const seen = new Set<string>();
  return candidates.filter((value) => {
    if (value !== undefined && !isWireValue(value)) return false;
    const key = valueKey(value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A values tree with one leaf set, or removed when the candidate is absent. */
function withLeaf(
  values: Readonly<Record<string, WireValue>>,
  path: readonly string[],
  value: WireValue | undefined,
): Record<string, WireValue> {
  const [head, ...rest] = path;
  if (head === undefined) return { ...values };
  const next: Record<string, WireValue> = { ...values };
  if (rest.length === 0) {
    if (value === undefined) delete next[head];
    else next[head] = value;
    return next;
  }
  const existing = next[head];
  const nested = isRecord(existing) ? existing : {};
  const child = withLeaf(nested, rest, value);
  if (Object.keys(child).length === 0) delete next[head];
  else next[head] = child;
  return next;
}

/** One assignment's identity, so two routes to the same values spend one evaluation. */
function valuesKey(values: Readonly<Record<string, WireValue>>): string {
  return JSON.stringify(
    Object.keys(values)
      .sort()
      .map((key) => [key, values[key]]),
  );
}

/**
 * The values assignments the phases produce, simplest first, duplicates included.
 *
 * The empty record and the all-preferred record come first because they are the two cases an
 * author would write by hand. Every single-field variation follows: one field is almost always
 * what moves a rule from one branch to the other. A pair and, for a small rule, the whole
 * cross-product follow where a conjunction needs two operands set together. Every phase is lazy,
 * so an assignment is built only when the walk asks for it and a walk that stops early never
 * computes the rest.
 */
function* phaseAssignments(
  leaves: readonly LeafField[],
  candidates: ReadonlyMap<string, readonly (WireValue | undefined)[]>,
): Generator<CaseValues> {
  yield {};
  let base: Record<string, WireValue> = {};
  for (const leaf of leaves) {
    const preferred = candidates.get(leaf.field.fieldId)?.[0];
    if (preferred !== undefined) base = withLeaf(base, leaf.path, preferred);
  }
  yield base;

  for (const leaf of leaves) {
    for (const value of candidates.get(leaf.field.fieldId) ?? []) {
      yield withLeaf(base, leaf.path, value);
    }
  }

  for (let first = 0; first < leaves.length; first += 1) {
    const left = leaves[first];
    if (left === undefined) continue;
    const leftValues = candidates.get(left.field.fieldId) ?? [];
    const leftCount = Math.min(4, leftValues.length);
    for (let second = first + 1; second < leaves.length; second += 1) {
      const right = leaves[second];
      if (right === undefined) continue;
      const rightValues = candidates.get(right.field.fieldId) ?? [];
      const rightCount = Math.min(4, rightValues.length);
      for (let leftIndex = 0; leftIndex < leftCount; leftIndex += 1) {
        for (let rightIndex = 0; rightIndex < rightCount; rightIndex += 1) {
          yield withLeaf(
            withLeaf(base, left.path, leftValues[leftIndex]),
            right.path,
            rightValues[rightIndex],
          );
        }
      }
    }
  }

  if (leaves.length > 0 && leaves.length <= FULL_PRODUCT_LEAVES) {
    yield* crossProduct({}, leaves, candidates, 0);
  }
}

/** Every combination of the first four candidate values of every leaf, leaf 0 slowest. */
function* crossProduct(
  values: CaseValues,
  leaves: readonly LeafField[],
  candidates: ReadonlyMap<string, readonly (WireValue | undefined)[]>,
  index: number,
): Generator<CaseValues> {
  const leaf = leaves[index];
  if (leaf === undefined) {
    yield values;
    return;
  }
  const list = candidates.get(leaf.field.fieldId) ?? [];
  const count = Math.min(4, list.length);
  for (let position = 0; position < count; position += 1) {
    yield* crossProduct(withLeaf(values, leaf.path, list[position]), leaves, candidates, index + 1);
  }
}

/**
 * The values assignments the search tries, simplest first, each yielded once.
 *
 * The order is the search's budget: the first assignment that reaches a branch is the case it
 * writes, so the simplest values that prove the branch win. A duplicate spends no budget, so a
 * rule with many equivalent spellings of one value cannot starve the values that differ, and the
 * walk stops at `MAX_EVALUATIONS` distinct assignments.
 */
export function* assignmentsOf(
  leaves: readonly LeafField[],
  candidates: ReadonlyMap<string, readonly (WireValue | undefined)[]>,
): Generator<CaseValues> {
  const seen = new Set<string>();
  for (const values of phaseAssignments(leaves, candidates)) {
    const key = valuesKey(values);
    if (seen.has(key)) continue;
    seen.add(key);
    yield values;
    if (seen.size >= MAX_EVALUATIONS) return;
  }
}

/** What one evaluation decided about the rule, and the expectation that states it. */
interface ObservationOfRule {
  readonly observation: Observation;
  readonly expected: WireValue;
}

/**
 * The rule's own result and the `expected` a case states for it.
 *
 * This is the whole reason a generated case can hold: the expectation is read from the
 * evaluation rather than chosen for the branch. A screen states its own five-state outcome, a
 * writer states the value it produced (`null` included), and every other kind states the folded
 * four-state outcome the report carries.
 */
function observeRule(
  schema: CompiledSchema,
  rule: CompiledRule,
  values: CaseValues,
): ObservationOfRule | undefined {
  let snapshot: ReturnType<typeof evaluateForm>;
  try {
    snapshot = evaluateForm(schema, { values }, { tier: DEFAULT_EVIDENCE_TIER });
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return undefined;
  }
  if (
    snapshot.report.diagnostics.some(
      (diagnostic) => diagnostic.code === 'ENGINE_ERROR' && diagnostic.ruleId === rule.ruleId,
    )
  ) {
    return undefined;
  }
  if (rule.kind === 'screen') {
    const outcome = snapshot.report.screens?.[rule.ruleId]?.outcome;
    if (outcome === undefined) return undefined;
    return { observation: { kind: 'screen', outcome }, expected: outcome };
  }
  const results = snapshot.report.rules.filter((result) => result.ruleId === rule.ruleId);
  if (results.length === 0) return undefined;
  const status = andAll(results.map((result) => result.status));
  if (rule.kind === 'compute' || rule.kind === 'defaultCompute') {
    const [only] = results;
    if (status === 'PASS' && results.length === 1 && only !== undefined) {
      const value = only.value ?? null;
      return { observation: { kind: 'value', value }, expected: value };
    }
    return { observation: { kind: 'outcome', outcome: status }, expected: status };
  }
  return { observation: { kind: 'outcome', outcome: status }, expected: status };
}

/** The sentence that says why this rule's branch cannot be written as an embedded case. */
function impossibleReason(
  schema: CompiledSchema,
  rule: CompiledRule,
  leaves: readonly LeafField[],
  branch: EvidenceBranch,
  expressions: readonly ExprNode[],
): string {
  const contexts = contextPathsOf(schema, expressions);
  if (contexts.length > 0) {
    return `it depends on host-supplied context \`${contexts[0] ?? ''}\`, which an embedded case's \`values\` cannot carry`;
  }
  const tables = tableIdsOf(expressions);
  if (tables.length > 0) {
    return `it depends on table \`${tables[0] ?? ''}\`, which a case's values do not resolve`;
  }
  if (expressionFacts(expressions).calls.some((call) => call.op === 'has_cap')) {
    return 'it depends on a host capability, which a case states as an environment member rather than a value';
  }
  if (rule.scope === 'item') {
    return `it decides one row of \`${rule.fieldId ?? 'an array'}\`, and a case that varies rows needs row identity this repair does not invent`;
  }
  if (leaves.length === 0) {
    return 'it reads no declared field, so no value a case can supply changes its answer';
  }
  return `no values among the ${String(leaves.length)} ${leaves.length === 1 ? 'field' : 'fields'} it reads make a \`${rule.kind}\` rule ${branch === 'firing' ? 'fire' : 'not fire'}`;
}

/**
 * The cases that prove the branches a repair needs, found in one walk over the assignments.
 *
 * Neither the assignments nor an observation depend on which branch is sought, so a two-branch
 * rule walks them once and reads each assignment's verdict once, keeping the first assignment
 * that decides each needed branch and stopping when every one is found. Walking per branch
 * instead would evaluate the same values twice and spend up to twice the evaluation budget.
 *
 * The results come back in `wanted` order, so a repair states its branches exactly as the gap
 * names them. `caseId` is the caller's: an authoring document identifies one vector by it, and
 * the repair walk owns the naming so a second click cannot mint a second id for the same branch.
 */
export function synthesizeRuleBranches(
  context: SynthesisContext,
  rule: CompiledRule,
  wanted: readonly WantedBranch[],
): readonly BranchSearch[] {
  if (wanted.length === 0) return [];
  const caseIds = new Map(wanted.map((want) => [want.branch, want.caseId]));
  const dependencies = dependencyLeaves(context, rule);
  const ownExpressions = ruleExpressionsOf(rule);
  const expressions =
    rule.kind === 'gate' || rule.kind === 'screen'
      ? [...ownExpressions, ...context.allRuleExpressions()]
      : ownExpressions;
  const literals = literalValues(expressions);
  const emailFields = emailFieldsOf(expressions, context.leaves);
  const candidates = new Map(
    dependencies.map((leaf) => [
      leaf.field.fieldId,
      candidateValues(leaf.field, literals, emailFields),
    ]),
  );
  const found = new Map<EvidenceBranch, SynthesizedCase>();
  for (const values of assignmentsOf(dependencies, candidates)) {
    const observed = observeRule(context.schema, rule, values);
    if (observed === undefined) continue;
    // An observation that decides neither branch (an undecided rule) writes no case: the
    // expectation a case states has to be the branch it proves.
    const firing = firingBranch(rule.kind, observed.observation);
    if (firing === undefined) continue;
    const branch: EvidenceBranch = firing ? 'firing' : 'non_firing';
    const caseId = caseIds.get(branch);
    if (caseId === undefined || found.has(branch)) continue;
    found.set(branch, { caseId, expected: observed.expected, values });
    if (found.size === caseIds.size) break;
  }
  return wanted.map((want) => {
    const testCase = found.get(want.branch);
    if (testCase !== undefined) return { ok: true, branch: want.branch, testCase };
    return {
      ok: false,
      branch: want.branch,
      reason: impossibleReason(context.schema, rule, dependencies, want.branch, expressions),
    };
  });
}

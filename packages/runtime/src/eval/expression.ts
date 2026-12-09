import type { EvaluationBudget, RuleAllowance } from './budget.js';
import { NodeLedger, STANDALONE_BUDGET } from './budget.js';
import type { RuntimeValue } from '../expr/builtins.js';
import { and4, liftOutcome, not4, or4 } from '../expr/logic.js';
import { toProvenance } from '../lookup/index.js';
import { memoizeLookup } from '../lookup/pass.js';
import { AxiomError } from '../model/errors.js';
import type {
  ExprNode,
  LiteralDomain,
  LookupProvenance,
  LookupResolution,
  Outcome,
  SetResolution,
  UndeterminedRows,
} from '../model/types.js';
import { DEFERRED, isUndetermined, UNKNOWN } from '../model/types.js';
import { isWireArray } from '../model/values.js';
import { BinderPaths } from './paths.js';
import {
  declarationPathOf as binderDeclarationPath,
  domainOfPath as binderDomainOfPath,
  readScoped as binderReadScoped,
  scopeFor,
  scopedQuoteWithheld,
  scopedRefusedFieldId,
  scopedUndecided,
} from './expr/binder.js';
import { SCOPED_WITHHOLDINGS } from './expr/binder.js';
import type { BinderScope, BinderScopeResolver, ScopedWithholding } from './expr/binder.js';
import { callNode } from './expr/call-dispatch.js';
import type { CallContext } from './expr/call-dispatch.js';
import { evalMembership as membershipEval } from './expr/collections.js';
import type { QuoteMark } from './expr/datasets.js';
import { elementDomainsFor } from './expr/domains.js';
import type { ExpressionHost, LookupHost, RuleHost } from './expr/host.js';
import {
  compareValues,
  isDecidedValue,
  isOrderingOperator,
  outcomeToValue,
  resultDomain,
  undeterminedOperand,
} from './expr/operands.js';
import { ABSENT, valueOf, withheldRowsOf } from './expr/value.js';
import type { Evaluated, EvaluatedValue } from './expr/value.js';

export type { Evaluated, EvaluatedValue } from './expr/value.js';
export type { ExpressionHost, LookupHost, RuleHost } from './expr/host.js';

/**
 * Evaluates the closed expression AST against a host reader.
 *
 * The evaluator is the language: node dispatch, the 4×4 lattice, lazy `if` and `??`,
 * comparison and equality, the arithmetic operators and the built-in dispatch all live
 * here. The rule engine and standalone guard evaluation differ only in the host they
 * supply, so no rule-specific concern can change an expression's meaning.
 */
export class ExpressionEvaluator implements CallContext {
  readonly host: ExpressionHost;
  readonly lookups: LookupHost;
  readonly rules: RuleHost | undefined;
  private readonly ledger: NodeLedger;
  /** The comprehension scopes currently in force, innermost last. */
  readonly scopes: BinderScope[] = [];
  /** Binder reads that returned a value carrying members delivery withholds. */
  private binderDeliveryWithheld = 0;
  /** Binder reads that named a value a payload may not quote (`ACCESS-1.3.4`). */
  private binderQuoteWithheld = 0;
  /** The withholding answer scopes created inside the active consumer inherit, by slot. */
  private readonly scopeResolvers: Record<ScopedWithholding, BinderScopeResolver | undefined> = {
    delivery: undefined,
    quote: undefined,
  };
  /** The path answers a binder scope gives, memoised for this evaluation. */
  readonly paths: BinderPaths = new BinderPaths();
  /** The provenance each distinct resolution in this pass stands for. */
  private readonly provenanceByResolution = new WeakMap<object, LookupProvenance | null>();
  /** The host's declared-domain question, captured once so a per-element call allocates none. */
  private readonly declaredDomain: (path: string) => LiteralDomain | undefined;

  constructor(
    host: ExpressionHost,
    lookups: LookupHost,
    rules?: RuleHost,
    budget: EvaluationBudget = STANDALONE_BUDGET,
  ) {
    this.host = host;
    // The memo is the pass's own: one evaluator is one evaluation, so a table read twice
    // resolves once and nothing outlives the input it was resolved from.
    this.lookups =
      lookups.port === undefined ? lookups : { ...lookups, port: memoizeLookup(lookups.port) };
    this.rules = rules;
    this.ledger = new NodeLedger(budget);
    this.declaredDomain = (path) => this.host.domainOf(path);
  }

  /**
   * Starts one rule's allowances, so the rows a later rule addresses are not charged to an
   * earlier rule's spend. Returns the interrupted counters a nested rule must restore.
   */
  beginRule(): RuleAllowance {
    return this.ledger.beginRule();
  }

  /** Restores the allowances of the rule that asked about a rule it evaluated. */
  endRule(previous: RuleAllowance): void {
    this.ledger.endRule(previous);
  }

  /** Refuses an item scope over more elements than this evaluation allows. */
  refuseElements(count: number): void {
    this.ledger.refuseElements(count);
  }

  /** Enters one comprehension, returning the nesting depth it interrupted. */
  beginComprehension(): number {
    return this.ledger.beginComprehension();
  }

  /** Leaves one comprehension, restoring the nesting depth it interrupted. */
  endComprehension(previous: number): void {
    this.ledger.endComprehension(previous);
  }

  /** Counts the elements a nested comprehension materialised against this rule's allowance. */
  chargeElements(count: number): void {
    this.ledger.chargeElements(count);
  }

  /** Refuses a block of report entries before an item rule allocates one per row. */
  ensureDecisionRoom(count: number, operation: string): void {
    this.ledger.ensureDecisionRoom(count, operation);
  }

  /** Counts the report entries a rule produced against the pass-wide decision ceiling. */
  spendDecisions(count: number, operation: string): void {
    this.ledger.spendDecisions(count, operation);
  }

  /**
   * The position of both quote-taint streams, so one window covers a declared read and a binder
   * read.
   */
  quoteMark(): QuoteMark {
    return { reader: this.host.taintMark?.() ?? 0, binder: this.binderQuoteWithheld };
  }

  /**
   * Whether a read since `mark` named a value a payload may not quote (`ACCESS-1.3.4`).
   *
   * Both streams are consulted because a dataset operand arrives through either: a declared path
   * is a reader read, and a member a binder scope bound before this window opened never reaches
   * that reader — an item rule's rows are read once for every rule its array carries, so
   * `$it.f_pin` is a binder read the reader's log cannot see.
   */
  quotedSince(mark: QuoteMark): boolean {
    return (
      (this.host.taintedSince?.(mark.reader) ?? []).length > 0 ||
      this.binderQuoteWithheld !== mark.binder
    );
  }

  /**
   * The current position in binder reads that carried a member delivery withholds.
   *
   * A boolean predicate asks this: `availableWhen` and `visibleWhen` may decide about a value
   * this session wrote and may not decide about one delivery refuses (`ACCESS-1.3.1`).
   */
  binderDeliveryMark(): number {
    return this.binderDeliveryWithheld;
  }

  /** Whether a binder read since `mark` carried a member delivery withholds. */
  touchedBinderDelivery(mark: number): boolean {
    return this.binderDeliveryWithheld !== mark;
  }

  /**
   * The current position in binder reads that named a value a payload may not quote.
   *
   * A consumer that would seal the read into a report asks this rather than the delivery answer:
   * a message parameter, a suggestion value or a lookup key states the value it read, and one
   * this session wrote is delivered and never stated (`ACCESS-1.3.4`).
   */
  binderQuoteMark(): number {
    return this.binderQuoteWithheld;
  }

  /** Whether a binder read since `mark` named a value a payload may not quote. */
  touchedBinderQuote(mark: number): boolean {
    return this.binderQuoteWithheld !== mark;
  }

  /**
   * Installs the withholding answer scopes created during this consumer inherit.
   *
   * Returns the interrupted answer so nested delivery and quote consumers restore one another.
   */
  installScopeResolver(
    slot: ScopedWithholding,
    resolver: BinderScopeResolver | undefined,
  ): BinderScopeResolver | undefined {
    const previous = this.scopeResolvers[slot];
    this.scopeResolvers[slot] = resolver;
    return previous;
  }

  /**
   * Enters a scope created during evaluation, with every active withholding answer installed.
   *
   * A comprehension is created after its owner's payload or predicate began, so installing only
   * on the scopes already in force would leave its reads outside that owner's access answer.
   */
  enterBinderScope(scope: BinderScope): void {
    for (const slot of SCOPED_WITHHOLDINGS) {
      const answer = this.scopeResolvers[slot]?.(scope);
      if (answer !== undefined) scope[slot] = answer;
    }
    this.scopes.push(scope);
  }

  /**
   * Runs `visit` once per item of a declared array with the implicit item scope in force, so
   * an item-scoped rule reads `$it`, `$i`, `$prev` and `$next` exactly as a comprehension
   * does.
   *
   * `withheld` is the read's own statement of which members each row withheld from this device,
   * in array order: the row no longer carries them, and without it `empty`, `present`, `absent`
   * and `??` would read that removal as a genuine absence (`ACCESS-1.3.3`, `EXPR-9.1.5`).
   *
   * `undetermined` is the same statement for a member a writer could not produce, with the
   * sentinel each read states (`RULES-2.1.7`). It stays per row: one row's unproduced member is
   * that row's answer and never widens to the array or its siblings.
   */
  withItemScope<T>(
    arrayPath: string,
    elements: readonly EvaluatedValue[],
    index: number,
    visit: () => T,
    withheld?: readonly (readonly string[])[],
    undetermined?: UndeterminedRows,
  ): T {
    const scope: BinderScope = {
      name: '$it',
      elements,
      origin: arrayPath,
      index,
      ...(withheld === undefined ? {} : { withheld }),
      ...(undetermined === undefined ? {} : { undetermined }),
    };
    this.enterBinderScope(scope);
    try {
      return visit();
    } finally {
      this.scopes.pop();
    }
  }

  /**
   * Runs `visit` under binder scopes that are already in force on another evaluator.
   *
   * A pass that reads an expression on a second host — an alternative or an availability
   * condition evaluated where its reads stay out of the report — is still inside the scope its
   * owner judged: an `item`-scoped rule's `$it` names that rule's row, and the row was bound
   * before the second host existed. The scopes are plain data, so they are shared rather than
   * rebuilt from the rows they were bound to.
   */
  withBinderScopes<T>(scopes: readonly BinderScope[], visit: () => T): T {
    this.scopes.push(...scopes);
    try {
      return visit();
    } finally {
      this.scopes.length -= scopes.length;
    }
  }

  /** Visits `node` and everything below it, refusing an evaluation over the node budget. */
  evaluate(node: ExprNode): Evaluated {
    if (typeof node !== 'object' || node === null) {
      throw new AxiomError('ENGINE_ERROR', 'expression node is not an object');
    }
    this.ledger.spend();
    switch (node.kind) {
      case 'literal':
        return valueOf(node.value, node.domain);
      case 'path':
        // A binder is only in scope inside a comprehension or an item scope; with no scope
        // in force the read is the host's, exactly as before, with no path parsing.
        return this.scopes.length === 0 ? this.host.read(node.path) : this.readPath(node.path);
      case 'list': {
        const items = node.items.map((item) => this.evaluate(item));
        // One pass fills both the values and their domains; the withheld sideband is built only
        // when an element actually withholds a member, which is the rare case.
        const values: RuntimeValue[] = [];
        const domains: (LiteralDomain | undefined)[] = [];
        let withholding = false;
        for (const item of items) {
          values.push(item.kind === 'absent' ? UNKNOWN : item.value);
          // A list value loses its members' domains when it becomes a wire array. Carrying them
          // lets a computed list answer a per-element question as the written list does.
          domains.push(item.kind === 'absent' ? undefined : item.domain);
          if (item.kind === 'value' && item.withheldMembers !== undefined) withholding = true;
        }
        const withheldRows = withholding ? withheldRowsOf(items) : undefined;
        return {
          kind: 'value',
          value: values,
          domain: undefined,
          elementDomains: domains,
          // Rebinding a delivered record must not turn its withheld members into absence.
          ...(withheldRows === undefined ? {} : { withheldRows }),
        };
      }
      case 'and': {
        let outcome: Outcome = 'PASS';
        for (const arg of node.args) {
          outcome = and4(outcome, this.statusOf(this.evaluate(arg)));
          // `and` may stop only on a decided FAIL: a later operand may still produce the
          // FAIL an earlier UNKNOWN has not decided yet.
          if (outcome === 'FAIL') break;
        }
        return valueOf(outcomeToValue(outcome), 'boolean');
      }
      case 'or': {
        let outcome: Outcome = 'FAIL';
        for (const arg of node.args) {
          outcome = or4(outcome, this.statusOf(this.evaluate(arg)));
          if (outcome === 'PASS') break;
        }
        return valueOf(outcomeToValue(outcome), 'boolean');
      }
      case 'not': {
        const [arg] = node.args;
        if (arg === undefined) throw new AxiomError('ENGINE_ERROR', 'not requires one operand');
        return valueOf(outcomeToValue(not4(this.statusOf(this.evaluate(arg)))), 'boolean');
      }
      case 'compare': {
        const [leftNode, rightNode] = node.args;
        if (leftNode === undefined || rightNode === undefined) {
          throw new AxiomError('ENGINE_ERROR', 'comparison requires two operands');
        }
        if (node.op === 'in') return this.evalMembership(leftNode, rightNode);
        const left = this.evaluate(leftNode);
        const right = this.evaluate(rightNode);
        const undetermined = undeterminedOperand([left, right]);
        if (undetermined !== undefined) return undetermined;
        if (!isDecidedValue(left) || !isDecidedValue(right)) {
          throw new AxiomError('ENGINE_ERROR', 'an undetermined operand escaped the fold');
        }
        // An order between a value and the empty value does not exist, so it is undecided
        // rather than false. Equality is the exception: `null` compares
        // equal only to `null`.
        if (isOrderingOperator(node.op) && (left.value === null || right.value === null)) {
          return valueOf(UNKNOWN);
        }
        return valueOf(
          compareValues(
            node.op,
            this.typed(leftNode, left),
            this.typed(rightNode, right),
            operandPath(leftNode, rightNode),
          ),
          'boolean',
        );
      }
      case 'if': {
        const [conditionNode, thenNode, elseNode] = node.args;
        if (conditionNode === undefined || thenNode === undefined || elseNode === undefined) {
          throw new AxiomError('ENGINE_ERROR', 'if requires three operands');
        }
        const condition = this.statusOf(this.evaluate(conditionNode));
        if (condition === 'UNKNOWN') return valueOf(UNKNOWN);
        if (condition === 'DEFERRED') return valueOf(DEFERRED);
        return this.evaluate(condition === 'PASS' ? thenNode : elseNode);
      }
      case 'coalesce': {
        let last: Evaluated = ABSENT;
        for (const arg of node.args) {
          last = this.evaluate(arg);
          // `??` replaces explicit null and absence only: a sentinel, a
          // redacted value, `false`, `0` and `""` all stand.
          if (last.kind === 'value' && (isUndetermined(last.value) || last.value !== null)) {
            return last;
          }
        }
        return last;
      }
      case 'call':
        return callNode(this, node);
      case 'comprehension':
        // a comprehension is only an aggregate's operand, and every
        // aggregate reaches one through `aggregateCall`. Reaching this arm means a
        // hand-built artifact placed one elsewhere, so it is refused rather than answered.
        throw new AxiomError(
          'ENGINE_ERROR',
          'a comprehension is only an argument of an aggregate built-in',
        );
      default: {
        const malformed: { readonly kind?: unknown } = node;
        throw new AxiomError(
          'ENGINE_ERROR',
          `expression node kind ${JSON.stringify(malformed.kind)} is not part of Expr v1`,
        );
      }
    }
  }

  /** The outcome a value stands for; a non-boolean has none. */
  statusOf(evaluated: Evaluated): Outcome {
    if (evaluated.kind === 'absent') return 'UNKNOWN';
    if (isUndetermined(evaluated.value)) return evaluated.value.undetermined;
    // `null` is the empty value of every domain, so a construct that needs an outcome from
    // it has not been decided rather than refuted.
    if (evaluated.value === null) return 'UNKNOWN';
    if (typeof evaluated.value === 'boolean') return liftOutcome(evaluated.value);
    throw new AxiomError('ENGINE_ERROR', 'a rule expression must produce a boolean outcome');
  }

  /**
   * A path the current binder scope names is resolved here; every other path is a declared
   * field or context root the host resolves. A binder is a lexical binding, so it wins over
   * a declared field of the same name.
   */
  private readPath(path: string): Evaluated {
    return this.readScoped(path) ?? this.host.read(path);
  }

  private readScoped(path: string): Evaluated | undefined {
    const evaluated = binderReadScoped(this.scopes, this.paths, path);
    if (evaluated === undefined) return undefined;
    // The quoting answer travels on its own channel: a `write_only` value this session wrote is
    // delivered to the expression, so nothing above refuses it, and it is still a value no
    // payload may state. A dataset call asks this counter, which is what keeps an `in_set` or
    // `lookup` operand read through a binder out of `lookups[].key` (`ACCESS-1.3.4`).
    const quoteWithheld = scopedQuoteWithheld(this.scopes, this.paths, path);
    if (evaluated.kind === 'absent' || evaluated.value === null) {
      this.host.noteMissingInput?.();
    } else if (isUndetermined(evaluated.value)) {
      // A member the container read withheld is a refusal; a row member the server holds is a
      // handoff, and every other undecided answer is an input the row does not carry.
      const cause = scopedUndecided(this.scopes, this.paths, path);
      if (cause === 'withheld') {
        // The container read attributes the member to its source row. Attribute its consumption
        // too: `$prev` and `$next` let a different row's rule instance read the same refusal.
        const fieldId = scopedRefusedFieldId(this.scopes, this.paths, path);
        if (fieldId !== undefined) this.host.noteRefusedInput?.(fieldId);
      } else if (cause === 'deferred') {
        this.host.noteDeferredInput?.();
        if (quoteWithheld) this.host.noteRedactedInput?.();
      } else {
        this.host.noteMissingInput?.();
      }
    }
    if (
      evaluated.kind === 'value' &&
      (evaluated.withheldMembers !== undefined || evaluated.withheldRows !== undefined)
    ) {
      // The host's taint stream cannot see a binder read: the row was read before this evaluator
      // received its scope. Remember it here so a delivery predicate can refuse even a scalar or
      // an aggregate that no longer carries the source value's metadata.
      this.binderDeliveryWithheld += 1;
    }
    if (quoteWithheld) this.binderQuoteWithheld += 1;
    return evaluated;
  }

  /** The declared path a binder path names, so a member read through the binder keeps the
   * domain its declaration pins. `undefined` where no declaration backs it:
   * the index, or an element of a list the artifact did not declare.
   */
  declarationPathOf(path: string): string | undefined {
    return binderDeclarationPath(this.scopes, this.paths, path);
  }

  private domainOfPath(path: string): LiteralDomain | undefined {
    return binderDomainOfPath(this.scopes, this.paths, this.declaredDomain, path);
  }

  /** The declared element domain of a declared array, for the elements an aggregate reads. */
  declaredElementDomainOf(path: string): LiteralDomain | undefined {
    return this.host.elementDomainOf(path);
  }

  /** The declared primitive of a declared path, captured for the binder walk. */
  declaredDomainOf(path: string): LiteralDomain | undefined {
    return this.declaredDomain(path);
  }

  /**
   * The declared members of a record path, resolved through the binder scope in force.
   *
   * A member path (`$it.f_rows`) maps to the declaration the row's array states; the binder
   * itself (`$it`, `r`) has no declaration path and is answered from the value's own
   * `closedMembers` sideband instead.
   */
  recordMembersOf(path: string): Readonly<Record<string, LiteralDomain>> | undefined {
    // A binder names an element, not a member path: `$it` in an item rule and `r` over a
    // declared array both bind a closed row, whose members the array's declaration states.
    const segments = this.paths.segmentsOf(path);
    const head = segments[0] ?? '';
    if (segments.length === 1) {
      const scope = scopeFor(this.scopes, head);
      if (scope !== undefined) {
        return scope.origin === undefined ? undefined : this.host.recordItemMembersOf(scope.origin);
      }
    }
    const declaration = this.declarationPathOf(path);
    return declaration === undefined ? undefined : this.host.recordMembersOf(declaration);
  }

  /** The declared members of a record array's rows, through the binder scope in force. */
  recordItemMembersOf(path: string): Readonly<Record<string, LiteralDomain>> | undefined {
    const declaration = this.declarationPathOf(path);
    return declaration === undefined ? undefined : this.host.recordItemMembersOf(declaration);
  }

  evalArgs(args: readonly ExprNode[]): readonly RuntimeValue[] {
    return args.map((arg) => this.evalArgument(arg));
  }

  evalArgument(arg: ExprNode): RuntimeValue {
    const evaluated = this.evaluate(arg);
    return evaluated.kind === 'absent' ? UNKNOWN : evaluated.value;
  }

  /** `x in xs` under the equality rule, answered by the membership family. */
  private evalMembership(leftNode: ExprNode, rightNode: ExprNode): Evaluated {
    return membershipEval(this, leftNode, rightNode);
  }

  /**
   * Records the report entry one resolution produces. A resolution that
   * formed no query — `decide` with an input the record does not carry — has no entry to
   * record, because there is no table identity and no key to reproduce.
   *
   * The port memo hands back the same resolution object for a repeated call, so the
   * provenance object is built once per distinct resolution and the report's canonical
   * token is derived once per provenance rather than once per call.
   */
  recordResolution(resolution: SetResolution | LookupResolution): void {
    let provenance = this.provenanceByResolution.get(resolution);
    if (provenance === undefined) {
      provenance = toProvenance(resolution) ?? null;
      this.provenanceByResolution.set(resolution, provenance);
    }
    if (provenance !== null) this.lookups.recordProvenance(provenance);
  }

  /**
   * Attaches the operand's static domain, so `"1.5"` and the decimal `1.5` are two
   * values of different domains. A literal states its
   * own domain, a path takes the declared primitive, and a built-in with a fixed result
   * type contributes that type; a type-parameterised built-in contributes nothing.
   */
  typed(node: ExprNode, evaluated: EvaluatedValue): EvaluatedValue {
    // `null` is the explicitly authored empty value and a domain of its own
    // whichever primitive the field declares.
    if (evaluated.value === null) return { ...evaluated, domain: 'null' };
    if (node.kind === 'literal') return { ...evaluated, domain: node.domain };
    if (node.kind === 'path') {
      const domain = this.domainOfPath(node.path);
      const withDomain = domain === undefined ? evaluated : { ...evaluated, domain };
      // A declared array states the domain of its elements, not of the list. Attaching it
      // here is what lets `x in f_amounts` and `f_amounts == [1, 2]` compare each member
      // under the declaration the compiler proved (`EXPR-5.1.10`, `EXPR-10.1.1`); a list
      // value that already carries its producer's domains keeps them.
      if (!isWireArray(evaluated.value)) return withDomain;
      const elementDomains = elementDomainsFor(
        evaluated.value,
        evaluated.elementDomains,
        this.host.elementDomainOf(node.path),
      );
      return elementDomains === undefined ? withDomain : { ...withDomain, elementDomains };
    }
    if (node.kind === 'call') {
      const domain = resultDomain(node.op);
      return domain === undefined ? evaluated : { ...evaluated, domain };
    }
    return evaluated;
  }
}

/**
 * The path a comparison names when it refuses its operands: the first operand that is a path,
 * so an engine error points an author at the read rather than at the whole rule.
 */
function operandPath(left: ExprNode, right: ExprNode): string {
  if (left.kind === 'path') return left.path;
  if (right.kind === 'path') return right.path;
  return '';
}

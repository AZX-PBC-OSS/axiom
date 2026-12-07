import { AxiomError } from '../../model/errors.js';
import type { ExprNode, LiteralDomain, Outcome, Undetermined } from '../../model/types.js';
import { DEFERRED, isUndetermined, UNKNOWN } from '../../model/types.js';
import { isWireArray } from '../../model/values.js';
import { asDecimalString, sumDecimalTexts } from '../../expr/decimal.js';
import { and4, or4 } from '../../expr/logic.js';
import { moneyAdd, toMoneyValue } from '../../expr/money.js';
import { quantityAdd, toQuantityValue } from '../../expr/quantity.js';
import { durationAdd, toDurationValue } from '../../model/duration.js';
import { averageValue, medianValue, modeValue } from '../../expr/reduce.js';
import type { BinderScope, EvaluatedSequence } from './binder.js';
import { memberValue } from './binder.js';
import { compareOrdered, numericText } from './compare.js';
import { elementDomainsFor, elementDomainsOf } from './domains.js';
import { agreedDomainOf, observeEquality, sequenceToken } from '../../expr/sequences.js';
import type { EqualityScope, SequenceElement } from '../../expr/sequences.js';
import { foldUndetermined, outcomeToValue } from './operands.js';
import { valueOf, withheldRowsOf } from './value.js';
import type { Evaluated, EvaluatedValue } from './value.js';
import type { QuoteMark } from './datasets.js';

/** The built-ins whose operand may be a comprehension. */
export type AggregateOperator =
  | 'sum'
  | 'count_where'
  | 'count_distinct'
  | 'min'
  | 'max'
  | 'all'
  | 'any'
  | 'avg'
  | 'median'
  | 'first'
  | 'last'
  | 'mode';

/** The evaluator operations the aggregate built-ins need. */
export interface AggregateContext {
  evaluate(node: ExprNode): Evaluated;
  statusOf(evaluated: Evaluated): Outcome;
  typed(node: ExprNode, evaluated: EvaluatedValue): EvaluatedValue;
  refuseElements(count: number): void;
  /** Enters one comprehension, returning the nesting depth it interrupted. */
  beginComprehension(): number;
  /** Leaves one comprehension, restoring the nesting depth it interrupted. */
  endComprehension(previous: number): void;
  /** Counts the elements a nested comprehension materialised against this rule's allowance. */
  chargeElements(count: number): void;
  declarationPathOf(path: string): string | undefined;
  declaredElementDomainOf(path: string): LiteralDomain | undefined;
  declaredDomainOf(path: string): LiteralDomain | undefined;
  /** The declared members of a declared record, with their domains. */
  recordMembersOf(path: string): Readonly<Record<string, LiteralDomain>> | undefined;
  /** The declared members of the rows a declared record array binds, with their domains. */
  recordItemMembersOf(path: string): Readonly<Record<string, LiteralDomain>> | undefined;
  /** The comprehension scopes currently in force, innermost last. */
  readonly scopes: BinderScope[];
  /** Enters a new scope with the active consumers' withholding answers installed. */
  enterBinderScope(scope: BinderScope): void;
  /** Marks both disclosure streams before a comprehension source is produced. */
  quoteMark(): QuoteMark;
  /** Whether producing one source element read a value quoting refuses. */
  quotedSince(mark: QuoteMark): boolean;
}

/**
 * One aggregate over a list or a comprehension, `spec/semantics/expr-v1.md` section 10.
 * The operand's shape decides which fold applies: the value aggregates project and sum or
 * compare values, while `all`, `any` and `count` fold the body's outcome per element
 *
 */
export function aggregateCall(
  context: AggregateContext,
  op: AggregateOperator,
  args: readonly ExprNode[],
): Evaluated {
  const [operand] = args;
  if (args.length !== 1 || operand === undefined) {
    throw new AxiomError('ENGINE_ERROR', `${op} takes one operand`);
  }
  switch (op) {
    case 'sum':
    case 'min':
    case 'max':
      return valueAggregate(context, op, operand);
    case 'avg':
    case 'median':
      return numericAggregate(context, op, operand);
    case 'first':
    case 'last':
      return edgeAggregate(context, op, operand);
    case 'mode':
      return modeAggregate(context, operand);
    case 'count_distinct':
      return countDistinctCall(context, args);
    case 'count_where':
      if (operand.kind !== 'comprehension') {
        throw new AxiomError(
          'ENGINE_ERROR',
          'count_where takes a comprehension; use len for the number of entries',
        );
      }
      return predicateCount(context, operand);
    case 'all':
    case 'any':
      return operand.kind === 'comprehension'
        ? foldPredicate(context, op, operand)
        : foldSequence(context, op, operand);
  }
}

/**
 * Runs `visit` once per element of a comprehension's source in source order
 * refusing a source over the per-source cap before the first iteration. A `visit` that returns a
 * value stops the iteration and becomes the aggregate's answer, which is how an `UNKNOWN`
 * element and an undetermined source decide without a partial result.
 *
 * A comprehension nested inside another charges every element this source materialises against
 * the rule's cumulative element allowance. The check runs before the first `visit`, and it
 * charges the whole source because `sequenceOf` binds every element before the fold starts, so
 * a fold that stops early has still paid for the list it was given.
 */
export function forEachElement(
  context: AggregateContext,
  node: ExprNode & { kind: 'comprehension' },
  visit: () => Evaluated | undefined,
): Evaluated | undefined {
  const source = sequenceOf(context, node.source);
  if (source.kind === 'undetermined') return source.value;
  const scope: BinderScope = {
    name: node.binder.name,
    elements: source.elements,
    origin: source.origin,
    index: 0,
    ...(source.withheld === undefined ? {} : { withheld: source.withheld }),
    ...(source.undetermined === undefined ? {} : { undetermined: source.undetermined }),
    ...(source.quoteWithheld === undefined ? {} : { quoteWithheld: source.quoteWithheld }),
  };
  // A scope created during evaluation inherits the withholding answer the consumer in force
  // installed, so a comprehension over an array a payload may not quote binds elements that are
  // not quotable one at a time (`ACCESS-1.3.4`).
  context.enterBinderScope(scope);
  const depth = context.beginComprehension();
  try {
    // Depth zero is the comprehension the rule itself reads: its declared source is the work
    // the rule's rows already bought. Any deeper source multiplies that work and is charged.
    if (depth > 0) context.chargeElements(source.elements.length);
    for (let index = 0; index < source.elements.length; index += 1) {
      scope.index = index;
      const stopped = visit();
      if (stopped !== undefined) return stopped;
    }
  } finally {
    context.endComprehension(depth);
    context.scopes.pop();
  }
  return undefined;
}

/**
 * The operand of an aggregate as elements: an absent or `null` list is
 * `UNKNOWN` and a `redacted` one is `DEFERRED`, never an empty list. A list literal keeps
 * each member's declared domain, so `min`/`max` can order `date` members without guessing.
 */
/**
 * The declaration an aggregate operand reads, through a `??` fallback.
 *
 * `f_rows ?? []` is the ordinary way to state "no rows recorded", and the fallback is an empty
 * literal that declares nothing. Reading the origin only from a bare path lost it, so the
 * aggregate saw an undeclared list and every member it projected had no domain. A coalesce's
 * arms unify to one element type at compile time (`EXPR-6.1.6`), so the first arm that names a
 * declaration states the domains every arm shares.
 */
function sequenceOrigin(context: AggregateContext, node: ExprNode): string | undefined {
  switch (node.kind) {
    case 'path':
      return context.declarationPathOf(node.path);
    case 'coalesce': {
      for (const arg of node.args) {
        const origin = sequenceOrigin(context, arg);
        if (origin !== undefined) return origin;
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

function sequenceOf(context: AggregateContext, node: ExprNode): EvaluatedSequence {
  if (node.kind === 'list') {
    // The cap is checked before the first binding is built, so an artifact that carries a
    // large literal is refused for its size rather than after allocating an element per item.
    // An authored literal reaches the compiler's source-token budget first; only a hand-built
    // artifact can carry enough items to reach this cap.
    context.refuseElements(node.items.length);
    const quoteWithheld: boolean[] = [];
    const elements = node.items.map((item) => {
      // A list source has no declaration a scoped resolver can ask later. Mark each element's own
      // production so the binder carries the fact after the source read has left the stream's window.
      const quoteMark = context.quoteMark();
      const evaluated = context.evaluate(item);
      quoteWithheld.push(context.quotedSince(quoteMark));
      if (evaluated.kind === 'absent') return valueOf(UNKNOWN);
      // A record field read carries its value and its closed members, but not each member's
      // declared domain. A keyed aggregate over a list literal needs them, and the element's
      // own declaration states them, so attach what the read did not.
      if (item.kind !== 'path' || evaluated.memberDomains !== undefined) return evaluated;
      const origin = context.declarationPathOf(item.path);
      const members = origin === undefined ? undefined : context.recordMembersOf(origin);
      return members === undefined ? evaluated : { ...evaluated, memberDomains: members };
    });
    const withheld = withheldRowsOf(elements);
    return {
      kind: 'elements',
      elements,
      origin: undefined,
      elementDomains: elementDomainsOf(elements),
      ...(withheld === undefined ? {} : { withheld }),
      ...(quoteWithheld.some(Boolean) ? { quoteWithheld } : {}),
    };
  }
  const sourceQuoteMark = context.quoteMark();
  const evaluated = context.evaluate(node);
  const sourceQuoteWithheld = context.quotedSince(sourceQuoteMark);
  if (evaluated.kind === 'absent') return { kind: 'undetermined', value: valueOf(UNKNOWN) };
  if (isUndetermined(evaluated.value)) return { kind: 'undetermined', value: evaluated };
  if (evaluated.value === null) return { kind: 'undetermined', value: valueOf(UNKNOWN) };
  if (!isWireArray(evaluated.value)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'an aggregate requires a list',
      node.kind === 'path' ? node.path : '',
    );
  }
  context.refuseElements(evaluated.value.length);
  const origin = sequenceOrigin(context, node);
  // A computed list keeps the domains its producer attached; a declared array states its
  // own; an open list states none, and there each element's kind decides.
  const declared = origin === undefined ? undefined : context.declaredElementDomainOf(origin);
  const elementDomains = elementDomainsFor(evaluated.value, evaluated.elementDomains, declared);
  // A declared array of records binds closed rows, so an element read as a record carries the
  // members its declaration names. A `COLLECT` hit states them per row through the list value.
  const declaredRecordMembers =
    origin === undefined ? undefined : context.recordItemMembersOf(origin);
  // One key array per fold, not per element: every row of one declared array shares it.
  const declaredClosed =
    declaredRecordMembers === undefined ? undefined : Object.keys(declaredRecordMembers);
  return {
    kind: 'elements',
    // An element carries the declaration it was read under, so `min`/`max` return a value
    // whose domain is the array's element domain rather than an inference from its spelling.
    // A `COLLECT` result also carries each row's column declarations, which the binder reads
    // for a member projected inside the comprehension.
    elements: evaluated.value.map((item, index) => {
      const memberDomains = evaluated.elementMemberDomains?.[index];
      const closedMembers = evaluated.elementClosedMembers?.[index] ?? declaredClosed;
      return {
        ...valueOf(item, elementDomains?.[index]),
        ...(memberDomains === undefined ? {} : { memberDomains }),
        ...(closedMembers === undefined ? {} : { closedMembers }),
      };
    }),
    origin,
    elementDomains,
    // A copy of a produced list keeps the domain its producer stated, so an empty copy is not
    // read as an empty literal.
    ...(declared === undefined && evaluated.elementDomain === undefined
      ? {}
      : { elementDomain: declared ?? evaluated.elementDomain }),
    // The read states which members each element withheld, so the comprehension scope can
    // answer `UNKNOWN` for them instead of confirming the absence their removal would state.
    ...(evaluated.withheldRows === undefined ? {} : { withheld: evaluated.withheldRows }),
    // A member a writer could not produce carries its own sentinel, per element, so the
    // comprehension answers that row's `UNKNOWN` or `DEFERRED` and not its sibling's.
    ...(evaluated.undeterminedRows === undefined
      ? {}
      : { undetermined: evaluated.undeterminedRows }),
    // A computed source with no declaration cannot answer per-element access later. If producing
    // it read an unquotable value, fail closed for its elements rather than losing that fact.
    ...(origin === undefined && sourceQuoteWithheld
      ? { quoteWithheld: evaluated.value.map(() => true) }
      : {}),
  };
}

/** `sum`, `min` and `max`. */
type ValueFoldOperator = 'sum' | 'min' | 'max';

/**
 * How one declared domain folds and orders, which is the one place an aggregate's answer is
 * chosen by a declaration rather than by a value's JavaScript type.
 *
 * `sum` is the exact running total of two values of the domain, `undefined` where the domain
 * has no sum; `zero` is the seed that total starts from, where the domain has one. A numeric
 * sum starts from decimal `0`, so `sum` answers canonical decimal text whatever the
 * element count — a one-element integer list included (`EXPR-6.1.9`). Money has no zero: its
 * currency is in the values, so an empty total is undecided and a total starts at its first
 * amount. `ordered` states whether `min`/`max` may choose between the domain's values.
 */
interface DomainRule {
  readonly sum?: (left: EvaluatedValue, right: EvaluatedValue, path: string) => EvaluatedValue;
  readonly zero?: () => EvaluatedValue;
  readonly ordered: boolean;
}

/** The seed every numeric sum starts from, so its answer is `decimal` by construction. */
function zeroDecimal(): EvaluatedValue {
  return valueOf(asDecimalString('0'), 'decimal');
}

/** The numeric pair's exact sum. `numericText` reads an integer or decimal and nothing else. */
function numericSum(left: EvaluatedValue, right: EvaluatedValue, path: string): EvaluatedValue {
  return valueOf(
    sumDecimalTexts([numericText(left.value, path), numericText(right.value, path)], path),
    'decimal',
  );
}

/** Money's exact sum; `moneyAdd` refuses a currency or scale that differs from the total. */
function moneySum(left: EvaluatedValue, right: EvaluatedValue, path: string): EvaluatedValue {
  return valueOf(
    moneyAdd(toMoneyValue(left.value, path), toMoneyValue(right.value, path), path),
    'money',
  );
}

/** A quantity's exact sum; `quantityAdd` refuses a unit that differs from the total. */
function quantitySum(left: EvaluatedValue, right: EvaluatedValue, path: string): EvaluatedValue {
  return valueOf(
    quantityAdd(toQuantityValue(left.value, path), toQuantityValue(right.value, path), path),
    'quantity',
  );
}

/** A duration's exact sum; `durationAdd` refuses a unit that differs from the total. */
function durationSum(left: EvaluatedValue, right: EvaluatedValue, path: string): EvaluatedValue {
  return valueOf(
    durationAdd(toDurationValue(left.value, path), toDurationValue(right.value, path), path),
    'duration',
  );
}

/**
 * Every domain an aggregate may fold, keyed by the declaration the artifact states. A domain
 * absent from `sum`/`ordered` is one the language has no answer for: a sum of dates or a
 * maximum of booleans is refused rather than guessed from the values' shapes.
 */
const DOMAIN_RULES = {
  string: { ordered: true },
  boolean: { ordered: false },
  integer: { ordered: true, sum: numericSum, zero: zeroDecimal },
  decimal: { ordered: true, sum: numericSum, zero: zeroDecimal },
  money: { ordered: true, sum: moneySum },
  quantity: { ordered: true, sum: quantitySum },
  duration: { ordered: true, sum: durationSum },
  date: { ordered: true },
  instant: { ordered: true },
  time: { ordered: true },
  media_ref: { ordered: false },
  signature_ref: { ordered: false },
  timeslot: { ordered: false },
  address: { ordered: false },
  coordinate: { ordered: false },
  record: { ordered: false },
  array: { ordered: false },
  null: { ordered: false },
} as const satisfies Record<LiteralDomain, DomainRule>;

/** Whether one stated domain is a member of the numeric pair `integer`/`decimal`. */
function isNumericDomain(domain: LiteralDomain): boolean {
  return domain === 'integer' || domain === 'decimal';
}

/**
 * The one domain every decided value belongs to, or `undefined` when a value states none.
 *
 * `integer` beside `decimal` folds as `decimal`, the documented numeric pair. Any other mix
 * is a contract violation rather than a value to coerce, and an element without a declaration
 * makes the requirement undecidable: this device cannot know whether `"200"` is a number.
 */
function agreedDomain(
  values: readonly EvaluatedValue[],
  op: string,
  path: string,
): LiteralDomain | undefined {
  let domain: LiteralDomain | undefined;
  for (const value of values) {
    const stated = value.domain;
    if (stated === undefined) return undefined;
    if (domain === undefined) {
      domain = stated;
      continue;
    }
    if (domain === stated) continue;
    if (isNumericDomain(domain) && isNumericDomain(stated)) {
      domain = 'decimal';
      continue;
    }
    throw new AxiomError(
      'ENGINE_ERROR',
      `${op} requires one domain across its values, got ${domain} and ${stated}`,
      path,
    );
  }
  return domain;
}

/**
 * The documented answer for a value aggregate over an empty list, `EXPR-10.2.2`.
 *
 * `sum([])` is decimal `0` for a numeric element type and `UNKNOWN` for money, because money
 * names no currency to sum into. The empty list carries no value to ask, so the operand's
 * declared element domain decides; an unknown element domain is treated as numeric, which is
 * the type an empty literal states.
 */
function emptyAggregate(
  op: ValueFoldOperator,
  elementDomain: LiteralDomain | undefined,
): Evaluated {
  switch (op) {
    case 'sum':
      return elementDomain === 'money' ||
        elementDomain === 'quantity' ||
        elementDomain === 'duration'
        ? valueOf(UNKNOWN)
        : valueOf(asDecimalString('0'), 'decimal');
    case 'min':
    case 'max':
      return valueOf(UNKNOWN);
  }
}

/**
 * The one fold value aggregates run over their decided elements.
 *
 * The declaration decides the answer: `sum` adds decimals and integers exactly, answers
 * `decimal` for a numeric list and money for a money list (`list<money<C,S>> ->
 * money<C,S>`, refusing a mixed currency or scale), and `min`/`max` choose under the same
 * ordering `<` uses, keeping the winning value's own domain. A value whose domain the
 * artifact does not state makes the requirement undecidable — an `UNKNOWN`, never a
 * code-point comparison of two spellings.
 */
function foldDecidedValues(
  op: ValueFoldOperator,
  values: readonly EvaluatedValue[],
  path: string,
  elementDomain: LiteralDomain | undefined,
): Evaluated {
  if (values.length === 0) return emptyAggregate(op, elementDomain);
  const domain = agreedDomain(values, op, path);
  // A value with no declared domain cannot prove it is a number, a date or money, so the
  // aggregate answers undecided rather than reading its spelling (`EXPR-5.1.10`).
  if (domain === undefined) return valueOf(UNKNOWN);
  const rule: DomainRule = DOMAIN_RULES[domain];
  if (op === 'sum') {
    // `sum` folds money, quantities and durations from their first amount; an empty list of
    // one of those names no currency or unit to total, so `emptyAggregate` answers `UNKNOWN`.
    // A domain with no sum at all is refused.
    if (rule.sum === undefined) {
      throw new AxiomError('ENGINE_ERROR', `${op} requires numeric values, got ${domain}`, path);
    }
    // A domain with a zero seeds the fold with it, which is what makes a numeric sum answer
    // `decimal` even for one integer element (`EXPR-6.1.9`). Money has no zero, so its first
    // amount is the running total and an empty list stays undecided.
    const zero = rule.zero?.();
    let total = zero ?? values[0];
    if (total === undefined) return emptyAggregate(op, elementDomain);
    for (let index = zero === undefined ? 1 : 0; index < values.length; index += 1) {
      const next = values[index];
      if (next === undefined) continue;
      total = rule.sum(total, next, path);
    }
    return total;
  }
  if (!rule.ordered) {
    throw new AxiomError('ENGINE_ERROR', `${op} requires an orderable domain, got ${domain}`, path);
  }
  let best = values[0];
  if (best === undefined) return valueOf(UNKNOWN);
  for (let index = 1; index < values.length; index += 1) {
    const next = values[index];
    if (next === undefined) continue;
    const order = compareOrdered(best, next, path);
    if (order === undefined) {
      throw new AxiomError('ENGINE_ERROR', `${op} operands are not comparable`, path);
    }
    if (op === 'min' ? order > 0 : order < 0) best = next;
  }
  return best;
}

/** The decided elements one value aggregate folds, or the sentinel that decides it. */
type DecidedValues =
  | {
      readonly kind: 'values';
      readonly values: readonly EvaluatedValue[];
      readonly path: string;
      /** The element domain the operand declares, so an empty fold can still be typed. */
      readonly elementDomain: LiteralDomain | undefined;
    }
  | { readonly kind: 'undetermined'; readonly value: Evaluated };

/**
 * Reads one aggregate's operand: a comprehension projects each element, a list supplies its
 * own, and an absent, `null`, `UNKNOWN` or `DEFERRED` element decides the whole aggregate
 * before any element is folded (`EXPR-10.2.3`, `EXPR-10.2.4`).
 */
function decidedValues(context: AggregateContext, op: string, operand: ExprNode): DecidedValues {
  const values: EvaluatedValue[] = [];
  let deferred: Undetermined | undefined;
  const path =
    operand.kind === 'path'
      ? operand.path
      : operand.kind === 'comprehension' && operand.source.kind === 'path'
        ? operand.source.path
        : '';
  let elementDomain: LiteralDomain | undefined;
  if (operand.kind === 'comprehension') {
    elementDomain = comprehensionElementDomain(context, operand);
    const stopped = forEachElement(context, operand, () => {
      const { predicate, valueExpr } = operand;
      if (predicate !== undefined) {
        const outcome = context.statusOf(context.evaluate(predicate));
        // A filter that is UNKNOWN or DEFERRED makes the produced list undetermined, so it is
        // never silently shortened.
        if (outcome === 'UNKNOWN') return valueOf(UNKNOWN);
        if (outcome === 'FAIL') return undefined;
        if (outcome === 'DEFERRED') deferred ??= DEFERRED;
      }
      if (valueExpr === undefined) {
        throw new AxiomError('ENGINE_ERROR', `${op} requires a value projection`);
      }
      // Every element the filter keeps is still projected, because a `DEFERRED` filter
      // elsewhere does not excuse a local `UNKNOWN`, which wins.
      const projected = context.evaluate(valueExpr);
      if (projected.kind === 'absent' || projected.value === null) return valueOf(UNKNOWN);
      if (isUndetermined(projected.value)) {
        if (projected.value.undetermined === 'UNKNOWN') return valueOf(UNKNOWN);
        deferred ??= DEFERRED;
        return undefined;
      }
      if (deferred === undefined) values.push(context.typed(valueExpr, projected));
      return undefined;
    });
    if (stopped !== undefined) return { kind: 'undetermined', value: stopped };
  } else {
    const sequence = sequenceOf(context, operand);
    if (sequence.kind === 'undetermined') return { kind: 'undetermined', value: sequence.value };
    // The declaration is the statement an empty list still carries; a computed list keeps
    // the domains its producer attached, and one element is enough to state them. A produced
    // list with no elements states the operand's element domain instead, so `sum(reverse(xs))`
    // over an empty money list is undecided rather than decimal `0`. A list literal with no
    // elements states no domain at all, which is the one case that folds as numeric.
    const declared =
      sequence.origin === undefined ? undefined : context.declaredElementDomainOf(sequence.origin);
    const firstElement = sequence.elementDomains?.[0];
    elementDomain =
      declared ??
      (sequence.elementDomains !== undefined && sequence.elementDomains.length > 0
        ? firstElement
        : sequence.elementDomain);
    for (const element of sequence.elements) {
      if (!isUndetermined(element.value) && element.value !== null) {
        if (deferred === undefined) values.push(element);
        continue;
      }
      // In a non-empty list UNKNOWN beats DEFERRED, and no partial result is ever returned.
      // `null` is the empty value, so it decides the aggregate the way a missing reading does.
      if (element.value === null || element.value.undetermined === 'UNKNOWN') {
        return { kind: 'undetermined', value: valueOf(UNKNOWN) };
      }
      deferred ??= DEFERRED;
    }
  }
  if (deferred !== undefined) return { kind: 'undetermined', value: valueOf(deferred) };
  return { kind: 'values', values, path, elementDomain };
}

/**
 * The declared domain of the value a comprehension projects, for the empty-list fold.
 *
 * A comprehension over zero elements has no projected value to read a domain from, yet
 * `sum([])` must still answer decimal `0` or `UNKNOWN` for money. The declaration is the only
 * statement available, and the projection names whose declaration it is: a projection of the
 * binder (`x` or `$it`) is the source array's item domain, `r.member` is that member of the
 * source's item record, and any other path (`f_money`, `context.rate`) states its own domain
 * rather than inheriting the source's. A computed projection, or a binder over a source that
 * is not a declared path, states nothing, and the numeric answer is the one an empty literal
 * carries.
 */
export function comprehensionElementDomain(
  context: AggregateContext,
  node: ExprNode & { kind: 'comprehension' },
): LiteralDomain | undefined {
  const { source, valueExpr } = node;
  if (valueExpr === undefined || valueExpr.kind !== 'path') return undefined;
  const segments = valueExpr.path.split('.');
  // A dotted path whose head is not the binder names a value of its own, not a member of a
  // row: reading the source's declaration for it made a money-typed `sum` answer decimal `0`.
  const binderPath =
    segments.length === 0 || segments[0] === node.binder.name || segments[0] === '$it';
  if (!binderPath) return context.declaredDomainOf(valueExpr.path);
  // A `??` fallback states the same element type as the arm it falls back from, so the
  // projection's domain survives `f_rows ?? []`; reading only a bare path lost it and an
  // empty money list folded as decimal `0` (`EXPR-10.2.2`).
  const origin =
    sequenceOrigin(context, source) ?? (source.kind === 'path' ? source.path : undefined);
  if (origin === undefined) return undefined;
  if (segments.length === 1) return context.declaredElementDomainOf(origin);
  return context.declaredDomainOf(`${origin}.${segments.slice(1).join('.')}`);
}

function valueAggregate(
  context: AggregateContext,
  op: ValueFoldOperator,
  operand: ExprNode,
): Evaluated {
  const decided = decidedValues(context, op, operand);
  if (decided.kind === 'undetermined') return decided.value;
  return foldDecidedValues(op, decided.values, decided.path, decided.elementDomain);
}

/**
 * `avg(xs)` and `median(xs)`, `EXPR-10.2.7` and `EXPR-10.2.8`.
 *
 * Both fold the same decided numeric elements, in source order, and answer canonical decimal
 * text. The element's *declared* domain is checked before its spelling is read: a list declared
 * over money or dates is a value-stated mismatch, and the refusal names the domain rather than
 * letting `"1050"` pass as a count. An empty list is `UNKNOWN` for both — `avg` has no count to
 * divide by, and `median` has no element to choose — which is the answer `min`/`max` give for
 * the same reason.
 *
 * `avg` answers `UNKNOWN` rather than rounding when the exact mean has no finite decimal
 * spelling; `median` needs no such answer, because halving always terminates.
 *
 * A numeric fold never reads a spelling as a declaration: an element whose domain the artifact
 * does not state makes the answer `UNKNOWN` (never a mean computed from text), exactly as
 * `sum`/`min`/`max` answer it. A *stated* non-numeric domain is a value-stated mismatch and is
 * refused with the domain named.
 */
function numericAggregate(
  context: AggregateContext,
  op: 'avg' | 'median',
  operand: ExprNode,
): Evaluated {
  const decided = decidedValues(context, op, operand);
  if (decided.kind === 'undetermined') return decided.value;
  if (decided.values.length === 0) return valueOf(UNKNOWN);
  for (const element of decided.values) {
    const domain = element.domain;
    // A domainless element is no domain's value: `"1.5"` could be an amount or a count, so
    // there is no arithmetic to do. This is the gate every other value fold already states.
    if (domain === undefined) return valueOf(UNKNOWN);
    if (!isNumericDomain(domain)) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `${op} requires numeric elements, got ${domain}`,
        decided.path,
      );
    }
  }
  const values = decided.values.map((element) => element.value);
  const answer =
    op === 'avg' ? averageValue(values, decided.path) : medianValue(values, decided.path);
  return isUndetermined(answer) ? valueOf(answer) : valueOf(answer, 'decimal');
}

/**
 * `first(xs)` and `last(xs)`, `EXPR-10.2.9` and `EXPR-10.2.10`.
 *
 * An empty list is the empty value `null`, the convention `$prev` states at a boundary with no
 * neighbour (`EXPR-10.1.2`) — decided absence, not `UNKNOWN`. `first` reads the element at its
 * edge, and an undetermined element after that edge cannot change the answer (`EXPR-10.2.9`).
 * `last` reads every element, because an undetermined later element could be the last, so an
 * undetermined element anywhere makes the whole answer undetermined rather than returning an
 * earlier one (`EXPR-10.2.4`, `EXPR-10.2.10`). The comprehension form projects per element, in
 * source order, and a filter that cannot be decided makes the answer undetermined rather than
 * skipping to a later element, because an undecided filter could have kept the one before it.
 */
function edgeAggregate(
  context: AggregateContext,
  op: 'first' | 'last',
  operand: ExprNode,
): Evaluated {
  if (operand.kind === 'comprehension') return edgeByProjection(context, op, operand);
  const sequence = sequenceOf(context, operand);
  if (sequence.kind === 'undetermined') return sequence.value;
  if (sequence.elements.length === 0) return valueOf(null, 'null');
  if (op === 'last') {
    // An interior sentinel is the answer: the last element the fold may return is undecided
    // until every later element has been read. UNKNOWN beats DEFERRED, as everywhere else.
    let pending: Undetermined | undefined;
    for (const element of sequence.elements) {
      if (isUndetermined(element.value)) pending = foldUndetermined(pending, element.value);
    }
    if (pending !== undefined) return valueOf(pending);
  }
  const index = op === 'first' ? 0 : sequence.elements.length - 1;
  return sequence.elements[index] ?? valueOf(null, 'null');
}

/** The comprehension form of `first`/`last`: the projected value at the edge the filter keeps. */
function edgeByProjection(
  context: AggregateContext,
  op: 'first' | 'last',
  node: ExprNode & { kind: 'comprehension' },
): Evaluated {
  let decided: EvaluatedValue | undefined;
  let pending: Undetermined | undefined;
  const stopped = forEachElement(context, node, () => {
    if (node.valueExpr === undefined) {
      throw new AxiomError('ENGINE_ERROR', `${op} requires a value projection`);
    }
    if (node.predicate !== undefined) {
      const outcome = context.statusOf(context.evaluate(node.predicate));
      if (outcome === 'UNKNOWN') return valueOf(UNKNOWN);
      // A deferred filter may or may not keep this element, so the edge is undecided until a
      // later element proves it could not have been the edge. `first` still reads the
      // projection, because a local UNKNOWN in it wins over the deferred filter.
      if (outcome === 'DEFERRED') pending = foldUndetermined(pending, DEFERRED);
      if (outcome === 'FAIL') return undefined;
    }
    const projected = context.evaluate(node.valueExpr);
    if (projected.kind === 'absent') {
      pending = foldUndetermined(pending, UNKNOWN);
      return op === 'first' ? valueOf(UNKNOWN) : undefined;
    }
    if (isUndetermined(projected.value)) {
      pending = foldUndetermined(pending, projected.value);
      return op === 'first' ? valueOf(pending) : undefined;
    }
    const typed = context.typed(node.valueExpr, projected);
    if (op === 'first') {
      // Elements before this one were filtered out, so this is the first kept value unless a
      // deferred filter could have kept an earlier one.
      return pending === undefined ? typed : valueOf(pending);
    }
    decided = typed;
    return undefined;
  });
  if (stopped !== undefined) return stopped;
  // `last` reads every element: an undetermined later element could be the last, so the
  // pending sentinel outranks the last value already seen.
  if (pending !== undefined) return valueOf(pending);
  return decided ?? valueOf(null, 'null');
}

/**
 * `count_where(x in xs: pred)` counts the elements whose predicate passes, and an element the
 * predicate cannot decide makes the count undecided rather than smaller (`EXPR-10.2.3`).
 *
 * A missing local reading is `UNKNOWN`, which beats `DEFERRED`, so the fold answers with the
 * pending sentinel instead of the number of decided matches: counting only decided `PASS`
 * outcomes made `count(r in f_rows: r.amount > 0) == 0` true on a record nobody could read.
 */
function predicateCount(
  context: AggregateContext,
  node: ExprNode & { kind: 'comprehension' },
): Evaluated {
  let matches = 0;
  let pending: Undetermined | undefined;
  const stopped = forEachElement(context, node, () => {
    if (node.predicate === undefined) {
      throw new AxiomError('ENGINE_ERROR', 'count_where requires a comprehension predicate');
    }
    const outcome = context.statusOf(context.evaluate(node.predicate));
    if (outcome === 'UNKNOWN') pending = UNKNOWN;
    else if (outcome === 'DEFERRED') pending ??= DEFERRED;
    else if (outcome === 'PASS') matches += 1;
    return undefined;
  });
  if (stopped !== undefined) return stopped;
  return pending === undefined ? valueOf(matches, 'integer') : valueOf(pending);
}

/** `all`/`any` over a comprehension fold the predicate's outcomes. */
function foldPredicate(
  context: AggregateContext,
  op: 'all' | 'any',
  node: ExprNode & { kind: 'comprehension' },
): Evaluated {
  let outcome: Outcome = op === 'all' ? 'PASS' : 'FAIL';
  // The element that decides the fold: a `FAIL` for `all`, a `PASS` for `any`, exactly as the
  // connective stops there (`EXPR-9.1.1`, `EXPR-10.2.3`). An element that raises decides
  // nothing once the fold is decided, so the fold must not visit it; the elements are in source
  // order and must not be reordered to reach a deciding one past a raising one.
  const decided: Outcome = op === 'all' ? 'FAIL' : 'PASS';
  const stopped = forEachElement(context, node, () => {
    if (node.predicate === undefined) {
      throw new AxiomError('ENGINE_ERROR', `${op} requires a comprehension predicate`);
    }
    const element = context.statusOf(context.evaluate(node.predicate));
    outcome = op === 'all' ? and4(outcome, element) : or4(outcome, element);
    return outcome === decided ? valueOf(outcomeToValue(outcome), 'boolean') : undefined;
  });
  return stopped ?? valueOf(outcomeToValue(outcome), 'boolean');
}

/** `all`/`any` over a list operand. */
function foldSequence(context: AggregateContext, op: 'all' | 'any', operand: ExprNode): Evaluated {
  const sequence = sequenceOf(context, operand);
  if (sequence.kind === 'undetermined') return sequence.value;
  let outcome: Outcome = op === 'all' ? 'PASS' : 'FAIL';
  for (const element of sequence.elements) {
    const elementOutcome = context.statusOf(element);
    outcome = op === 'all' ? and4(outcome, elementOutcome) : or4(outcome, elementOutcome);
  }
  return valueOf(outcomeToValue(outcome), 'boolean');
}

/**
 * `is_unique(xs)` and `is_unique(xs, key)`: pairwise distinct under the
 * equality rule. The one-argument form covers the elements themselves,
 * the two-argument form one member of each element.
 *
 * The answer is a fold over the elements, never a decision taken at the first duplicate: an
 * element this device cannot decide may still turn a decided `false` into `UNKNOWN` or
 * `DEFERRED`, so the whole list is read before the outcome is chosen and the answer does not
 * depend on the order the elements arrive in.
 */
export function uniqueCall(context: AggregateContext, args: readonly ExprNode[]): Evaluated {
  const [listNode, keyNode] = args;
  if (listNode === undefined || args.length > 2) {
    throw new AxiomError('ENGINE_ERROR', 'is_unique takes a list and an optional key path');
  }
  // A comprehension projects the key per element — `is_unique(x in xs: key)` — so the key is
  // an expression rather than one member path. It states its own key, so a second argument is
  // a second answer to the same question rather than something to combine.
  if (listNode.kind === 'comprehension') {
    if (keyNode !== undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        'is_unique takes a comprehension or a key path, not both',
      );
    }
    return uniqueByProjection(context, listNode);
  }
  if (keyNode !== undefined && keyNode.kind !== 'path' && keyNode.kind !== 'list') {
    throw new AxiomError('ENGINE_ERROR', 'is_unique takes a key path or a list of key paths');
  }
  const sequence = sequenceOf(context, listNode);
  if (sequence.kind === 'undetermined') return sequence.value;
  // The key's declared domain is read from the array's own declaration; a list an expression
  // computed carries the domains its producer attached. An open list states neither, so a
  // domainless key is compared in the one domain its declared siblings state — the answer
  // `==` gives — rather than by a spelling the artifact never declared.
  // One key path is a single member; a list of paths is a composite key, and its token is
  // the ordered tuple of the member tokens. The two forms share one fold.
  const keyPaths =
    keyNode === undefined
      ? undefined
      : keyNode.kind === 'list'
        ? keyNode.items.map((item) => {
            if (item.kind !== 'path') {
              throw new AxiomError('ENGINE_ERROR', 'a composite is_unique key holds only paths');
            }
            return item.path;
          })
        : [keyNode.path];
  const keyDomains =
    keyPaths === undefined || sequence.origin === undefined
      ? undefined
      : keyPaths.map((keyPath) => context.declaredDomainOf(`${sequence.origin}.${keyPath}`));
  // A list that states one domain compares its domainless members in it; a list that states
  // none keeps each member's own shape. The measurement scope is per key position, so a
  // composite key's `a` column may be `kg` while its `b` column is money.
  const agreed = agreedDomainOf(sequence.elementDomains);
  // One split per key path for the whole fold: the same member path is read for every element,
  // and `BinderPaths` memoises the identical split on the comprehension side.
  const keySegments = keyPaths?.map((keyPath) => keyPath.split('.'));
  const scopes: EqualityScope[] = Array.from({ length: keyPaths?.length ?? 1 }, () => ({}));
  const path = listNode.kind === 'path' ? listNode.path : '';
  const seen = new Set<string>();
  let undetermined: Undetermined | undefined;
  let duplicate = false;
  for (const element of sequence.elements) {
    if (isUndetermined(element.value)) {
      undetermined = foldUndetermined(undetermined, element.value);
      continue;
    }
    // A key this device does not hold could collide with one it does, so uniqueness is
    // unprovable rather than `false` or `true`.
    const token = keyTokenOf(element, keyPaths, keySegments, keyDomains, agreed, scopes, path);
    if (token === undefined) {
      undetermined = foldUndetermined(undetermined, UNKNOWN);
      continue;
    }
    if (seen.has(token)) duplicate = true;
    else seen.add(token);
  }
  if (undetermined !== undefined) return valueOf(undetermined);
  return valueOf(!duplicate, 'boolean');
}

/**
 * `count_distinct(xs)` and `count_distinct(x in xs: key)`: the number of distinct decided
 * values, `EXPR-10.2.5`.
 *
 * Distinctness is the equality rule `is_unique` uses, so `7` and `"7"` are two values and a
 * null element is one value of its own. An element this device cannot read makes the count
 * undecided — it could be equal to any element or none — and `UNKNOWN` beats `DEFERRED`, the
 * same fold every other aggregate takes. A domainless value is compared in the one domain its
 * declared siblings state (a store that omits `columns` did not change the artifact's
 * declaration), so `==`, `distinct`, `is_unique` and `count_distinct` answer one question for
 * the same pair. The comprehension form projects the key per element and folds it with the
 * same token, so a projected list and the written list answer one number for the same values.
 */
function countDistinctCall(context: AggregateContext, args: readonly ExprNode[]): Evaluated {
  const [operand] = args;
  if (args.length !== 1 || operand === undefined) {
    throw new AxiomError('ENGINE_ERROR', 'count_distinct takes one list');
  }
  if (operand.kind === 'comprehension') return countDistinctByProjection(context, operand);
  const sequence = sequenceOf(context, operand);
  if (sequence.kind === 'undetermined') return sequence.value;
  const agreed = agreedDomainOf(sequence.elementDomains);
  const scope: EqualityScope = {};
  const path = operand.kind === 'path' ? operand.path : '';
  const seen = new Set<string>();
  let undetermined: Undetermined | undefined;
  for (const element of sequence.elements) {
    // A list literal maps an absent member to `UNKNOWN`; a declared array never yields
    // `absent`, but a projection can. Either way the value is not held.
    if (isUndetermined(element.value)) {
      undetermined = foldUndetermined(undetermined, element.value);
      continue;
    }
    const domain = element.domain ?? agreed;
    seen.add(equalityToken(element.value, domain, scope, path));
  }
  if (undetermined !== undefined) return valueOf(undetermined);
  return valueOf(seen.size, 'integer');
}

/**
 * `count_distinct(x in xs: key)`: the distinct count of the key each element projects.
 *
 * The pass is one iteration of the source and one token per element, never a pairwise scan:
 * the same equality token `is_unique` compares, so a projected value and the same value in a
 * declared list cannot answer two different counts. The fold mirrors the list form: an
 * `UNKNOWN` key wins over a `DEFERRED` one, an absent key is unknown because it could collide
 * with one the device holds, and a `null` key is a value of its own. A two-role projection
 * (`x in xs: key if pred`) drops a `FAIL` element, makes an `UNKNOWN` filter decide the whole
 * count, and carries a `DEFERRED` filter while still reading the key, because the key may be
 * locally `UNKNOWN` and that wins.
 */
function countDistinctByProjection(
  context: AggregateContext,
  node: ExprNode & { kind: 'comprehension' },
): Evaluated {
  const seen = new Set<string>();
  const scope: EqualityScope = {};
  const path = node.source.kind === 'path' ? node.source.path : '';
  let undetermined: Undetermined | undefined;
  const stopped = forEachElement(context, node, () => {
    const { predicate, valueExpr } = node;
    if (predicate !== undefined) {
      const outcome = context.statusOf(context.evaluate(predicate));
      if (outcome === 'UNKNOWN') return valueOf(UNKNOWN);
      if (outcome === 'DEFERRED') undetermined = foldUndetermined(undetermined, DEFERRED);
      if (outcome === 'FAIL') return undefined;
    }
    if (valueExpr === undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        'count_distinct requires a value projection for its key',
      );
    }
    const projected = context.evaluate(valueExpr);
    if (projected.kind === 'absent') {
      undetermined = foldUndetermined(undetermined, UNKNOWN);
      return undefined;
    }
    if (isUndetermined(projected.value)) {
      undetermined = foldUndetermined(undetermined, projected.value);
      return undefined;
    }
    // A decided key is counted even while another element is deferred: a class it joins is a
    // fact, and the deferred element cannot undo it.
    const typed = context.typed(valueExpr, projected);
    seen.add(equalityToken(typed.value, typed.domain, scope, path));
    return undefined;
  });
  if (stopped !== undefined) return stopped;
  if (undetermined !== undefined) return valueOf(undetermined);
  return valueOf(seen.size, 'integer');
}

/**
 * The equality token for one element's key: the element itself, one member, or the ordered
 * tuple of a composite key. `undefined` when a member the key names is not held.
 *
 * Every position is tokenised with the one equality token `distinct` uses, and its
 * measurement is observed first: a quantity in a second unit or money at a second scale is
 * refused rather than counted as another class. The tuple is the JSON array of its member
 * tokens, whose string escaping makes the encoding injective: no member text can forge a
 * separator the way a joined string would allow.
 *
 * A keyed member's domain is the member's declared primitive — the array's declaration when
 * the key names a row member, and the element record's own declaration when the list is a
 * literal of declared records. Only when neither carries it does the token fall back to the
 * value's shape, which a text member answers by its text.
 */
function keyTokenOf(
  element: EvaluatedValue,
  keyPaths: readonly string[] | undefined,
  keySegments: readonly (readonly string[])[] | undefined,
  keyDomains: readonly (LiteralDomain | undefined)[] | undefined,
  agreed: LiteralDomain | undefined,
  scopes: readonly EqualityScope[],
  path: string,
): string | undefined {
  if (keyPaths === undefined) {
    const domain = element.domain ?? agreed;
    const scope = scopes[0] ?? {};
    return equalityToken(element.value, domain, scope, path);
  }
  const tokens: string[] = [];
  for (const [keyIndex, segments] of (keySegments ?? []).entries()) {
    const keyPath = keyPaths[keyIndex];
    if (keyPath === undefined || segments === undefined) return undefined;
    const key = memberValue(element.value, segments);
    if (key === undefined) return undefined;
    // The key's domain is the member's declaration, never the enclosing record's: a
    // `string` member compares as text, and a quantity/money member keeps its measurement.
    const domain = keyDomains?.[keyIndex] ?? element.memberDomains?.[keyPath];
    const scope = scopes[keyIndex];
    if (scope === undefined) return undefined;
    tokens.push(equalityToken(key, domain, scope, path));
  }
  return tokens.length === 1 ? tokens[0] : `t:${JSON.stringify(tokens)}`;
}

/** One value's equality token, observing the list's measurement before it names a class. */
function equalityToken(
  value: EvaluatedValue['value'],
  domain: LiteralDomain | undefined,
  scope: EqualityScope,
  path: string,
): string {
  const element: SequenceElement = { value, domain };
  observeEquality(element, scope, path);
  return sequenceToken(element, path);
}

/**
 * `is_unique(x in xs: key)`: uniqueness of the key each element projects, `EXPR-10.2.5`.
 *
 * The key is the comprehension's value projection, evaluated once per element in source order,
 * so the pass is one iteration of the source and one token comparison per element: the whole
 * check is linear in the elements, never a pairwise scan. It answers with the same fold the
 * path form uses: an `UNKNOWN` key wins over a `DEFERRED` one, and a duplicate only decides
 * once every element is read. A `null` key is a value and participates in equality
 * (`EXPR-6.1.3`); an absent key, an `UNKNOWN` filter and a withheld element are undecided,
 * because a key this device does not hold could collide with one it does.
 */
function uniqueByProjection(
  context: AggregateContext,
  node: ExprNode & { kind: 'comprehension' },
): Evaluated {
  const seen = new Set<string>();
  const scope: EqualityScope = {};
  const path = node.source.kind === 'path' ? node.source.path : '';
  let undetermined: Undetermined | undefined;
  let duplicate = false;
  const stopped = forEachElement(context, node, () => {
    const { predicate, valueExpr } = node;
    if (predicate !== undefined) {
      const outcome = context.statusOf(context.evaluate(predicate));
      if (outcome === 'UNKNOWN') return valueOf(UNKNOWN);
      if (outcome === 'DEFERRED') {
        undetermined = foldUndetermined(undetermined, DEFERRED);
      }
      // A deferred filter may or may not include the element, so its key is still read: a
      // local UNKNOWN in that key wins over the deferred filter.
      if (outcome === 'FAIL') return undefined;
    }
    if (valueExpr === undefined) {
      throw new AxiomError('ENGINE_ERROR', 'is_unique requires a value projection for its key');
    }
    const projected = context.evaluate(valueExpr);
    if (projected.kind === 'absent') {
      undetermined = foldUndetermined(undetermined, UNKNOWN);
      return undefined;
    }
    if (isUndetermined(projected.value)) {
      undetermined = foldUndetermined(undetermined, projected.value);
      return undefined;
    }
    // A decided key is compared even while another element is deferred: a duplicate it finds
    // is a fact, and the deferred element cannot undo it.
    const typed = context.typed(valueExpr, projected);
    const token = equalityToken(typed.value, typed.domain, scope, path);
    if (seen.has(token)) duplicate = true;
    else seen.add(token);
    return undefined;
  });
  if (stopped !== undefined) return stopped;
  if (undetermined !== undefined) return valueOf(undetermined);
  return valueOf(!duplicate, 'boolean');
}

/**
 * `mode(xs)` and `mode(x in xs: expr)`: the most frequent value, ties to the smallest under
 * the canonical order, `EXPR-10.2.13`.
 *
 * The fold shares `decidedValues` with the other value aggregates, so an empty list, a missing
 * element and a deferred one answer exactly as `min`/`max` answer them. The declared domain is
 * checked before the spelling is read: money, quantity and composite elements are refused with
 * the domain named, because a currency amount has no canonical multi-domain order and is
 * refused at compile time as well. An empty list is the empty value `null`, not `UNKNOWN`:
 * there is no element to choose, exactly as `first` states, and unlike `avg` there is no
 * arithmetic that could be undecided on the elements themselves.
 */
function modeAggregate(context: AggregateContext, operand: ExprNode): Evaluated {
  const decided = decidedValues(context, 'mode', operand);
  if (decided.kind === 'undetermined') return decided.value;
  if (decided.values.length === 0) return valueOf(null, 'null');
  // The fold's domain is the one every element agrees on, exactly as the other value folds
  // read it: `integer` beside `decimal` widens to `decimal`, so a mixed numeric list renders
  // its winner as canonical text rather than as the JSON number an integer element arrived as.
  const domain = agreedDomain(decided.values, 'mode', decided.path);
  if (domain === undefined) return valueOf(UNKNOWN);
  if (!MODE_ORDERED.has(domain)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `mode requires scalar elements, got ${domain}`,
      decided.path,
    );
  }
  const answer = modeValue(
    decided.values.map((element) => element.value),
    domain,
    decided.path,
  );
  if (answer === null) return valueOf(null, 'null');
  return isUndetermined(answer) ? valueOf(answer) : valueOf(answer, domain);
}

/**
 * The domains `mode` accepts: the ones with a canonical order the tie-break can read. Money and
 * quantity are absent (their order needs a currency or unit the element does not state), and a
 * record or list has no order at all. `time` is absent as `EXPR-10.2.13` states, matching the
 * compiler's own table: it is not one of the six domains the clause names, so the refusal here
 * names `time` rather than falling through to the shape refusal (`reduce.ts`'s text ordering).
 */
const MODE_ORDERED: ReadonlySet<LiteralDomain> = new Set<LiteralDomain>([
  'integer',
  'decimal',
  'string',
  'date',
  'instant',
  'boolean',
]);

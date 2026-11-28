import { AxiomError } from '../../model/errors.js';
import type { ExprNode, LiteralDomain, Undetermined, UndeterminedRows } from '../../model/types.js';
import { DEFERRED, isUndetermined, UNKNOWN } from '../../model/types.js';
import type { AggregateContext } from './aggregates.js';
import { comprehensionElementDomain, forEachElement } from './aggregates.js';
import { elementDomainsOf } from './domains.js';
import { foldUndetermined } from './operands.js';
import { valueOf, withheldRowsOf } from './value.js';
import type { Evaluated, EvaluatedValue } from './value.js';

/** The list-producing comprehensions, `EXPR-10.2.11` and `EXPR-10.2.12`. */
export type ListOperator = 'map' | 'filter';

/**
 * `map(x in xs: expr)` / `map(x in xs: expr if pred)` and `filter(x in xs: pred)`.
 *
 * Both read the source once, in source order, through the same binder the aggregates use, so a
 * body may read `$it`, `$i`, `$prev`, `$next` and the binder name exactly as it does inside
 * `sum` or `count_where`. The result is a plain wire list, with the element domains its
 * projections carry — that is what lets `join(map(x in f_rows: x.f_code), ", ")` type and
 * evaluate as a list of text rather than a list of spellings.
 *
 * Amplification is bounded twice. No single produced list is larger than the evaluation's
 * per-source element allowance (`refuseElements`), and a `map` nested inside another producer
 * charges the elements it materialises against the rule's cumulative element allowance through
 * the same `forEachElement` every aggregate uses. The outermost comprehension is not charged,
 * so a single legal list is admitted; a nesting that multiplies past the ceiling is refused.
 * An element that cannot be read makes the whole produced list undetermined rather than
 * silently shortening it (`EXPR-10.1.4`, `EXPR-10.2.4`).
 */
export function listCall(
  context: AggregateContext,
  op: ListOperator,
  args: readonly ExprNode[],
): Evaluated {
  const [operand] = args;
  if (args.length !== 1 || operand === undefined || operand.kind !== 'comprehension') {
    throw new AxiomError('ENGINE_ERROR', `${op} takes one comprehension`);
  }
  return op === 'map' ? projectElements(context, operand) : keepElements(context, operand);
}

/** The result value one list of produced elements has, with the sidebands its producer knew. */
function producedList(
  elements: readonly EvaluatedValue[],
  elementDomain: LiteralDomain | undefined,
): EvaluatedValue {
  const withheld = withheldRowsOf(elements);
  const memberDomains = elements.map((element) => element.memberDomains);
  const closedMembers = elements.map((element) => element.closedMembers);
  return {
    kind: 'value',
    value: elements.map((element) => element.value),
    domain: undefined,
    elementDomains: elementDomainsOf(elements),
    // The element domain the projection declares travels beside the per-element answers, so an
    // empty produced list still folds as its operand's domain rather than as a numeric zero.
    ...(elementDomain === undefined ? {} : { elementDomain }),
    ...(withheld === undefined ? {} : { withheldRows: withheld }),
    ...(memberDomains.some((entry) => entry !== undefined)
      ? { elementMemberDomains: memberDomains }
      : {}),
    ...(closedMembers.some((entry) => entry !== undefined)
      ? { elementClosedMembers: closedMembers }
      : {}),
  };
}

/** `map`: one projected value per element the filter keeps. */
function projectElements(
  context: AggregateContext,
  node: ExprNode & { kind: 'comprehension' },
): Evaluated {
  const projected: EvaluatedValue[] = [];
  let pending: Undetermined | undefined;
  const stopped = forEachElement(context, node, () => {
    if (node.valueExpr === undefined) {
      throw new AxiomError('ENGINE_ERROR', 'map requires a value projection');
    }
    if (node.predicate !== undefined) {
      const outcome = context.statusOf(context.evaluate(node.predicate));
      if (outcome === 'UNKNOWN') return valueOf(UNKNOWN);
      if (outcome === 'DEFERRED') pending = foldUndetermined(pending, DEFERRED);
      if (outcome === 'FAIL') return undefined;
    }
    const evaluated = context.evaluate(node.valueExpr);
    if (evaluated.kind === 'absent') {
      pending = foldUndetermined(pending, UNKNOWN);
      return undefined;
    }
    if (isUndetermined(evaluated.value)) {
      pending = foldUndetermined(pending, evaluated.value);
      return undefined;
    }
    projected.push(context.typed(node.valueExpr, evaluated));
    return undefined;
  });
  if (stopped !== undefined) return stopped;
  // A list is never partial: an element this device could not project decides the whole list.
  if (pending !== undefined) return valueOf(pending);
  context.refuseElements(projected.length);
  // The projection's declared domain, not the source's: `map(x in f_rows: x.amount)` produces
  // the member's domain. It is the only statement available when the source has no elements.
  return producedList(projected, comprehensionElementDomain(context, node));
}

/**
 * The element domain a `filter` keeps, read from the comprehension's source.
 *
 * `filter` copies the source's own elements, so an empty result still belongs to the source's
 * element domain. A source that is not a declared path (a literal or a nested call) states no
 * single domain here; its non-empty result carries each element's own domain instead.
 */
function sourceElementDomain(
  context: AggregateContext,
  source: ExprNode,
): LiteralDomain | undefined {
  if (source.kind !== 'path') return undefined;
  const origin = context.declarationPathOf(source.path) ?? source.path;
  return context.declaredElementDomainOf(origin);
}

/** `filter`: the elements the predicate keeps, as a copy in source order. */
function keepElements(
  context: AggregateContext,
  node: ExprNode & { kind: 'comprehension' },
): Evaluated {
  const kept: EvaluatedValue[] = [];
  const rowUndetermined: UndeterminedRows[number][] = [];
  let anyUndeterminedRow = false;
  let pending: Undetermined | undefined;
  const stopped = forEachElement(context, node, () => {
    if (node.predicate === undefined) {
      throw new AxiomError('ENGINE_ERROR', 'filter requires a predicate');
    }
    const scope = context.scopes[context.scopes.length - 1];
    if (scope === undefined) return undefined;
    const element = scope.elements[scope.index];
    if (element === undefined) return undefined;
    if (isUndetermined(element.value)) {
      pending = foldUndetermined(pending, element.value);
      return undefined;
    }
    const outcome = context.statusOf(context.evaluate(node.predicate));
    if (outcome === 'UNKNOWN') return valueOf(UNKNOWN);
    if (outcome === 'DEFERRED') {
      pending = foldUndetermined(pending, DEFERRED);
      return undefined;
    }
    if (outcome !== 'PASS') return undefined;
    // The row's sidebands travel with it: a withheld member must not read as an absence once
    // the row is copied, and a member a writer could not produce keeps its own sentinel.
    const withheldMembers = scope.withheld?.[scope.index];
    kept.push(
      withheldMembers === undefined || withheldMembers.length === 0
        ? element
        : { ...element, withheldMembers },
    );
    const undeterminedMembers = scope.undetermined?.[scope.index];
    rowUndetermined.push(undeterminedMembers ?? []);
    if (undeterminedMembers !== undefined && undeterminedMembers.length > 0) {
      anyUndeterminedRow = true;
    }
    return undefined;
  });
  if (stopped !== undefined) return stopped;
  if (pending !== undefined) return valueOf(pending);
  context.refuseElements(kept.length);
  const result = producedList(kept, sourceElementDomain(context, node.source));
  return anyUndeterminedRow ? { ...result, undeterminedRows: rowUndetermined } : result;
}

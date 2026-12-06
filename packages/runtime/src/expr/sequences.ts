import { AxiomError } from '../model/errors.js';
import type { LiteralDomain, UndeterminedRows, WireValue } from '../model/types.js';
import { toMoneyValue } from './money.js';
import { toQuantityValue } from './quantity.js';
import { toDurationValue } from '../model/duration.js';

/**
 * The list operators `sort`, `slice`, `distinct` and `reverse`.
 *
 * Each is an algorithm over a copy of the operand, never an in-place edit: an expression has
 * no identity, so the list a path read must not change under a later rule. The ordering and
 * equality are supplied by the caller — the compiled evaluator passes the language's own
 * `compareOrdered`/`valuesEqual` with the element domains the list carries, and the value-only
 * door passes the same rule stated over literals' declared domains. Keeping the algorithms
 * here means the two doors can differ in what they know, never in what `sort` does.
 */

/**
 * One element and everything the artifact states about it.
 *
 * A copy must keep the element's whole declaration, not only its primitive: a row carries the
 * domains of its members and the access sidebands naming withheld and unproduced members, and
 * a `slice`/`reverse`/`sort` that dropped them would answer `UNKNOWN` for a projection the
 * unsliced list decides and read a withheld member as an absence.
 */
export interface SequenceElement {
  readonly value: WireValue;
  readonly domain: LiteralDomain | undefined;
  /** The declared domain of each member, when the producer knew a record's members. */
  readonly memberDomains?: Readonly<Record<string, LiteralDomain>>;
  /** The declared members of a record element, when the producer knew them. */
  readonly closedMembers?: readonly string[];
  /** Dotted member paths withheld below this element's value, relative to the value. */
  readonly withheldMembers?: readonly string[];
  /** Members a writer could not produce, with the sentinel a read of each states. */
  readonly undeterminedMembers?: UndeterminedRows[number];
}

/**
 * The measurement a list's equality classes must share.
 *
 * Quantity and duration compare only within one unit and money only within one currency and
 * scale (`MODEL-2.1.21`, `MODEL-2.1.24`); a mixed pair is the same refusal `<`, `sum` and
 * `min` already give rather than a second, unequal class. The scope is the list's, so the
 * first element states the unit every later element must match.
 */
export interface EqualityScope {
  quantityUnit?: string;
  moneyCurrency?: string;
  moneyScale?: number;
  durationUnit?: string;
}

/**
 * The one domain a list's stated elements share, for tokenising an element that states none.
 *
 * A store that omits its `columns` capability hands back a value whose declaration the
 * artifact stated but the runtime did not receive. When every stated sibling agrees on one
 * domain, that domain is the list's (with the numeric pair widening to `decimal`), so the
 * domainless member is compared in it — exactly as `==` compares the two by value. A list
 * that states two unrelated domains returns `undefined`, and each element keeps its own.
 */
export function agreedDomainOf(
  domains: readonly (LiteralDomain | undefined)[] | undefined,
): LiteralDomain | undefined {
  if (domains === undefined) return undefined;
  let agreed: LiteralDomain | undefined;
  for (const domain of domains) {
    if (domain === undefined) continue;
    if (agreed === undefined) {
      agreed = domain;
      continue;
    }
    if (agreed === domain) continue;
    if (isNumeric(agreed) && isNumeric(domain)) {
      agreed = 'decimal';
      continue;
    }
    return undefined;
  }
  return agreed;
}

function isNumeric(domain: LiteralDomain): boolean {
  return domain === 'integer' || domain === 'decimal';
}

/**
 * Checks that one element belongs to the list's measurement, and records it when it is first.
 *
 * A quantity in `kg` and one in `lb` are not two unequal values: v1 defines no unit
 * conversion, so the language refuses to compare them. The message is the one
 * `compareQuantities`/`compareMoney`/`compareDurations` raise, so a value-stated mismatch
 * reads the same through `==`, `sort`, `sum` and `distinct`.
 */
export function observeEquality(
  element: SequenceElement,
  scope: EqualityScope,
  path: string,
): void {
  if (element.value === null) return;
  switch (element.domain) {
    case 'quantity': {
      const quantity = toQuantityValue(element.value, path);
      if (scope.quantityUnit === undefined) {
        scope.quantityUnit = quantity.unit;
        return;
      }
      if (scope.quantityUnit !== quantity.unit) {
        throw new AxiomError(
          'ENGINE_ERROR',
          `quantity operands differ in unit: ${quantity.unit} and ${scope.quantityUnit}; v1 defines no unit conversion`,
          path,
        );
      }
      return;
    }
    case 'money': {
      const money = toMoneyValue(element.value, path);
      if (scope.moneyCurrency === undefined) {
        scope.moneyCurrency = money.currency;
        scope.moneyScale = money.scale;
        return;
      }
      if (scope.moneyCurrency !== money.currency || scope.moneyScale !== money.scale) {
        throw new AxiomError(
          'ENGINE_ERROR',
          `money operands differ in currency or scale: ${money.currency}/${String(money.scale)} and ${scope.moneyCurrency}/${String(scope.moneyScale)}`,
          path,
        );
      }
      return;
    }
    case 'duration': {
      const duration = toDurationValue(element.value, path);
      if (scope.durationUnit === undefined) {
        scope.durationUnit = duration.unit;
        return;
      }
      if (scope.durationUnit !== duration.unit) {
        throw new AxiomError(
          'ENGINE_ERROR',
          `duration operands differ in unit: ${duration.unit} and ${scope.durationUnit}; v1 defines no unit conversion`,
          path,
        );
      }
      return;
    }
    default:
      return;
  }
}

/** The ordering and equality the algorithms use. */
export interface SequenceAlgebra {
  /** The language order of two elements, or `undefined` when their domains have none. */
  compare(left: SequenceElement, right: SequenceElement, path: string): number | undefined;
  /** The language equality of two elements (`EXPR-5.1.10`). */
  equal(left: SequenceElement, right: SequenceElement, path: string): boolean;
}

/** Canonical decimal text without insignificant zeros: `-0`, `01.10` and `1.1` collapse. */
function decimalToken(text: string): string {
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const point = unsigned.indexOf('.');
  const rawWhole = point === -1 ? unsigned : unsigned.slice(0, point);
  let wholeStart = 0;
  while (wholeStart < rawWhole.length && rawWhole.charCodeAt(wholeStart) === 0x30) wholeStart += 1;
  const whole = wholeStart === rawWhole.length ? '0' : rawWhole.slice(wholeStart);
  let fraction = '';
  if (point !== -1) {
    let fracEnd = unsigned.length;
    while (fracEnd > point + 1 && unsigned.charCodeAt(fracEnd - 1) === 0x30) fracEnd -= 1;
    fraction = unsigned.slice(point + 1, fracEnd);
  }
  const magnitude = fraction === '' ? whole : `${whole}.${fraction}`;
  return magnitude === '0' ? '0' : `${negative ? '-' : ''}${magnitude}`;
}

/**
 * The one equality token the language's distinctness operators share: `distinct`, `is_unique`
 * and `count_distinct` all key a class with this function, so the three cannot answer three
 * different questions about the same list. It is the equality rule `==` states — numerics by
 * canonical decimal value across `integer`/`decimal`, money by currency, scale and minor
 * amount, quantity and duration by unit and amount, and the remaining primitives by their
 * canonical text or boolean.
 *
 * The choices the audit left open, now stated:
 * - A domainless text value is its canonical text, with no domain prefix, so it is the same
 *   class as a declared `string`/`date`/`instant`/`time` spelling of that text. That is what
 *   `==` already answers for the pair (a value with no declaration beside one with a
 *   declaration falls back to wire equality), and it is the only reading under which the three
 *   operators and `==` agree.
 * - A keyed member's domain is the member's declared primitive: the array's `items`/`fields`
 *   declaration for a row, and the element record's own declaration for a list literal of
 *   declared record fields. A member declared `string` therefore compares as text even when the
 *   value door never carried a per-element member map. Only an undeclared member falls back to
 *   the value's own shape, exactly as `valuesEqual` does.
 * - A measurement domain's unit/currency mismatch is not a token at all: `observeEquality`
 *   refuses it before this runs, because the language refuses to compare two units rather
 *   than calling them unequal.
 *
 * The token is what makes `distinct` linear; it is not the rule, and a record or list element
 * has no token because `distinct` requires a primitive element type at compile time.
 */
export function sequenceToken(element: SequenceElement, path: string): string {
  const { domain, value } = element;
  // The empty value is one value of every domain, so it is one class in every list.
  if (value === null) return 'null';
  if (domain === 'integer' || domain === 'decimal') {
    if (typeof value === 'number' || typeof value === 'string') {
      return `n:${decimalToken(typeof value === 'number' ? String(value) : value)}`;
    }
    throw new AxiomError('ENGINE_ERROR', 'a numeric element is not a number', path);
  }
  switch (domain) {
    case 'money': {
      const money = toMoneyValue(value, path);
      return `m:${money.currency}:${String(money.scale)}:${BigInt(money.minor).toString()}`;
    }
    case 'quantity': {
      const quantity = toQuantityValue(value, path);
      return `q:${quantity.unit}:${decimalToken(quantity.value)}`;
    }
    case 'duration': {
      const duration = toDurationValue(value, path);
      return `d:${duration.unit}:${String(duration.amount)}`;
    }
    case 'boolean':
      if (typeof value !== 'boolean') {
        throw new AxiomError('ENGINE_ERROR', 'a boolean element is not a boolean', path);
      }
      return `b:${String(value)}`;
    case 'string':
    case 'date':
    case 'instant':
    case 'time':
      if (typeof value !== 'string') {
        throw new AxiomError('ENGINE_ERROR', `a ${domain} element is not text`, path);
      }
      return `s:${value}`;
    case undefined:
      if (typeof value === 'number') return `n:${decimalToken(String(value))}`;
      if (typeof value === 'string') return `s:${value}`;
      if (typeof value === 'boolean') return `b:${String(value)}`;
      throw new AxiomError(
        'ENGINE_ERROR',
        'an element of no stated domain cannot be compared',
        path,
      );
    default:
      throw new AxiomError(
        'ENGINE_ERROR',
        `\`sort\` and \`distinct\` read elements of one primitive domain, got ${domain}`,
        path,
      );
  }
}

/**
 * A copy in ascending canonical order, stable: two elements the order calls equal keep the
 * order they arrived in. An element the order cannot place is refused, because a list with an
 * unstably ordered member has no sorted form to return.
 */
export function sortElements(
  elements: readonly SequenceElement[],
  algebra: SequenceAlgebra,
  path: string,
): readonly SequenceElement[] {
  const ordered = [...elements];
  ordered.sort((left, right) => {
    const order = algebra.compare(left, right, path);
    if (order === undefined) {
      throw new AxiomError('ENGINE_ERROR', 'sort requires elements of one orderable domain', path);
    }
    return order;
  });
  return ordered;
}

/**
 * The copy with the first occurrence of each value kept, in input order.
 *
 * Distinctness is the equality rule `==` states: numerics by value across `integer`/`decimal`,
 * text by its canonical text, and a domainless member compared in the one domain its siblings
 * state. A list whose quantities differ in unit or whose money differs in currency or scale is
 * refused exactly as `<`, `sum` and `min` refuse it — never split into two classes. The token
 * therefore observes the list's single measurement before it names an equivalence class.
 */
export function distinctElements(
  elements: readonly SequenceElement[],
  _algebra: SequenceAlgebra,
  path: string,
): readonly SequenceElement[] {
  const agreed = agreedDomainOf(elements.map((element) => element.domain));
  const scope: EqualityScope = {};
  const seen = new Set<string>();
  const kept: SequenceElement[] = [];
  for (const element of elements) {
    const resolved =
      element.domain === undefined && agreed !== undefined
        ? { ...element, domain: agreed }
        : element;
    observeEquality(resolved, scope, path);
    const token = sequenceToken(resolved, path);
    if (seen.has(token)) continue;
    seen.add(token);
    kept.push(element);
  }
  return kept;
}

/** The copy in reverse order. */
export function reverseElements(elements: readonly SequenceElement[]): readonly SequenceElement[] {
  return [...elements].reverse();
}

/**
 * The `count` elements from `start`, clamped to the list: a start at or past the end is empty,
 * and a window that runs past the end stops there. A negative start or count is refused, as
 * `substring` refuses it, so no reading has to guess a clamp the author did not write.
 */
export function sliceElements(
  elements: readonly SequenceElement[],
  start: number,
  count: number,
  path: string,
): readonly SequenceElement[] {
  if (!Number.isSafeInteger(start) || start < 0) {
    throw new AxiomError('ENGINE_ERROR', 'slice requires a non-negative integer start', path);
  }
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new AxiomError('ENGINE_ERROR', 'slice requires a non-negative integer count', path);
  }
  return elements.slice(start, start + count);
}

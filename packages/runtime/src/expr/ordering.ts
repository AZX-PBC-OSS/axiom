import { AxiomError } from '../model/errors.js';
import type { LiteralDomain, WireValue } from '../model/types.js';
import {
  isRecord,
  isSafeInteger,
  isWireArray,
  sameWireValue,
  wireMembers,
} from '../model/values.js';
import type { RuntimeValue } from './builtins.js';
import { asDecimalString, compareDecimalTexts } from './decimal.js';
import { compareDurations } from '../model/duration.js';
import { compareMoney, toMoneyValue } from './money.js';
import { compareQuantities } from './quantity.js';
import { compareCodePoints } from './strings.js';

/**
 * The language's canonical order and equality, stated once over a value together with the
 * domain its artifact declares.
 *
 * The compiled evaluator reads both from `EvaluatedValue`; the value-only door (documentation
 * examples, `applyBuiltin`) receives a value and, where the caller knows it, the literal's
 * declared domain. Sharing the comparison is what keeps the two doors from ordering the same
 * pair differently: an untyped `between(decimal "10", decimal "9", decimal "20")` used to
 * compare `"10"` with `"9"` as code points and answer `false`.
 */

/** One value and the domain the artifact states for it, if any. */
export interface DomainedValue {
  readonly value: RuntimeValue;
  readonly domain: LiteralDomain | undefined;
  /**
   * The element domains of a list value, when the producer knew them.
   *
   * A list becomes a plain wire array on the way through `if` or `??`, so without this a
   * comparison would lose the declaration its members were read under and compare them by
   * spelling. `EXPR-6.1.3` unifies `list<integer>` with `list<decimal>` to `list<decimal>`, and
   * `EXPR-10.1.1` makes a computed list compare as a written one does, so the members must keep
   * the domain their producer attached rather than fall back to structural equality.
   */
  readonly elementDomains?: readonly (LiteralDomain | undefined)[];
}

/** A value with no stated domain, for a caller that holds only the value. */
export function domained(value: RuntimeValue): DomainedValue {
  return { value, domain: undefined };
}

/** Whether one stated domain is the numeric pair `integer`/`decimal`. */
function isNumericDomain(domain: LiteralDomain | undefined): boolean {
  return domain === 'integer' || domain === 'decimal';
}

/** Whether a value takes part in numeric comparison: a safe integer, or a numeric domain. */
function isNumericValue(operand: DomainedValue): boolean {
  if (operand.value === null) return false;
  if (typeof operand.value === 'number') return isSafeInteger(operand.value);
  return isNumericDomain(operand.domain);
}

/** Canonical decimal text of a numeric operand, refusing a non-numeric one. */
function numericText(operand: DomainedValue, path: string) {
  if (typeof operand.value === 'number') {
    if (!isSafeInteger(operand.value)) {
      throw new AxiomError('ENGINE_ERROR', 'operand is not numeric', path);
    }
    return asDecimalString(String(operand.value), path);
  }
  if (typeof operand.value === 'string') return asDecimalString(operand.value, path);
  throw new AxiomError('ENGINE_ERROR', 'operand is not numeric', path);
}

function compareNumeric(left: DomainedValue, right: DomainedValue, path: string): number {
  if (typeof left.value === 'number' && typeof right.value === 'number') {
    if (left.value === right.value) return 0;
    return left.value < right.value ? -1 : 1;
  }
  return compareDecimalTexts(numericText(left, path), numericText(right, path), path);
}

/**
 * Domains whose values order by their canonical text (`date`/`instant` are ISO text).
 *
 * Exported because the compiled evaluator's ordered comparison asks the same question; one set
 * is what keeps the two doors from ordering one pair and refusing its twin.
 */
export const TEXT_ORDERED: ReadonlySet<LiteralDomain> = new Set([
  'string',
  'date',
  'instant',
  'time',
]);

/** Whether a value has the money shape, exactly as the money reader states it. */
function isMoneyShaped(value: WireValue): boolean {
  const members = wireMembers(value);
  return (
    members !== undefined &&
    typeof members['minor'] === 'string' &&
    typeof members['currency'] === 'string' &&
    typeof members['scale'] === 'number'
  );
}

/** Whether a value has the quantity shape: a decimal amount and a unit. */
function isQuantityShaped(value: WireValue): boolean {
  const members = wireMembers(value);
  return (
    members !== undefined &&
    typeof members['value'] === 'string' &&
    typeof members['unit'] === 'string'
  );
}

/** Whether a value has the duration shape: a whole amount and a unit. */
function isDurationShaped(value: WireValue): boolean {
  const members = wireMembers(value);
  return (
    members !== undefined &&
    typeof members['amount'] === 'number' &&
    typeof members['unit'] === 'string'
  );
}

/**
 * The order two domained values share, or `undefined` when the shared domain has none.
 *
 * Numeric operands compare numerically across `integer`/`decimal` (`EXPR-5.1.10`); every other
 * pair needs one stated domain. Two operands with no stated domain fall back to their shapes —
 * numbers numerically and text by code point — which is what the value-only door has to work
 * with, and never a guess that a string is a number.
 */
export function compareByDomain(
  left: DomainedValue,
  right: DomainedValue,
  path: string,
): number | undefined {
  if (left.value === null || right.value === null) return undefined;
  if (isNumericValue(left) && isNumericValue(right)) return compareNumeric(left, right, path);
  if (left.domain !== right.domain && (left.domain !== undefined || right.domain !== undefined)) {
    return undefined;
  }
  const domain = left.domain ?? right.domain;
  if (domain === undefined) {
    if (typeof left.value === 'number' && typeof right.value === 'number') {
      return compareNumeric(left, right, path);
    }
    if (typeof left.value === 'string' && typeof right.value === 'string') {
      return compareCodePoints(left.value, right.value);
    }
    // A measurement's shape is its spelling — `{minor,currency,scale}` is money,
    // `{value,unit}` is a quantity and `{amount,unit}` a duration — so the value-only door can
    // order one without a declaration. A mixed pair is refused by the comparator, never coerced.
    if (isRecord(left.value) && isRecord(right.value)) {
      if (isMoneyShaped(left.value) && isMoneyShaped(right.value)) {
        return compareMoney(toMoneyValue(left.value, path), toMoneyValue(right.value, path), path);
      }
      if (isQuantityShaped(left.value) && isQuantityShaped(right.value)) {
        return compareQuantities(left.value, right.value, path);
      }
      if (isDurationShaped(left.value) && isDurationShaped(right.value)) {
        return compareDurations(left.value, right.value, path);
      }
    }
    return undefined;
  }
  switch (domain) {
    case 'integer':
    case 'decimal':
      return compareNumeric(left, right, path);
    case 'money':
      return compareMoney(toMoneyValue(left.value, path), toMoneyValue(right.value, path), path);
    case 'quantity':
      return compareQuantities(left.value, right.value, path);
    case 'duration':
      return compareDurations(left.value, right.value, path);
    default:
      return TEXT_ORDERED.has(domain) &&
        typeof left.value === 'string' &&
        typeof right.value === 'string'
        ? compareCodePoints(left.value, right.value)
        : undefined;
  }
}

/**
 * Equality under the rule: numeric across `integer`/`decimal`, never across domains, and
 * money/quantity/duration by value *and* unit. A list compares element by element under the same
 * rule, keeping each member's element domain when the producer attached one.
 *
 * This is the one language equality. `==` and `!=` in the compiled evaluator reach it through
 * `valuesEqual`, and the value-only door reaches it through the sequence algebra, so a money pair
 * cannot be refused by one and answered `FAIL` by the other.
 */
export function equalByDomain(left: DomainedValue, right: DomainedValue, path: string): boolean {
  if (isNumericValue(left) && isNumericValue(right)) return compareNumeric(left, right, path) === 0;
  if (left.domain !== undefined && right.domain !== undefined && left.domain !== right.domain) {
    return false;
  }
  if (left.domain === 'quantity' && right.domain === 'quantity') {
    return compareQuantities(left.value, right.value, path) === 0;
  }
  if (left.domain === 'money' && right.domain === 'money') {
    return (
      compareMoney(toMoneyValue(left.value, path), toMoneyValue(right.value, path), path) === 0
    );
  }
  if (left.domain === 'duration' && right.domain === 'duration') {
    return compareDurations(left.value, right.value, path) === 0;
  }
  if (isWireArray(left.value) && isWireArray(right.value)) {
    const leftItems = left.value;
    const rightItems = right.value;
    if (leftItems.length !== rightItems.length) return false;
    return leftItems.every((element, index) => {
      const other = rightItems[index];
      if (other === undefined) return false;
      return equalByDomain(
        { value: element, domain: left.elementDomains?.[index] },
        { value: other, domain: right.elementDomains?.[index] },
        path,
      );
    });
  }
  return sameWireValue(left.value, right.value);
}

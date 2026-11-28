import type { RuntimeValue } from '../../expr/builtins.js';
import { asDecimalString, compareDecimalTexts } from '../../expr/decimal.js';
import { compareCodePoints } from '../../expr/strings.js';
import { TEXT_ORDERED, equalByDomain } from '../../expr/ordering.js';
import { AxiomError } from '../../model/errors.js';
import type { DecimalString, LiteralDomain } from '../../model/types.js';
import { isSafeInteger } from '../../model/values.js';
import type { EvaluatedValue } from './value.js';
import { compareMoneyValues } from './money-ops.js';
import { compareQuantities } from '../../expr/quantity.js';
import { compareDurations } from '../../model/duration.js';

/**
 * Whether an operand takes part in numeric comparison. The domain the artifact states decides
 * it: only `integer` and `decimal` are numeric, and `null` is a value of its own domain rather
 * than a number. An integer runtime value is a safe integer number by construction; text is
 * never numeric by spelling, because a spelling is not a declaration.
 */
export function isNumericOperand(operand: EvaluatedValue): boolean {
  if (operand.value === null) return false;
  if (typeof operand.value === 'number') return isSafeInteger(operand.value);
  return operand.domain === 'integer' || operand.domain === 'decimal';
}

export function numericText(value: RuntimeValue, path: string): DecimalString {
  if (typeof value === 'number') {
    if (!isSafeInteger(value)) {
      throw new AxiomError('ENGINE_ERROR', 'operand is not numeric', path);
    }
    return asDecimalString(String(value), path);
  }
  if (typeof value === 'string') return asDecimalString(value, path);
  throw new AxiomError('ENGINE_ERROR', 'operand is not numeric', path);
}

function compareNumeric(left: EvaluatedValue, right: EvaluatedValue, path: string): number {
  // Two safe integers compare exactly as numbers: no decimal text to build, no Decimal
  // to construct. Numeric comparison is the most common operation in a rule set, and
  // this is the whole path for an integer field against an integer literal.
  if (typeof left.value === 'number' && typeof right.value === 'number') {
    if (left.value === right.value) return 0;
    return left.value < right.value ? -1 : 1;
  }
  return compareDecimalTexts(numericText(left.value, path), numericText(right.value, path), path);
}

/** The name a refusal uses for one operand's stated domain, including the absent declaration. */
function domainName(operand: EvaluatedValue): string {
  return operand.domain ?? 'undeclared';
}

/**
 * Ordering under `<`, decided by the domains the artifact states rather than by a value's
 * JavaScript type.
 *
 * Two operands order exactly when their domains agree, with `integer`/`decimal` the one
 * documented cross-domain pair (`EXPR-5.1.10`). A typed operand beside one whose domain the
 * artifact does not state is refused: the alternative was comparing `"1000"` and `"200"` as
 * code points, which turned an out-of-range reading into a passing safety check. Two
 * domainless strings still order, which is the one case a value's own shape is the domain.
 *
 * Returns `undefined` when the shared domain has no order (a boolean, record or array); a
 * caller that requires an order turns that into its own refusal.
 */
export function compareOrdered(
  left: EvaluatedValue,
  right: EvaluatedValue,
  path: string,
): number | undefined {
  // The empty value has no place in an order; callers answer `UNKNOWN` for it before here.
  if (left.value === null || right.value === null) return undefined;
  const leftDomain = left.domain;
  const rightDomain = right.domain;
  if (leftDomain === undefined || rightDomain === undefined) {
    if (leftDomain !== rightDomain) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `an ordered comparison requires both operands to state a language domain, got ${domainName(left)} and ${domainName(right)}; convert the undeclared operand explicitly`,
        path,
      );
    }
    return typeof left.value === 'string' && typeof right.value === 'string'
      ? compareCodePoints(left.value, right.value)
      : undefined;
  }
  if (leftDomain !== rightDomain) {
    if (isNumericDomain(leftDomain) && isNumericDomain(rightDomain)) {
      return compareNumeric(left, right, path);
    }
    throw new AxiomError(
      'ENGINE_ERROR',
      `an ordered comparison requires one domain, got ${leftDomain} and ${rightDomain}`,
      path,
    );
  }
  switch (leftDomain) {
    case 'integer':
    case 'decimal':
      return compareNumeric(left, right, path);
    case 'money':
      return compareMoneyValues(left.value, right.value, path);
    case 'quantity':
      return compareQuantities(left.value, right.value, path);
    case 'duration':
      return compareDurations(left.value, right.value, path);
    default:
      return TEXT_ORDERED.has(leftDomain) &&
        typeof left.value === 'string' &&
        typeof right.value === 'string'
        ? compareCodePoints(left.value, right.value)
        : undefined;
  }
}

/** Whether one stated domain belongs to the numeric pair `integer`/`decimal`. */
function isNumericDomain(domain: LiteralDomain): boolean {
  return domain === 'integer' || domain === 'decimal';
}

/**
 * Equality under the rule, delegated to the one language equality.
 *
 * `==` and `!=` must answer exactly what `distinct`, `is_unique` and `count_distinct` decide, so
 * this is an adapter over `equalByDomain` rather than a second walk: a money pair with two
 * currencies is refused here because it is refused there, never compared as two wire objects.
 * The list membership of the language (element domains the producer attached) is carried by
 * `DomainedValue`, so a computed list keeps the declaration it was produced under.
 */
export function valuesEqual(left: EvaluatedValue, right: EvaluatedValue, path: string): boolean {
  return equalByDomain(left, right, path);
}

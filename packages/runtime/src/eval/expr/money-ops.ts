import { compareMoney, toMoneyValue } from '../../expr/money.js';
import type { WireValue } from '../../model/types.js';
import { wireMembers } from '../../model/values.js';

/**
 * Ordering of two money wire values, or `undefined` when either is not a money object.
 *
 * A minor amount is an exact integer, so the comparison is integer comparison; the currency
 * and scale match is enforced by `compareMoney`, because money that spells an amount at a
 * different scale is a different value rather than a coerced one.
 */
export function compareMoneyValues(
  left: WireValue,
  right: WireValue,
  path: string,
): number | undefined {
  const leftMembers = wireMembers(left);
  const rightMembers = wireMembers(right);
  if (leftMembers === undefined || rightMembers === undefined) return undefined;
  return compareMoney(toMoneyValue(leftMembers, path), toMoneyValue(rightMembers, path), path);
}

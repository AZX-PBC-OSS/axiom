import { Decimal } from 'decimal.js';

/**
 * The working decimal constructor one arithmetic operand needs, and how much this module retains.
 *
 * `pow` is the one operation that does not work on scaled integers: it hands `decimal.js` both
 * operands at a precision wide enough to hold every significant digit they carry, because an
 * operand the wire admitted must not be rounded before the power is computed. The cost is a
 * constructor clone per width.
 *
 * The width is not a closed set. A stored decimal is canonical text whose integer and fractional
 * runs each reach the decimal exponent budget (4096 digits), so a record can name thousands of
 * distinct widths, and a host that validates records for a shift sees one per request. Caching a
 * constructor per width would grow this module by ~3.5 KB for every width a record has ever
 * named, with nothing to release it — the map is process-global and no session owns it.
 *
 * The policy is therefore two-tiered, with a ceiling this file states rather than implies:
 *
 * - the result budget's own constructor is the one the caller already holds (`AxiomDecimal`);
 * - a wider operand reaches a small fixed cache, so an item rule over a list that shares one
 *   width pays one clone rather than one per row. `MAX_RETAINED_WORKING_DECIMALS` bounds it at
 *   four constructors — about 14 KB at the ~3.5 KB each `Decimal.clone` costs — and the oldest
 *   width is dropped when a fifth arrives. Four covers the two operands of `pow` across the
 *   widths a form's own fields declare, and a record that cycles through more widths than that
 *   evicts rather than accumulates.
 *
 * `retainedWorkingDecimals` is a measurement hook, never an input: no decision reads it.
 */

/** The widest number of wider-precision constructors this module keeps. */
export const MAX_RETAINED_WORKING_DECIMALS = 4;

const retained = new Map<number, Decimal.Constructor>();

export function workingDecimal(
  precision: number,
  resultBudget: number,
  budgetConstructor: Decimal.Constructor,
): Decimal.Constructor {
  if (precision === resultBudget) return budgetConstructor;
  const cached = retained.get(precision);
  if (cached !== undefined) return cached;
  const constructor = Decimal.clone({
    precision,
    toExpNeg: -9e15,
    toExpPos: 9e15,
  });
  if (retained.size >= MAX_RETAINED_WORKING_DECIMALS) {
    const oldest = retained.keys().next();
    if (!oldest.done) retained.delete(oldest.value);
  }
  retained.set(precision, constructor);
  return constructor;
}

/** The working-precision constructors this module retains: at most the stated ceiling. */
export function retainedWorkingDecimals(): number {
  return retained.size;
}

/**
 * Clears the retained constructors. A test seam: the cache is process-global by design, so a
 * case that measures what it retains must start from a known state rather than the order the
 * shuffle chose.
 */
export function resetRetainedWorkingDecimals(): void {
  retained.clear();
}

/**
 * The one definition of a canonical integer.
 *
 * A JSON integer is safe and never `-0`: `-0` is the integer zero with a spelling the canonical
 * profile refuses, so a value that carries it cannot be hashed reproducibly. Every reader that
 * means "a canonical integer" asks this function rather than re-spelling
 * `Number.isSafeInteger(x) && !Object.is(x, -0)`; a copy that omits the second arm is exactly the
 * defect class that let `-0` through the wire and into a report.
 *
 * This module imports nothing, so a leaf reader (`expr/decimal.ts`) and `model/values.ts` can
 * both reach it without a cycle.
 */
export function isSafeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && !Object.is(value, -0);
}

import { isUndetermined } from '../model/types.js';
import type { DecimalString, Outcome, Undetermined } from '../model/types.js';
import { asDecimalString, sumDecimalTexts } from './decimal.js';

/**
 * `and` from the 4×4 lattice, `spec/semantics/expr-v1.md`.
 * Precedence: `FAIL` > `UNKNOWN` > `DEFERRED` > `PASS`, so a missing local reading
 * is never hidden behind a server-only check.
 */
export function and4(a: Outcome, b: Outcome): Outcome {
  if (a === 'FAIL' || b === 'FAIL') return 'FAIL';
  if (a === 'UNKNOWN' || b === 'UNKNOWN') return 'UNKNOWN';
  if (a === 'DEFERRED' || b === 'DEFERRED') return 'DEFERRED';
  return 'PASS';
}

/** `or` from the 4×4 lattice. Precedence: `PASS` > `UNKNOWN` > `DEFERRED` > `FAIL`. */
export function or4(a: Outcome, b: Outcome): Outcome {
  if (a === 'PASS' || b === 'PASS') return 'PASS';
  if (a === 'UNKNOWN' || b === 'UNKNOWN') return 'UNKNOWN';
  if (a === 'DEFERRED' || b === 'DEFERRED') return 'DEFERRED';
  return 'FAIL';
}

/** `not` from the 4×4 lattice: only the decided outcomes flip. */
export function not4(a: Outcome): Outcome {
  switch (a) {
    case 'PASS':
      return 'FAIL';
    case 'FAIL':
      return 'PASS';
    case 'UNKNOWN':
      return 'UNKNOWN';
    case 'DEFERRED':
      return 'DEFERRED';
  }
}

/** Folds outcomes with `and4`; an empty list is `PASS`, as `all([])` is. */
export function andAll(outcomes: readonly Outcome[]): Outcome {
  return outcomes.reduce<Outcome>(and4, 'PASS');
}

/** Lifts a boolean result to an outcome; a sentinel lifts to itself. */
export function liftOutcome(value: boolean | Undetermined): Outcome {
  if (isUndetermined(value)) return value.undetermined;
  return value ? 'PASS' : 'FAIL';
}

export function sumDecimals(
  values: readonly (DecimalString | Undetermined)[] | Undetermined,
  path = '',
): DecimalString | Undetermined {
  if (isUndetermined(values)) return values;
  if (values.length === 0) return asDecimalString('0');
  for (const value of values) {
    if (isUndetermined(value) && value.undetermined === 'UNKNOWN') return value;
  }
  for (const value of values) {
    if (isUndetermined(value)) return value;
  }
  return sumDecimalTexts(
    values.filter((value): value is DecimalString => !isUndetermined(value)),
    path,
  );
}

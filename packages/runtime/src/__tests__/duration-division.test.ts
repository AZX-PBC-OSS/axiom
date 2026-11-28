import { describe, expect, it } from 'vitest';
import type { EvaluatedValue } from '../../dist/eval/expr/value.js';
import { applyArithmetic } from '../../dist/eval/expr/arithmetic.js';

/**
 * `duration / number` rounds once, from the exact rational.
 *
 * The old path divided at the 34-significant-digit `/` precision and then rounded that
 * quotient to a whole unit. A quotient a hair below one half was rounded up to exactly `0.5`
 * by the first step, and the second step then answered one unit where the exact quotient
 * belongs below the half.
 */

function minutes(amount: number): EvaluatedValue {
  return { kind: 'value', value: { amount, unit: 'minutes' }, domain: 'duration' };
}

function decimal(value: string): EvaluatedValue {
  return { kind: 'value', value, domain: 'decimal' };
}

describe('duration / number rounds once', () => {
  it('divides a duration by a wide decimal with one rounding', () => {
    // `1 / (2 + 1e-39)` is just below one half. Rounding the 34-digit quotient first yields
    // `0.5`, which the whole-unit rounding turns into `1`; the exact rational rounds to `0`.
    expect(applyArithmetic('/', [minutes(1), decimal(`2.${'0'.repeat(38)}1`)])).toEqual({
      kind: 'value',
      value: { amount: 0, unit: 'minutes' },
      domain: 'duration',
    });
  });

  it('keeps an exact half rounding half up', () => {
    expect(applyArithmetic('/', [minutes(3), decimal('2')])).toEqual({
      kind: 'value',
      value: { amount: 2, unit: 'minutes' },
      domain: 'duration',
    });
  });

  it('scales an exact quotient without rounding', () => {
    expect(applyArithmetic('/', [minutes(12), decimal('4')])).toEqual({
      kind: 'value',
      value: { amount: 3, unit: 'minutes' },
      domain: 'duration',
    });
  });
});

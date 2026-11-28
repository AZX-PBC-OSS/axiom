import { describe, expect, it } from 'vitest';
import { parseDecimal, tryDecimalString } from '@azx-pbc/axiom-runtime';

/**
 * A typed decimal literal is held to the operand exponent budget, not only to the
 * significant-digit budget.
 *
 * `parseDecimal` is the compiler's literal reader, and `tryDecimalString`/`toScaledInteger`
 * are every operand reader's. Admitting a literal one of them refuses let the compiler build an
 * artifact carrying text the evaluator cannot read back.
 */

describe('a typed decimal literal stays inside the operand exponent budget', () => {
  it('refuses a typed decimal literal past the exponent budget', () => {
    // 4,097 integer digits: one past the widest run either door carries.
    const tooWide = `1${'0'.repeat(4096)}`;
    expect(tryDecimalString(tooWide)).toBeUndefined();
    expect(() => parseDecimal(tooWide)).toThrow(
      /decimal magnitude exceeds 4096 digits before or after the point/,
    );
  });

  it('admits the widest integer literal the operand reader admits', () => {
    const widest = `1${'0'.repeat(4095)}`;
    expect(tryDecimalString(widest)).toBe(widest);
    expect(parseDecimal(widest).toFixed()).toBe(widest);
  });

  it('counts fractional digits against the same budget', () => {
    const widest = `0.${'0'.repeat(4095)}1`;
    expect(parseDecimal(widest).toFixed()).toBe(widest);
    const tooWide = `0.${'0'.repeat(4096)}1`;
    expect(tryDecimalString(tooWide)).toBeUndefined();
    expect(() => parseDecimal(tooWide)).toThrow(
      /decimal magnitude exceeds 4096 digits before or after the point/,
    );
  });
});

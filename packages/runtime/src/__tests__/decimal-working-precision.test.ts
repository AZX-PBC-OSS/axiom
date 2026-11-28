import { beforeEach, describe, expect, it } from 'vitest';
import { AxiomDecimal, asDecimalString, powDecimal } from '@azx-pbc/axiom-runtime';
import {
  MAX_RETAINED_WORKING_DECIMALS,
  resetRetainedWorkingDecimals,
  retainedWorkingDecimals,
  workingDecimal,
} from '../../dist/expr/decimal-precision.js';

/**
 * The working precision `pow` parses its operands at is a module-global decision, and the widths
 * it can be asked for are not a closed set: a stored decimal is canonical text whose integer and
 * fractional runs each reach the decimal exponent budget, so a record can name thousands of
 * distinct widths. A constructor retained per width would grow a process-global map with every
 * width a record has ever named, and no session would own the release.
 *
 * These cases pin the policy: the result budget's own constructor is shared, a repeated wider
 * width reuses one constructor, and the set of wider widths is capped rather than accumulated.
 */

/** A canonical decimal with `digits` significant digits: a one, zeros, and a final one. */
function wideOperand(digits: number): string {
  return `1${'0'.repeat(digits - 2)}1`;
}

describe('the working decimal constructor', () => {
  beforeEach(() => {
    resetRetainedWorkingDecimals();
  });

  it('computes at the result budget with the shared constructor', () => {
    expect(powDecimal(asDecimalString('2'), asDecimalString('10'), 0, 'half_up')).toBe('1024');
    // The budget constructor is the caller's, so it costs this module no entry at all.
    expect(workingDecimal(34, 34, AxiomDecimal)).toBe(AxiomDecimal);
    expect(retainedWorkingDecimals()).toBe(0);
  });

  it('reuses one constructor for a repeated width', () => {
    const first = workingDecimal(40, 34, AxiomDecimal);
    expect(workingDecimal(40, 34, AxiomDecimal)).toBe(first);
    expect(retainedWorkingDecimals()).toBe(1);
  });

  it('caps the wider widths a record can name', () => {
    for (let digits = 41; digits <= 241; digits += 1) {
      // The result needs more than the 34-digit budget, so this refuses after the operand has
      // been parsed at its own width. The refusal is the point: the constructor was required.
      expect(() =>
        powDecimal(asDecimalString(wideOperand(digits)), asDecimalString('2'), 2, 'half_up'),
      ).toThrow(/significant digits/);
    }
    // 200 distinct widths reached the cache; the ceiling, not the width count, is what it holds.
    // Exactly the ceiling, because a policy that evicts on every insert or never reaches the
    // ceiling would still satisfy a `<=` assertion while retaining the wrong policy.
    expect(retainedWorkingDecimals()).toBe(MAX_RETAINED_WORKING_DECIMALS);
  });

  it('clears the retained constructors when a case asks', () => {
    expect(workingDecimal(40, 34, AxiomDecimal)).not.toBe(AxiomDecimal);
    expect(retainedWorkingDecimals()).toBe(1);
    resetRetainedWorkingDecimals();
    expect(retainedWorkingDecimals()).toBe(0);
  });

  it('still computes a power whose wide operand rounds inside the result budget', () => {
    // A wide literal whose digits cancel: `1.000…1 ^ 1` at two decimal places is `1.00`, so the
    // wide working precision is exercised without a refusal.
    const wide = `1.${'0'.repeat(60)}1`;
    expect(powDecimal(asDecimalString(wide), asDecimalString('1'), 2, 'half_up')).toBe('1');
  });
});

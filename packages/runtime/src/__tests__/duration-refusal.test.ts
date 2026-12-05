import { describe, expect, it } from 'vitest';
import { AxiomError, applyBuiltin } from '@azx-pbc/axiom-runtime';

/**
 * Duration conversion refusal wording contract, `MODEL-2.1.24`.
 *
 * The clause says `duration_minutes(d)` and `duration_seconds(d)` "answer whole numbers and
 * refuse a conversion that would lose a part". The refusal exists; the sentence it raises does
 * not name the conversion that was asked for. `duration_minutes(90 seconds)` is a fractional
 * *minute*, and the message a host relays says `duration_seconds` and "seconds", so an operator
 * reading it looks at the wrong call. This test asserts the contract a refusal is held to in
 * this tree: it names the operation the caller made and the loss that made it impossible.
 */

describe('a duration conversion that would lose a part', () => {
  it('refuses a fractional minute by naming duration_minutes', () => {
    const error = ((): AxiomError => {
      try {
        applyBuiltin('duration_minutes', [{ amount: 90, unit: 'seconds' }]);
      } catch (thrown) {
        if (thrown instanceof AxiomError) return thrown;
        throw thrown;
      }
      throw new Error('the conversion accepted a value it must refuse');
    })();
    expect(error.message).toContain('duration_minutes');
    expect(error.message).not.toContain('duration_seconds');
    expect(error.detail).toContain('minute');
  });
});

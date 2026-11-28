import { describe, expect, it } from 'vitest';
import { AxiomError, applyBuiltin, isWireValue } from '@azx-pbc/axiom-runtime';

/**
 * The civil-clock and duration edges the canonical arithmetic must not drift on.
 *
 * Four defects are pinned here: three are a *silent* wrong answer rather than a refusal, and one
 * is a refusal that names the wrong call.
 *
 * 1. `minutes_between` over `time`/`duration` used `Math.trunc` on a negative fraction, which is
 *    `-0`. `-0` is outside `WireValue`, so a sealed report carrying it is refused by the runtime's
 *    own cache door and two bodies differing only `-0`/`0` share one `reportHash`.
 * 2. `duration_minutes` / `duration_seconds` multiplied a safe integer in doubles, so an amount
 *    above `2^53` produced a rounded minute count instead of the refusal `EXPR-11.1.2` asks for.
 * 3. `add_minutes` over `time` computed the shift in doubles and wrapped modulo one day, so a
 *    large shift reported a plausible but wrong clock reading.
 * 4. `duration_minutes` refused a fractional minute by naming `duration_seconds`, so a host
 *    relaying the refusal pointed an operator at a call they never made.
 *
 * Every test states the exact answer, not merely "not the old answer", because the failure mode
 * is a number that looks right.
 */

const seconds = (amount: number): { readonly amount: number; readonly unit: 'seconds' } => ({
  amount,
  unit: 'seconds',
});

const hours = (amount: number): { readonly amount: number; readonly unit: 'hours' } => ({
  amount,
  unit: 'hours',
});

describe('minutes_between never answers negative zero', () => {
  it('answers zero for a negative sub-minute difference between two times', () => {
    const answer = applyBuiltin('minutes_between', ['10:00:30', '10:00']);
    expect(Object.is(answer, -0)).toBe(false);
    expect(answer).toBe(0);
    expect(isWireValue(answer)).toBe(true);
  });

  it('answers zero for a negative sub-minute difference between two durations', () => {
    const answer = applyBuiltin('minutes_between', [seconds(30), seconds(0)]);
    expect(Object.is(answer, -0)).toBe(false);
    expect(answer).toBe(0);
    expect(isWireValue(answer)).toBe(true);
  });

  it('keeps a negative whole-minute difference negative', () => {
    // The normalisation must not turn a real backward difference into zero.
    expect(applyBuiltin('minutes_between', ['10:00', '09:59'])).toBe(-1);
    expect(applyBuiltin('minutes_between', ['01:00', '00:00'])).toBe(-60);
  });
});

describe('duration conversions are exact or refuse', () => {
  it('refuses an hours amount whose minute count leaves the safe integer range', () => {
    expect(() => applyBuiltin('duration_minutes', [hours(9_007_199_254_740_987)])).toThrow(
      AxiomError,
    );
  });

  it('refuses an hours amount whose second count leaves the safe integer range', () => {
    expect(() => applyBuiltin('duration_seconds', [hours(Number.MAX_SAFE_INTEGER)])).toThrow(
      AxiomError,
    );
  });

  it('refuses a minute count that leaves the safe integer range', () => {
    expect(() =>
      applyBuiltin('duration_seconds', [{ amount: 9_007_199_254_740_991, unit: 'minutes' }]),
    ).toThrow(AxiomError);
  });

  it.each([
    { amount: 1, loss: '0 minutes and 1 second' },
    { amount: 61, loss: '1 minute and 1 second' },
    { amount: 90, loss: '1 minute and 30 seconds' },
  ])('refuses $amount seconds by naming duration_minutes and the loss', ({ amount, loss }) => {
    expect(() => applyBuiltin('duration_minutes', [seconds(amount)])).toThrow(
      `duration_minutes cannot state ${String(amount)} seconds as a whole number of minutes; ${String(amount)} seconds is ${loss}`,
    );
  });

  it('answers the exact conversion below the boundary', () => {
    expect(applyBuiltin('duration_minutes', [hours(2)])).toBe(120);
    expect(applyBuiltin('duration_seconds', [hours(2)])).toBe(7200);
    expect(applyBuiltin('duration_seconds', [{ amount: 2, unit: 'minutes' }])).toBe(120);
  });
});

describe('add_minutes over a time wraps exactly', () => {
  it('wraps the largest safe shift by the day, not by a rounded product', () => {
    // (2^53 - 1) mod 1440 === 31, so the clock advances 31 minutes inside the day.
    expect(applyBuiltin('add_minutes', ['00:00', Number.MAX_SAFE_INTEGER])).toBe('00:31');
  });

  it('wraps a negative shift forward inside the day', () => {
    expect(applyBuiltin('add_minutes', ['00:30', -Number.MAX_SAFE_INTEGER])).toBe('23:59');
    expect(applyBuiltin('add_minutes', ['00:00', -1])).toBe('23:59');
  });

  it('leaves an ordinary shift and an ordinary wrap unchanged', () => {
    expect(applyBuiltin('add_minutes', ['23:30', 90])).toBe('01:00');
    expect(applyBuiltin('add_minutes', ['00:00', 1440])).toBe('00:00');
  });
});

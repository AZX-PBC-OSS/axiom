import { describe, expect, it } from 'vitest';
import { applyBuiltin, AxiomError, DEFERRED, UNKNOWN } from '@azx-pbc/axiom-runtime';

/**
 * The civil-date and instant edges the hand-rolled arithmetic must never drift on.
 *
 * This file adds only what the existing suites do not pin:
 *
 * - `plain-date.test.ts:197` — `add_months` clamps `2026-01-31` +1 to `2026-02-28` and
 *   `2024-01-31` +1 to `2024-02-29`; `:200` pins `2024-02-29` +12 to `2025-02-28`.
 * - `plain-date.test.ts:218` — `add_months` crosses the year backwards (`2026-01-15` -1).
 * - `plain-date.test.ts:221` — whole clamped months, both `EXPR-13.1.4` examples and a
 *   reversed pair.
 * - `plain-date.test.ts:96` — property agreement with `Temporal.PlainDate` for days and
 *   (where clamping does not bite) months.
 * - `builtins.test.ts:107` — the same date built-ins at the `applyBuiltin` seam.
 * - `builtins.test.ts:116` — an impossible date is refused at the seam, by message only.
 * - `instant.test.ts:65` — `minutes_between` truncation; `:96`, `:116` — canonical instant
 *   spellings and the four-digit range.
 * - `aggregate-surface-additions.test.ts:41` — `between` inclusive over decimals and
 *   `UNKNOWN` for an undecided operand; `:90` — an `add_minutes` day crossing.
 *
 * The gaps are the missing direction of each matrix: the leap-day `+1` shift, the
 * backwards month clamp, the forward year crossing, a reversed `months_between` sign,
 * leap- and DST-shaped `days_between` spans, `between` over the date domain, exact midnight
 * and leap-day `add_minutes` wraps, and the named code a boundary refusal carries.
 */

/** The refusal a call raised, failing when it returned instead. */
function refusal(read: () => unknown): AxiomError {
  try {
    read();
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('the call returned where it must refuse');
}

describe('add_months at the edges the existing tables miss', () => {
  it.each<readonly [string, number, string]>([
    // A leap day plus one month stays on the 29th: the target month is not shorter.
    ['2024-02-29', 1, '2024-03-29'],
    // The backwards clamp: March 31 has no February counterpart.
    ['2026-03-31', -1, '2026-02-28'],
    // Forward across a year boundary, not only the backwards case `plain-date.test.ts:218` pins.
    ['2026-12-15', 1, '2027-01-15'],
  ])('shifts %s by %i month(s) to %s', (date, months, expected) => {
    expect(applyBuiltin('add_months', [date, months])).toBe(expected);
  });
});

describe('months_between counts whole clamped months (EXPR-13.1.4)', () => {
  it('counts a clamped month as whole and one day short as zero', () => {
    // EXPR-13.1.4: "`2026-01-31` to `2026-02-28` is one month and `2026-01-31` to
    // `2026-02-27` is zero". `add_months(2026-01-31, 1)` lands on Feb 28.
    expect(applyBuiltin('months_between', ['2026-01-31', '2026-02-28'])).toBe(1);
    expect(applyBuiltin('months_between', ['2026-01-31', '2026-02-27'])).toBe(0);
  });

  it('counts a whole clamped year from a leap day', () => {
    // `add_months(2024-02-29, 12)` clamps to `2025-02-28`, so that day completes 12 months.
    expect(applyBuiltin('months_between', ['2024-02-29', '2025-02-28'])).toBe(12);
  });

  it('truncates toward zero and keeps the sign of a reversed pair', () => {
    expect(applyBuiltin('months_between', ['2026-01-31', '2026-04-30'])).toBe(3);
    expect(applyBuiltin('months_between', ['2026-04-30', '2026-01-31'])).toBe(-3);
    expect(applyBuiltin('months_between', ['2026-02-28', '2026-01-31'])).toBe(-1);
  });

  it('never answers negative zero for a sub-month reversed pair', () => {
    // Canonical JSON cannot spell `-0`; a sign applied to a zero count must stay `0`.
    const zero = applyBuiltin('months_between', ['2026-02-27', '2026-01-31']);
    expect(zero).toBe(0);
    expect(Object.is(zero, -0)).toBe(false);
  });
});

describe('days_between across calendar irregularities', () => {
  it('counts the leap day of 2024 exactly once', () => {
    expect(applyBuiltin('days_between', ['2024-02-28', '2024-03-01'])).toBe(2);
    expect(applyBuiltin('days_between', ['2024-02-28', '2025-02-28'])).toBe(366);
    expect(applyBuiltin('days_between', ['2025-02-28', '2024-02-28'])).toBe(-366);
  });

  it('is unaffected by the host time zone across real DST transitions', () => {
    // EXPR-13.1.1: civil arithmetic is independent of any time zone. In 2026 the US clocks
    // spring forward on March 8 and fall back on November 1; a zone-aware day count would
    // report 23 or 25 hours for the crossing day, never a whole civil day.
    expect(applyBuiltin('days_between', ['2026-03-07', '2026-03-09'])).toBe(2);
    expect(applyBuiltin('days_between', ['2026-10-31', '2026-11-02'])).toBe(2);
  });
});

describe('between over dates (EXPR-6.1.14)', () => {
  it('is inclusive at both ends and exclusive one day outside', () => {
    expect(applyBuiltin('between', ['2026-01-31', '2026-01-31', '2026-12-31'])).toBe(true);
    expect(applyBuiltin('between', ['2026-12-31', '2026-01-31', '2026-12-31'])).toBe(true);
    expect(applyBuiltin('between', ['2026-06-15', '2026-01-31', '2026-12-31'])).toBe(true);
    expect(applyBuiltin('between', ['2027-01-01', '2026-01-31', '2026-12-31'])).toBe(false);
  });

  it('answers the undetermined sentinel for an absent operand, never false', () => {
    expect(applyBuiltin('between', [UNKNOWN, '2026-01-31', '2026-12-31'])).toBe(UNKNOWN);
    expect(applyBuiltin('between', ['2026-06-15', DEFERRED, '2026-12-31'])).toBe(DEFERRED);
    // A `null` operand lifts to `UNKNOWN` under EXPR-5.1.12.
    expect(applyBuiltin('between', [null, '2026-01-31', '2026-12-31'])).toBe(UNKNOWN);
  });
});

describe('add_minutes wraps exactly at the boundaries of the instant domain', () => {
  it.each<readonly [string, number, string]>([
    // Midnight: 23:59 becomes 00:00 on the next civil day, with no 24:00 spelling.
    ['2026-06-15T23:59:00.000Z', 1, '2026-06-16T00:00:00.000Z'],
    // A leap day is a day like any other for an instant shift.
    ['2024-02-28T23:30:00.000Z', 60, '2024-02-29T00:30:00.000Z'],
    // Both a day and a year boundary at once.
    ['2026-12-31T23:30:00.000Z', 30, '2027-01-01T00:00:00.000Z'],
    // The same wrap backwards, so the shift is symmetric.
    ['2026-01-01T00:00:00.000Z', -1, '2025-12-31T23:59:00.000Z'],
  ])('shifts %s by %i minute(s) to %s', (instant, minutes, expected) => {
    expect(applyBuiltin('add_minutes', [instant, minutes])).toBe(expected);
  });

  it('requires a whole instant, so a bare date or clock time is refused', () => {
    // EXPR-13.1.8: `t` is an `instant` and a `date` is a type error. There is no bare
    // time domain either: an instant is the only value that carries a clock.
    for (const value of ['2026-01-31', '23:59:00.000Z']) {
      const error = refusal(() => applyBuiltin('add_minutes', [value, 1]));
      expect(error.code, value).toBe('ENGINE_ERROR');
      expect(error.message, value).toMatch(/instant/);
    }
  });

  it('refuses a fractional minute', () => {
    const error = refusal(() => applyBuiltin('add_minutes', ['2026-01-01T00:00:00.000Z', 1.5]));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.message).toMatch(/integer/);
  });
});

describe('a malformed or impossible date is refused by name, never coerced', () => {
  it.each<readonly [string, RegExp]>([
    // EXPR-13.1.7's own example: February 30 must not become March 2.
    ['2026-02-30', /civil date/],
    ['2026-02-29', /civil date/], // 2026 is not a leap year
    ['1900-02-29', /civil date/], // the century rule, not just the divisible-by-four rule
    ['2026-13-01', /civil date/], // the month bound
    ['not-a-date', /plain date/], // the shape, before any calendar check
  ])('refuses %s with ENGINE_ERROR', (date, message) => {
    // `n = 0` makes the parse the only thing that can fail, so the assertion is about the
    // boundary reading rather than about the shift.
    const error = refusal(() => applyBuiltin('add_months', [date, 0]));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.message).toMatch(message);
  });
});

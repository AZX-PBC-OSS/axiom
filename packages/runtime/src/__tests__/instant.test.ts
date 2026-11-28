import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addMinutesToInstant,
  AxiomError,
  instantToEpochMilliseconds,
  minutesBetweenInstants,
  parseInstant,
} from '@azx-pbc/axiom-runtime';

/**
 * Node 26 ships `Temporal`, but neither the ES2024 lib nor `@types/node` declares it yet,
 * so the oracle's surface is declared here rather than widening the project's types.
 */
interface TemporalDuration {
  readonly minutes: number;
}

interface TemporalInstant {
  readonly epochMilliseconds: number;
  until(other: TemporalInstant, options: { largestUnit: 'minutes' }): TemporalDuration;
  toString(options: { fractionalSecondDigits: 3 }): string;
}

interface TemporalApi {
  readonly Instant: {
    readonly from: (text: string) => TemporalInstant;
    readonly fromEpochMilliseconds: (milliseconds: number) => TemporalInstant;
  };
}

declare const Temporal: TemporalApi;

/** Years 0001 through 9999, the range the canonical `YYYY-...` spelling can carry. */
const FIRST = instantToEpochMilliseconds('0001-01-01T00:00:00.000Z');
const LAST = instantToEpochMilliseconds('9999-12-31T23:59:59.999Z');

describe('minutes_between against Node 26 Temporal.Instant', () => {
  it('agrees on 2,000 random instant pairs with zero divergences', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: FIRST, max: LAST }),
        fc.integer({ min: FIRST, max: LAST }),
        (fromMilliseconds, toMilliseconds) => {
          const from = Temporal.Instant.fromEpochMilliseconds(fromMilliseconds).toString({
            fractionalSecondDigits: 3,
          });
          const to = Temporal.Instant.fromEpochMilliseconds(toMilliseconds).toString({
            fractionalSecondDigits: 3,
          });
          // signed whole minutes, truncated toward zero — Temporal's
          // default `until` rounding is the same truncation.
          const expected = Temporal.Instant.fromEpochMilliseconds(fromMilliseconds).until(
            Temporal.Instant.fromEpochMilliseconds(toMilliseconds),
            {
              largestUnit: 'minutes',
            },
          ).minutes;
          expect(minutesBetweenInstants(from, to)).toBe(expected);
        },
      ),
      { numRuns: 2_000 },
    );
  });

  it('truncates a partial minute toward zero in both directions', () => {
    expect(minutesBetweenInstants('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:59.999Z')).toBe(0);
    expect(minutesBetweenInstants('2026-01-01T00:00:59.999Z', '2026-01-01T00:00:00.000Z')).toBe(0);
    expect(minutesBetweenInstants('2026-01-01T00:00:00.000Z', '2026-01-01T00:01:59.999Z')).toBe(1);
    expect(minutesBetweenInstants('2026-01-01T00:01:59.999Z', '2026-01-01T00:00:00.000Z')).toBe(-1);
  });
});

describe('instant boundaries', () => {
  /** The refusal one call raised, failing when it returned instead. */
  function refusal(read: () => unknown): AxiomError {
    try {
      read();
    } catch (error) {
      if (error instanceof AxiomError) return error;
      throw error;
    }
    throw new Error('the call returned where it must refuse');
  }

  // The property above anchors only a *difference*, so an absolute offset error common to
  // both operands would pass it. These are the absolute values, checked against Temporal.
  it.each([
    '0000-01-01T00:00:00.000Z',
    '1970-01-01T00:00:00.000Z',
    '2026-11-20T14:05:00.000Z',
    '9999-12-31T23:59:59.999Z',
  ])('converts %s to the epoch millisecond Temporal reports', (text: string) => {
    expect(instantToEpochMilliseconds(text)).toBe(Temporal.Instant.from(text).epochMilliseconds);
  });

  it('refuses a civil date the clock fields cannot rescue', () => {
    // `2026-02-30` matches the pattern; only the calendar check inside `parseInstant`
    // refuses it, so the shape alone cannot be the gate.
    const impossible = refusal(() => parseInstant('2026-02-30T00:00:00.000Z'));
    expect(impossible.code).toBe('ENGINE_ERROR');
    expect(impossible.message).toMatch(/civil date/);
  });

  it.each([
    '2026-12-31T24:00:00.000Z',
    '2026-12-31T23:60:00.000Z',
    '2026-12-31T23:59:60.000Z',
    '2026-12-31T23:59:59Z',
    '2026-12-31T23:59:59.999+00:00',
  ])('refuses the non-canonical instant %s', (text: string) => {
    const error = refusal(() => parseInstant(text));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.message).toMatch(/instant/);
  });

  it('spans the whole four-digit range, with no fractional or negative-zero minute', () => {
    const first = Temporal.Instant.from('0000-01-01T00:00:00.000Z');
    const last = Temporal.Instant.from('9999-12-31T23:59:59.999Z');
    const span = minutesBetweenInstants('0000-01-01T00:00:00.000Z', '9999-12-31T23:59:59.999Z');
    expect(Number.isSafeInteger(span)).toBe(true);
    expect(span).toBe(first.until(last, { largestUnit: 'minutes' }).minutes);
    // A sub-minute step backwards truncates to `-0`, which canonical JSON cannot spell; the
    // engine returns the positive zero that hashes.
    const backwards = minutesBetweenInstants(
      '9999-12-31T23:59:59.999Z',
      '9999-12-31T23:59:00.000Z',
    );
    expect(backwards).toBe(0);
    expect(Object.is(backwards, -0)).toBe(false);
  });
});

/**
 * `add_minutes` rebuilds the clock fields from the shifted millisecond count. A case that only
 * crosses a day boundary lands on `hour = minute = second = millisecond = 0`, so it cannot tell a
 * correct field split from a broken one; these cases keep every field non-zero so each division,
 * subtraction and unit constant is load-bearing.
 */
describe('add_minutes field arithmetic', () => {
  it('carries every clock field through a forward and a backward shift', () => {
    expect(addMinutesToInstant('2026-01-15T13:24:35.678Z', 10)).toBe('2026-01-15T13:34:35.678Z');
    expect(addMinutesToInstant('2026-01-15T13:24:35.678Z', -10)).toBe('2026-01-15T13:14:35.678Z');
    expect(addMinutesToInstant('2026-01-15T13:24:35.678Z', 60)).toBe('2026-01-15T14:24:35.678Z');
  });

  it('crosses a day boundary without disturbing the time of day', () => {
    expect(addMinutesToInstant('2026-01-31T23:30:15.250Z', 45)).toBe('2026-02-01T00:15:15.250Z');
    expect(addMinutesToInstant('2026-03-01T00:15:15.250Z', -45)).toBe('2026-02-28T23:30:15.250Z');
  });

  it('keeps the first and last representable instants exactly at a zero shift', () => {
    expect(addMinutesToInstant('0000-01-01T00:00:00.000Z', 0)).toBe('0000-01-01T00:00:00.000Z');
    expect(addMinutesToInstant('9999-12-31T23:59:59.999Z', 0)).toBe('9999-12-31T23:59:59.999Z');
  });

  it('refuses one minute past either end', () => {
    expect(() => addMinutesToInstant('0000-01-01T00:00:00.000Z', -1)).toThrow(/four-digit/);
    expect(() => addMinutesToInstant('9999-12-31T23:59:59.999Z', 1)).toThrow(/four-digit/);
  });
});

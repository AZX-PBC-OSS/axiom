import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  AxiomError,
  civilFromDays,
  daysBetween,
  daysFromCivil,
  daysInMonth,
  formatPlainDate,
  isLeapYear,
  monthsBetween,
  parsePlainDate,
} from '@azx-pbc/axiom-runtime';
import type { PlainDate } from '@azx-pbc/axiom-runtime';

/**
 * Node 26 ships `Temporal`, but neither the ES2024 lib nor `@types/node` declares it
 * yet, so the oracle's surface is declared here rather than widening the project's
 * types.
 */
interface TemporalPlainDate {
  add(duration: { years?: number; months?: number; days?: number }): TemporalPlainDate;
  until(other: TemporalPlainDate, options?: { largestUnit?: 'days' | 'months' }): Duration;
  toString(): string;
}

interface Duration {
  readonly days: number;
  readonly months: number;
}

interface TemporalApi {
  readonly PlainDate: { from(text: string): TemporalPlainDate };
}

declare const Temporal: TemporalApi | undefined;

/** Node 26 ships `Temporal` unflagged; Node 24 does not. */
const TEMPORAL: TemporalApi | undefined = typeof Temporal === 'undefined' ? undefined : Temporal;
const NODE_MAJOR = Number(process.versions.node.split('.')[0]);

const repoRoot = path.resolve(import.meta.dirname, '../../../..');

const EPOCH = TEMPORAL?.PlainDate.from('1970-01-01');

/** Formats a UTC day offset from 1970-01-01 via JS Date when Temporal is absent (Node 24 floor). */
function isoDateFromOffset(offset: number): string {
  return new Date(offset * 86_400_000).toISOString().slice(0, 10);
}

/** 1900-01-01 through 2200-12-31 as day offsets from the epoch. */
const FIRST_DAY = daysFromCivil(1900, 1, 1);
const LAST_DAY = daysFromCivil(2200, 12, 31);

describe('Hinnant PlainDate against Node 26 Temporal.PlainDate', () => {
  it('verifies the Temporal oracle is present on Node 26+', () => {
    if (NODE_MAJOR >= 26) {
      expect(TEMPORAL).toBeDefined();
    } else {
      expect(NODE_MAJOR).toBeGreaterThanOrEqual(24);
    }
  });

  it('agrees on 10,000 dates between 1900 and 2200', () => {
    fc.assert(
      fc.property(fc.integer({ min: FIRST_DAY, max: LAST_DAY }), (offset) => {
        const date = civilFromDays(offset);
        const expected =
          EPOCH !== undefined ? EPOCH.add({ days: offset }).toString() : isoDateFromOffset(offset);
        expect(formatPlainDate(date)).toBe(expected);
        expect(daysFromCivil(date.year, date.month, date.day)).toBe(offset);
        expect(parsePlainDate(formatPlainDate(date))).toEqual(date);
      }),
      { numRuns: 10_000 },
    );
  });

  it('agrees on day shifts across every month and leap boundary', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: FIRST_DAY, max: LAST_DAY }),
        fc.integer({ min: -800, max: 800 }),
        (offset, amount) => {
          const date = civilFromDays(offset);
          const expected =
            EPOCH !== undefined
              ? EPOCH.add({ days: offset }).add({ days: amount }).toString()
              : isoDateFromOffset(offset + amount);
          expect(formatPlainDate(addDays(date, amount))).toBe(expected);
        },
      ),
      { numRuns: 10_000 },
    );
  });

  it('clamps month shifts to the end of the target month, as Temporal constrain does', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: FIRST_DAY, max: LAST_DAY }),
        fc.integer({ min: -120, max: 120 }),
        (offset, amount) => {
          const date = civilFromDays(offset);
          const shifted = addMonths(date, amount);
          if (EPOCH !== undefined) {
            expect(formatPlainDate(shifted)).toBe(
              EPOCH.add({ days: offset }).add({ months: amount }).toString(),
            );
          } else {
            const totalMonths = date.year * 12 + (date.month - 1) + amount;
            const targetYear = Math.floor(totalMonths / 12);
            const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
            const targetDay = Math.min(date.day, daysInMonth(targetYear, targetMonth));
            expect(shifted).toEqual({ year: targetYear, month: targetMonth, day: targetDay });
          }
        },
      ),
      { numRuns: 10_000 },
    );
  });

  it('agrees on signed whole days and months between two dates', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: FIRST_DAY, max: LAST_DAY }),
        fc.integer({ min: FIRST_DAY, max: LAST_DAY }),
        (left, right) => {
          const first = civilFromDays(left);
          const second = civilFromDays(right);
          const temporalFirst = EPOCH?.add({ days: left });
          const temporalSecond = EPOCH?.add({ days: right });
          expect(daysBetween(first, second)).toBe(
            temporalFirst !== undefined && temporalSecond !== undefined
              ? temporalFirst.until(temporalSecond).days
              : right - left,
          );

          // `EXPR-13.1.4` counts a month as whole once `addMonths` — which clamps to the
          // target month's last day — lands on or before the end. That is the language's
          // rule, and it differs from `Temporal.until` in exactly one case: the start day
          // exceeds the end month's length and the end is that month's last day.
          const months = monthsBetween(first, second);
          const forward = daysBetween(first, second) > 0;
          const start = forward ? first : second;
          const end = forward ? second : first;
          const magnitude = Math.abs(months);
          // `0` is the one canonical spelling: `-0` is unrepresentable on the wire.
          expect(monthsBetween(second, first)).toBe(months === 0 ? 0 : -months);
          expect(daysBetween(addMonths(start, magnitude + 1), end)).toBeLessThan(0);
          if (magnitude !== 0) {
            expect(daysBetween(addMonths(start, magnitude), end)).toBeGreaterThanOrEqual(0);
          }

          const endDay = daysInMonth(end.year, end.month);
          if (start.day <= endDay && temporalFirst !== undefined && temporalSecond !== undefined) {
            // No clamping: `until`'s day-of-month comparison and the rule agree here.
            const temporalStart = forward ? temporalFirst : temporalSecond;
            const temporalEnd = forward ? temporalSecond : temporalFirst;
            expect(magnitude).toBe(
              temporalStart.until(temporalEnd, { largestUnit: 'months' }).months,
            );
          }
        },
      ),
      { numRuns: 10_000 },
    );
  });
});

/**
 * Every plain date the golden corpus states, checked against the same oracle the property
 * suites use. A date the corpus froze was chosen by hand, so it is exactly the kind of value a
 * generator-driven suite is unlikely to draw: the corpus and the property suites have to agree
 * about the calendar, not merely each agree with itself.
 */
function corpusDates(directory: string): readonly string[] {
  const dates: string[] = [];
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        visit(absolute);
        continue;
      }
      if (entry.name !== 'vector.json' && !entry.name.endsWith('.vector.json')) continue;
      for (const match of readFileSync(absolute, 'utf8').matchAll(/"(\d{4}-\d{2}-\d{2})"/g)) {
        dates.push(match[1] ?? '');
      }
    }
  };
  visit(directory);
  return [...new Set(dates)].sort();
}

describe('the dates the golden corpus froze', () => {
  const dates = corpusDates(path.join(repoRoot, 'spec/corpus'));

  it('are a non-trivial set the corpus really exercises', () => {
    expect(dates.length).toBeGreaterThanOrEqual(8);
  });

  /**
   * The oracle's reading of one candidate, or `undefined` when it refuses it.
   *
   * `corpusDates` scrapes every `YYYY-MM-DD` spelling a vector states, and a vector that witnesses
   * a *miss* deliberately states a day that does not exist (`parse_date("2026-02-30")`). So the
   * agreement being checked is over both verdicts: a day both calendars accept must read the same,
   * and a day Temporal refuses must be refused here too. Asserting that every scraped spelling is
   * a real date would have made the corpus unable to state a miss at all.
   */
  // The shape the two assertions below read, stated structurally: `Temporal` is a runtime global
  // here (Node 26) and the TypeScript lib does not declare its namespace.
  const temporalReading = (
    text: string,
  ): { toString(): string; add(days: { days: number }): { toString(): string } } | undefined => {
    if (TEMPORAL !== undefined) {
      try {
        return TEMPORAL.PlainDate.from(text);
      } catch {
        return undefined;
      }
    }
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
    if (parts === null) return undefined;
    const year = Number(parts[1]);
    const month = Number(parts[2]);
    const day = Number(parts[3]);
    const utc = new Date(Date.UTC(year, month - 1, day));
    utc.setUTCFullYear(year);
    if (
      utc.getUTCFullYear() !== year ||
      utc.getUTCMonth() !== month - 1 ||
      utc.getUTCDate() !== day
    ) {
      return undefined;
    }
    return {
      toString: () => utc.toISOString().slice(0, 10),
      add: ({ days }) => {
        const shifted = new Date(utc.getTime() + days * 86_400_000);
        return { toString: () => shifted.toISOString().slice(0, 10) };
      },
    };
  };

  it.each(dates)('%s is read the way Temporal reads it', (text) => {
    const temporal = temporalReading(text);
    if (temporal === undefined) {
      expect(() => parsePlainDate(text)).toThrow(AxiomError);
      return;
    }
    expect(temporal.toString()).toBe(text);
    const date = parsePlainDate(text);
    expect(formatPlainDate(date)).toBe(text);
    expect(new Date(Date.UTC(date.year, date.month - 1, date.day)).toISOString().slice(0, 10)).toBe(
      text,
    );
  });

  it.each(dates)('%s shifts by one day the way Temporal.PlainDate does', (text) => {
    const temporal = temporalReading(text);
    if (temporal === undefined) {
      // The first case states the refusal; there is no day to shift.
      return;
    }
    const date = parsePlainDate(text);
    if (date.year === 9999) {
      // The four-digit spelling has no successor, so the engine refuses rather than printing a
      // five-digit year no date literal can hold.
      expect(() => addDays(date, 1)).toThrow(AxiomError);
      return;
    }
    expect(formatPlainDate(addDays(date, 1))).toBe(temporal.add({ days: 1 }).toString());
    expect(formatPlainDate(addDays(date, -1))).toBe(temporal.add({ days: -1 }).toString());
  });
});

describe('PlainDate edge cases', () => {
  it('clamps 2026-01-31 plus one month to 2026-02-28', () => {
    expect(formatPlainDate(addMonths(parsePlainDate('2026-01-31'), 1))).toBe('2026-02-28');
    expect(formatPlainDate(addMonths(parsePlainDate('2024-01-31'), 1))).toBe('2024-02-29');
    expect(formatPlainDate(addMonths(parsePlainDate('2024-02-29'), 12))).toBe('2025-02-28');
  });

  it('converts the last day of a 400-year era, where the era remainder is its maximum', () => {
    // A days-to-civil off-by-one at `dayOfEra === 146096` turned 2000-02-29 into
    // 2000-03-01 once per era; random draws did not find it often enough to rely on.
    for (const text of ['2000-02-29', '2000-03-01', '1599-12-31', '2400-02-29']) {
      const date = parsePlainDate(text);
      expect(formatPlainDate(civilFromDays(daysFromCivil(date.year, date.month, date.day)))).toBe(
        text,
      );
    }
    expect(civilFromDays(11016)).toEqual({ year: 2000, month: 2, day: 29 });
  });

  it('crosses year boundaries in both directions', () => {
    expect(formatPlainDate(addDays(parsePlainDate('2026-12-31'), 1))).toBe('2027-01-01');
    expect(formatPlainDate(addDays(parsePlainDate('2026-01-01'), -1))).toBe('2025-12-31');
    expect(formatPlainDate(addMonths(parsePlainDate('2026-01-15'), -1))).toBe('2025-12-15');
  });

  it('counts whole clamped months and truncates toward zero', () => {
    // `EXPR-13.1.4`'s own pair: `add_months` clamps Jan 31 + 1 month to Feb 28, so Feb 28
    // completes a month and Feb 27 does not.
    expect(monthsBetween(parsePlainDate('2026-01-31'), parsePlainDate('2026-02-28'))).toBe(1);
    expect(monthsBetween(parsePlainDate('2026-01-31'), parsePlainDate('2026-02-27'))).toBe(0);
    expect(monthsBetween(parsePlainDate('2026-01-31'), parsePlainDate('2026-04-30'))).toBe(3);
    expect(monthsBetween(parsePlainDate('2026-03-31'), parsePlainDate('2026-01-30'))).toBe(-2);
  });

  it('emits only dates its own parser accepts', () => {
    expect(() => formatPlainDate({ year: 2026, month: 13, day: 40 })).toThrow(/civil date/);
    expect(() => formatPlainDate({ year: 2026, month: 2, day: 30 })).toThrow(/civil date/);
    expect(() => formatPlainDate({ year: 2026, month: 1, day: 1.5 })).toThrow(/civil date/);
    // Each day clause alone, so a guard that drops `day < 1` or the month length cannot hide
    // behind the other, and a day zero never renders as `YYYY-MM-00`.
    expect(() => formatPlainDate({ year: 2026, month: 1, day: 0 })).toThrow(/civil date/);
    expect(() => formatPlainDate({ year: 2026, month: 2, day: 29 })).toThrow(/civil date/);
    // The accepted side asserts the rendered text, not merely that nothing threw: a renderer
    // that returned `undefined` would pass a `not.toThrow` and fail this.
    expect(formatPlainDate({ year: 2024, month: 2, day: 29 })).toBe('2024-02-29');
  });

  it('refuses a fractional day or month shift instead of truncating it', () => {
    expect(() => addDays(parsePlainDate('2026-01-01'), 1.5)).toThrow(/whole number of days/);
    expect(() => addMonths(parsePlainDate('2026-01-01'), 1.5)).toThrow(/whole number of months/);
  });

  it('answers zero months between two days of one month, in either order', () => {
    // `to.day < from.day` with a zero month difference must not borrow a month: the count is
    // still zero, not minus one.
    expect(monthsBetween(parsePlainDate('2026-01-20'), parsePlainDate('2026-01-10'))).toBe(0);
    expect(monthsBetween(parsePlainDate('2026-01-10'), parsePlainDate('2026-01-20'))).toBe(0);
  });

  it('round-trips every date it renders', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 9999 }),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 31 }),
        (year, month, day) => {
          if (day > daysInMonth(year, month)) return;
          const date = { year, month, day };
          expect(parsePlainDate(formatPlainDate(date))).toEqual(date);
        },
      ),
    );
  });

  it('refuses an impossible civil date instead of normalising it', () => {
    expect(() => parsePlainDate('2026-02-30')).toThrow(/civil date/);
    expect(() => parsePlainDate('2026-13-01')).toThrow(/civil date/);
    expect(() => parsePlainDate('2026-1-01')).toThrow(/plain date/);
    expect(() => parsePlainDate('2026-02-28T00:00:00.000Z')).toThrow(/plain date/);
  });
});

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

describe('PlainDate year boundaries', () => {
  // The renderer and the parser accept exactly the four-digit set. A year the spelling
  // cannot carry is refused with ENGINE_ERROR, never clamped into the neighbouring year.
  it.each<{ readonly label: string; readonly date: PlainDate }>([
    { label: 'a year above the four-digit ceiling', date: { year: 10_000, month: 1, day: 1 } },
    { label: 'a negative year', date: { year: -1, month: 1, day: 1 } },
    { label: 'a non-integer year', date: { year: 2026.5, month: 1, day: 1 } },
  ])('refuses to format $label', ({ date }) => {
    const error = refusal(() => formatPlainDate(date));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.message).toMatch(/outside 0\.\.9999/);
  });

  it.each<readonly [string, () => unknown]>([
    ['a day past the ceiling', () => addDays(parsePlainDate('9999-12-31'), 1)],
    ['a day before the floor', () => addDays(parsePlainDate('0000-01-01'), -1)],
    ['a month past the ceiling', () => addMonths(parsePlainDate('9999-12-01'), 1)],
    ['a month before the floor', () => addMonths(parsePlainDate('0000-01-01'), -1)],
  ])('refuses %s', (_label, shift) => {
    // The arithmetic that leaves the four-digit range is refused with the bound in the
    // message: a shift is not a way to reach a year the renderer cannot spell.
    const error = refusal(shift);
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.message).toMatch(/outside 0\.\.9999/);
  });

  it('accepts year 0000, the lowest year the four-digit spelling can carry', () => {
    // `MIN_YEAR` is 0, not 1: `0000-01-01` is a legal `YYYY-MM-DD` spelling, so the
    // renderer must emit it rather than claim a 0001 floor the parser never had.
    const epoch = { year: 0, month: 1, day: 1 };
    expect(formatPlainDate(epoch)).toBe('0000-01-01');
    expect(parsePlainDate('0000-01-01')).toEqual(epoch);
    expect(formatPlainDate(addDays(epoch, 1))).toBe('0000-01-02');
  });
});

describe('Gregorian leap years', () => {
  it.each([
    [1900, false],
    [2000, true],
    [2100, false],
    [2400, true],
    [2023, false],
    [2024, true],
  ])('answers isLeapYear(%i) as %j', (year: number, expected: boolean) => {
    expect(isLeapYear(year)).toBe(expected);
  });

  it.each([
    [1900, '1900-02-29'],
    [2100, '2100-02-29'],
  ])('refuses the century non-leap date %i-02-29', (year: number, text: string) => {
    const error = refusal(() => parsePlainDate(text));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.message).toMatch(/civil date/);
    expect(daysInMonth(year, 2)).toBe(28);
  });

  it.each([
    [2000, '2000-02-29'],
    [2400, '2400-02-29'],
  ])('accepts the 400-year leap date %i-02-29', (year: number, text: string) => {
    expect(formatPlainDate(parsePlainDate(text))).toBe(text);
    expect(daysInMonth(year, 2)).toBe(29);
  });
});

import { AxiomError } from '../model/errors.js';
import { PLAIN_DATE_PATTERN } from '../model/types.js';

/**
 * A civil date with no time and no zone, `spec/semantics/model-v1.md`.
 * Arithmetic here is proleptic Gregorian and depends on no time zone and no locale
 * database, so no host `Intl` data can change it.
 */
export interface PlainDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

const DAYS_PER_ERA = 146097;
const DAYS_PER_CYCLE = 1460;
const DAYS_PER_CENTURY = 36524;
const LAST_DAY_OF_ERA = 146096;

/** True for a Gregorian leap year. */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** The number of days in a civil month. */
export function daysInMonth(year: number, month: number): number {
  if (month === 2 && isLeapYear(year)) return 29;
  return DAYS_IN_MONTH[month - 1] ?? 0;
}

/**
 * Days since 1970-01-01 for a civil date — Howard Hinnant's `days_from_civil`.
 * The inverse of `civilFromDays`, and the primitive every other operation uses.
 */
export function daysFromCivil(year: number, month: number, day: number): number {
  const shiftedYear = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(shiftedYear / 400);
  const yearOfEra = shiftedYear - era * 400;
  const dayOfYear = Math.trunc((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.trunc(yearOfEra / 4) - Math.trunc(yearOfEra / 100) + dayOfYear;
  return era * DAYS_PER_ERA + dayOfEra - 719468;
}

/** The civil date `days` days after 1970-01-01 — Howard Hinnant's `civil_from_days`. */
export function civilFromDays(days: number): PlainDate {
  const shifted = days + 719468;
  const era = Math.floor(shifted / DAYS_PER_ERA);
  const dayOfEra = shifted - era * DAYS_PER_ERA;
  const yearOfEra = Math.trunc(
    (dayOfEra -
      Math.trunc(dayOfEra / DAYS_PER_CYCLE) +
      Math.trunc(dayOfEra / DAYS_PER_CENTURY) -
      Math.trunc(dayOfEra / LAST_DAY_OF_ERA)) /
      365,
  );
  const year = yearOfEra + era * 400;
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.trunc(yearOfEra / 4) - Math.trunc(yearOfEra / 100));
  const monthPrime = Math.trunc((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.trunc((153 * monthPrime + 2) / 5) + 1;
  const month = monthPrime + (monthPrime < 10 ? 3 : -9);
  return { year: year + (month <= 2 ? 1 : 0), month, day };
}

/**
 * Parses `YYYY-MM-DD`. An impossible date such as `2026-02-30` is refused rather than
 * normalised into a neighbouring day.
 *
 * The refusal repeats the text because its caller is an author — a document's `recordDate`, a
 * literal in an expression, a table's window bound — reading a diagnostic about a value they
 * wrote. A value a person *submitted* is a different caller: `parseWirePlainDate` is that door.
 */
export function parsePlainDate(text: string, path = ''): PlainDate {
  const match = PLAIN_DATE_PATTERN.exec(text);
  if (match === null) {
    throw new AxiomError('ENGINE_ERROR', `not a plain date: ${text}`, path, 'not a plain date');
  }
  const date = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  assertCivilDate(date, path);
  return date;
}

/**
 * The wire reader's civil-date parser: the same grammar and the same calendar rules as
 * `parsePlainDate`, with a refusal that never repeats the submitted text.
 *
 * Every date a record supplies — a `date` field, a `timeslot.localDate` — is read through here,
 * so the refusal a host relays as a 400 (or logs) names the seat and the cause and never the
 * value. A `date` declaration can carry a personal fact (a date of birth, a review date), and a
 * `write_only` one is a value the artifact has decided this caller may not read. The reason the
 * text is omitted is the reason `asWireDecimalString` states for decimals: the path already says
 * where the value came from, so quoting it adds nothing an operator can act on and everything a
 * hidden field must not disclose.
 *
 * An impossible date is refused by naming the component that is wrong rather than the date,
 * because for a well-formed spelling the rendered date *is* the submitted value.
 */
export function parseWirePlainDate(text: string, path: string): PlainDate {
  const match = PLAIN_DATE_PATTERN.exec(text);
  if (match === null) {
    throw new AxiomError('ENGINE_ERROR', 'not a plain date', path);
  }
  const date = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const problem = civilDateProblem(date);
  if (problem !== undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `not a civil date: the ${problem} is outside the calendar`,
      path,
    );
  }
  return date;
}

/**
 * The civil date `YYYY-MM-DD` names, or `undefined` when the text is not one.
 *
 * The grammar and the calendar check are the same ones `parsePlainDate` applies, but the answer
 * is a returned value rather than a throw: a renderer that offers a text entry must refuse an
 * impossible day without treating the reader's spelling as a programmer error. A caller that
 * needs the diagnostic keeps `parsePlainDate`; a caller that only needs the decision reads this.
 */
export function tryParsePlainDate(text: string): PlainDate | undefined {
  const match = PLAIN_DATE_PATTERN.exec(text);
  if (match === null) return undefined;
  const date = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  return civilDateProblem(date) === undefined ? date : undefined;
}

/**
 * A civil date the wire can spell: four-digit years only and a day that
 * exists in its month. The whole date is checked, not only its year, so the renderer and
 * the parser accept exactly the same set: the engine never reports a date it cannot read
 * back, and a host cannot persist `2026-13-40` because a computation produced one.
 */
const MIN_YEAR = 0;
const MAX_YEAR = 9999;

/** Which component of a civil date no calendar can carry, or `undefined` when all are legal. */
function civilDateProblem(date: PlainDate): 'year' | 'month' | 'day' | undefined {
  const { year, month, day } = date;
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) return 'year';
  if (!Number.isInteger(month) || month < 1 || month > 12) return 'month';
  if (!Number.isInteger(day) || day < 1 || day > daysInMonth(year, month)) return 'day';
  return undefined;
}

/** Refuses a date no `YYYY-MM-DD` spelling can carry, as `parsePlainDate` refuses it. */
export function assertCivilDate(date: PlainDate, path = ''): void {
  const { year, month, day } = date;
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `civil date year ${String(year)} is outside ${String(MIN_YEAR)}..${String(MAX_YEAR)}`,
      path,
    );
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new AxiomError('ENGINE_ERROR', `not a civil date: month ${String(month)}`, path);
  }
  if (!Number.isInteger(day) || day < 1 || day > daysInMonth(year, month)) {
    throw new AxiomError('ENGINE_ERROR', `not a civil date: ${formatUnchecked(date)}`, path);
  }
}

/** `YYYY-MM-DD` for a date the caller has already validated. */
function formatUnchecked(date: PlainDate): string {
  const year = String(date.year).padStart(4, '0');
  const month = String(date.month).padStart(2, '0');
  const day = String(date.day).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Renders a civil date as `YYYY-MM-DD`; every date it emits `parsePlainDate` accepts. */
export function formatPlainDate(date: PlainDate, path = ''): string {
  assertCivilDate(date, path);
  return formatUnchecked(date);
}

/** Shifts a civil date by whole days. */
export function addDays(date: PlainDate, days: number, path = ''): PlainDate {
  if (!Number.isInteger(days)) {
    throw new AxiomError('ENGINE_ERROR', 'add_days requires a whole number of days', path);
  }
  const shifted = civilFromDays(daysFromCivil(date.year, date.month, date.day) + days);
  assertCivilDate(shifted, path);
  return shifted;
}

/**
 * Shifts a civil date by whole months, clamping to the last day of the target month
 * `2026-01-31` plus one month is `2026-02-28`.
 */
export function addMonths(date: PlainDate, months: number, path = ''): PlainDate {
  if (!Number.isInteger(months)) {
    throw new AxiomError('ENGINE_ERROR', 'add_months requires a whole number of months', path);
  }
  const monthIndex = date.year * 12 + (date.month - 1) + months;
  const year = Math.floor(monthIndex / 12);
  const month = monthIndex - year * 12 + 1;
  const shifted = { year, month, day: Math.min(date.day, daysInMonth(year, month)) };
  assertCivilDate(shifted, path);
  return shifted;
}

/** Signed whole days from `a` to `b`. */
export function daysBetween(a: PlainDate, b: PlainDate): number {
  return daysFromCivil(b.year, b.month, b.day) - daysFromCivil(a.year, a.month, a.day);
}

/**
 * Signed whole months from `a` to `b`, truncated toward zero (`EXPR-13.1.4`). A month is
 * completed when shifting `a` by it, with the clamping `addMonths` applies, lands on or
 * before `b`: `2026-01-31` to `2026-02-28` is one month because `addMonths` clamps
 * Jan 31 + 1 month to Feb 28, while `2026-01-31` to `2026-02-27` is zero.
 *
 * This is the language's rule, not `Temporal.PlainDate.until`'s: `until` compares the day of
 * the month and reports Feb 28 as an unfinished month, so the two disagree exactly when the
 * start day exceeds the target month's length and the end day is that last day.
 */
export function monthsBetween(a: PlainDate, b: PlainDate): number {
  const forward = daysBetween(a, b) > 0;
  const from = forward ? a : b;
  const to = forward ? b : a;
  let months = (to.year - from.year) * 12 + (to.month - from.month);
  if (months !== 0) {
    // The day `addMonths(from, months)` lands on: the start day, clamped by the target
    // month. Comparing against that value is what counts a clamped month as whole.
    const landingDay = Math.min(from.day, daysInMonth(to.year, to.month));
    if (to.day < landingDay) months -= 1;
  }
  // A zero count is `0` for a reversed pair too: canonical JSON has no `-0`.
  if (months === 0) return 0;
  return forward ? months : -months;
}

/**
 * `add_years(d, n)`: `d` shifted by `n` whole years, clamping 29 February to 28 February in a
 * non-leap target year (`EXPR-13.1.9`).
 *
 * The clamp is the rule `add_months` already states, applied to one year rather than to twelve
 * months: `2024-02-29` plus one year is `2025-02-28`, and plus four is `2028-02-29`. It is
 * written year-first rather than as `add_months(d, n * 12)` so a large `n` cannot overflow the
 * month count before the year range refuses it.
 */
export function addYears(date: PlainDate, years: number, path = ''): PlainDate {
  if (!Number.isInteger(years)) {
    throw new AxiomError('ENGINE_ERROR', 'add_years requires a whole number of years', path);
  }
  const target = date.year + years;
  // A shift a four-digit year cannot state is refused before the calendar is consulted, so a
  // value far outside the range reports the year rather than a month.
  assertCivilDate({ year: target, month: date.month, day: 1 }, path);
  const shifted = {
    year: target,
    month: date.month,
    day: Math.min(date.day, daysInMonth(target, date.month)),
  };
  assertCivilDate(shifted, path);
  return shifted;
}

import { AxiomError } from '../model/errors.js';
import { INSTANT_PATTERN } from '../model/types.js';
import { civilFromDays, daysFromCivil, parsePlainDate, tryParsePlainDate } from './plain-date.js';

/**
 * A UTC instant with exactly three fractional digits and
 * One instant has one spelling, so it has one hash.
 *
 * The pattern bounds field widths; the calendar and the clock are checked here as well,
 * because `2026-02-30T00:00:00.000Z` matches the shape and is not an instant.
 */
export function parseInstant(text: string, path = ''): string {
  const match = INSTANT_PATTERN.exec(text);
  if (match === null) {
    throw new AxiomError('ENGINE_ERROR', 'instant must be YYYY-MM-DDTHH:mm:ss.sssZ', path);
  }
  const [, year, month, day] = match;
  parsePlainDate(`${year ?? ''}-${month ?? ''}-${day ?? ''}`, path);
  return text;
}

/**
 * Whether `text` is one canonical instant: the fixed-millisecond UTC spelling, on a real day.
 *
 * `parseInstant` states the same rule by refusing, which is what a boundary wants because the
 * refusal carries the reason. A guard that decides whether a value it was handed is an instant has
 * to answer for values that are not, and catching an `AxiomError` per negative answer makes the
 * no case the expensive one. The grammar and the calendar check are therefore asked again here as
 * a question, so `2026-02-30T00:00:00.000Z` matches the shape and is still not an instant.
 */
export function isCanonicalInstant(text: string): boolean {
  return INSTANT_PATTERN.test(text) && tryParsePlainDate(text.slice(0, 10)) !== undefined;
}

const MILLISECONDS_PER_MINUTE = 60_000;
const MILLISECONDS_PER_SECOND = 1_000;
const MILLISECONDS_PER_HOUR = 3_600_000;
const MILLISECONDS_PER_DAY = 86_400_000;

/**
 * Whole milliseconds from 1970-01-01T00:00:00.000Z to `text`, computed from the civil
 * date and the clock fields. `Date` is banned in this runtime (a clock is not part of the
 * data model; an instant is passed in), and the value is only ever a signed integer, so the
 * arithmetic is exact over the whole four-digit year range.
 */
export function instantToEpochMilliseconds(text: string, path = ''): number {
  // `parseInstant` proves the shape, so every slice below is a fixed field of the one
  // canonical spelling: YYYY-MM-DDTHH:mm:ss.sssZ.
  const validated = parseInstant(text, path);
  const year = Number(validated.slice(0, 4));
  const month = Number(validated.slice(5, 7));
  const day = Number(validated.slice(8, 10));
  const hour = Number(validated.slice(11, 13));
  const minute = Number(validated.slice(14, 16));
  const second = Number(validated.slice(17, 19));
  const millisecond = Number(validated.slice(20, 23));
  const days = daysFromCivil(year, month, day);
  return (
    days * MILLISECONDS_PER_DAY +
    hour * MILLISECONDS_PER_HOUR +
    minute * MILLISECONDS_PER_MINUTE +
    second * MILLISECONDS_PER_SECOND +
    millisecond
  );
}

/**
 * `add_minutes(t, n)`: `t` shifted by `n` whole minutes, exact, on the same four-digit
 * year range every instant lives in.
 *
 * The shift is BigInt milliseconds, so a large `n` cannot round through a float; a result
 * outside `0000-01-01T00:00:00.000Z` .. `9999-12-31T23:59:59.999Z` is `ENGINE_ERROR`, the
 * same ceiling `add_days` enforces for dates.
 */
export function addMinutesToInstant(text: string, minutes: number, path = ''): string {
  const base = BigInt(instantToEpochMilliseconds(text, path));
  const shifted = base + BigInt(minutes) * BigInt(MILLISECONDS_PER_MINUTE);
  const first = BigInt(instantToEpochMilliseconds('0000-01-01T00:00:00.000Z'));
  const last = BigInt(instantToEpochMilliseconds('9999-12-31T23:59:59.999Z'));
  if (shifted < first || shifted > last) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'instant result is outside the four-digit year range',
      path,
    );
  }
  const milliseconds = Number(shifted);
  const days = Math.floor(milliseconds / MILLISECONDS_PER_DAY);
  let rest = milliseconds - days * MILLISECONDS_PER_DAY;
  const date = civilFromDays(days);
  const hour = Math.floor(rest / MILLISECONDS_PER_HOUR);
  rest -= hour * MILLISECONDS_PER_HOUR;
  const minute = Math.floor(rest / MILLISECONDS_PER_MINUTE);
  rest -= minute * MILLISECONDS_PER_MINUTE;
  const second = Math.floor(rest / MILLISECONDS_PER_SECOND);
  const millisecond = rest - second * MILLISECONDS_PER_SECOND;
  const pad = (value: number, width: number): string => String(value).padStart(width, '0');
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}T${pad(hour, 2)}:${pad(minute, 2)}:${pad(second, 2)}.${pad(millisecond, 3)}Z`;
}

/**
 * `minutes_between(t1, t2)`: the signed whole minutes from the first
 * instant to the second, truncated toward zero. Both operands are instants, so a `date`
 * cannot reach this function: the compiler refuses that before evaluation.
 */
export function minutesBetweenInstants(from: string, to: string, path = ''): number {
  const difference = instantToEpochMilliseconds(to, path) - instantToEpochMilliseconds(from, path);
  const minutes = Math.trunc(difference / MILLISECONDS_PER_MINUTE);
  // A negative sub-minute difference truncates to -0, which canonical JSON cannot spell.
  return minutes === 0 ? 0 : minutes;
}

/**
 * `civil_date(t)`: the UTC civil date `t` falls on (`EXPR-13.1.10`).
 *
 * An instant carries no zone, so its civil date is the date part of its one canonical
 * spelling. This is the one explicit projection from an `instant` to a `date`; every other
 * conversion is a host responsibility (`EXPR-13.1.6`).
 */
export function civilDateOfInstant(text: string, path = ''): string {
  return parseInstant(text, path).slice(0, 10);
}

/**
 * `start_of_day(t)`: the instant at `00:00:00.000Z` of the UTC date `t` falls on
 * (`EXPR-13.1.10`).
 *
 * An instant carries no zone, and a civil day begins at a different instant in every zone, so
 * the only boundary the language can state without reading a locale or a time-zone database is
 * UTC midnight. The date fields are already validated by `parseInstant`, so the truncation is a
 * slice of the canonical spelling rather than a second date parse.
 */
export function startOfDayInstant(text: string, path = ''): string {
  const validated = parseInstant(text, path);
  return `${validated.slice(0, 10)}T00:00:00.000Z`;
}

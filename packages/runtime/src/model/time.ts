import { AxiomError } from './errors.js';

/**
 * A local time of day, `spec/semantics/model-v1.md` `MODEL-2.1.23`.
 *
 * A time is a civil clock reading with no date and no zone: `HH:MM` when the seconds are zero and
 * `HH:MM:SS` otherwise, 24-hour. It is deliberately *not* an instant and not a `Date`: the value a
 * form captures is what a person reads on a wall clock, and a zone would be a claim the runtime
 * cannot verify. Ordering is the canonical text's order: `HH:MM` is a prefix of `HH:MM:SS` for
 * the same minute, so the byte order is the clock's order. Minute arithmetic wraps inside one day
 * because a time names no day.
 */

/** The admitted time spellings: 24-hour, seconds optional, no zone. */
export const TIME_PATTERN: RegExp = /^(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?$/;

/** The canonical spelling of a time already known to be valid. */
export interface ClockTime {
  readonly hours: number;
  readonly minutes: number;
  readonly seconds: number;
}

/** The number of seconds in one day. */
export const SECONDS_PER_DAY = 86_400;

/**
 * The canonical text of a clock reading.
 *
 * `HH:MM` is canonical exactly when the seconds are zero, so one time has one spelling and two
 * documents that write `09:00` and `09:00:00` cannot compare as different values.
 */
export function formatClockTime(time: ClockTime): string {
  const hours = String(time.hours).padStart(2, '0');
  const minutes = String(time.minutes).padStart(2, '0');
  if (time.seconds === 0) return `${hours}:${minutes}`;
  return `${hours}:${minutes}:${String(time.seconds).padStart(2, '0')}`;
}

/**
 * Reads one time spelling, or refuses it at `path`.
 *
 * The pattern bounds the digits and the ranges a pattern can express; the canonical check is
 * separate because `09:00:00` is a valid clock reading but not the canonical spelling of it, and
 * the wire contract never repairs a value (`MODEL-7.1.2`).
 */
export function parseClockTime(text: string, path = ''): ClockTime {
  if (!TIME_PATTERN.test(text)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `time must be a 24-hour local time of day spelled HH:MM or HH:MM:SS; ${JSON.stringify(text)} is not`,
      path,
    );
  }
  const parts = text.split(':');
  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  const seconds = parts[2] === undefined ? 0 : Number(parts[2]);
  const time: ClockTime = { hours, minutes, seconds };
  const canonical = formatClockTime(time);
  if (canonical !== text) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `time ${JSON.stringify(text)} is not canonical; write ${JSON.stringify(canonical)}`,
      path,
    );
  }
  return time;
}

/** Reads a time and answers its canonical text, for the boundary that has not yet checked it. */
export function canonicalTimeText(text: string, path = ''): string {
  return formatClockTime(parseClockTime(text, path));
}

/** The seconds from midnight a canonical time names. */
export function secondsSinceMidnight(time: ClockTime): number {
  return time.hours * 3600 + time.minutes * 60 + time.seconds;
}

/** A clock reading from a seconds-from-midnight count, wrapped into one day. */
export function clockTimeFromSeconds(total: number): ClockTime {
  const wrapped = ((total % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY;
  return {
    hours: Math.floor(wrapped / 3600),
    minutes: Math.floor((wrapped % 3600) / 60),
    seconds: wrapped % 60,
  };
}

/** The canonical time a whole number of minutes later, wrapping inside the day. */
export function addMinutesToTime(text: string, minutes: number, path = ''): string {
  if (!Number.isSafeInteger(minutes)) {
    throw new AxiomError('ENGINE_ERROR', 'add_minutes needs a whole number of minutes', path);
  }
  // BigInt, because `seconds + minutes * 60` in doubles loses low bits above `2^53` and the wrap
  // then reports a plausible but wrong clock reading. The modulo is floored by hand so a negative
  // shift wraps forward inside the day, which is what a time-of-day means.
  const day = BigInt(SECONDS_PER_DAY);
  const total = BigInt(secondsSinceMidnight(parseClockTime(text, path))) + BigInt(minutes) * 60n;
  return formatClockTime(clockTimeFromSeconds(Number(((total % day) + day) % day)));
}

/**
 * Whole minutes from `from` to `to`, `to - from`.
 *
 * A pair with seconds contributes only whole minutes: the answer is an integer because
 * `minutes_between` is typed `integer`, and a half minute is not a minute. The difference is not
 * wrapped, so `minutes_between(time "23:00", time "01:00")` is negative and a caller that means
 * "until tomorrow" adds a day at the host boundary, where the day is known.
 */
export function minutesBetweenTimes(from: string, to: string, path = ''): number {
  const start = secondsSinceMidnight(parseClockTime(from, path));
  const end = secondsSinceMidnight(parseClockTime(to, path));
  // Truncation toward zero; a negative fraction truncates to `-0`, which is outside `WireValue`,
  // so zero is stated as zero.
  const minutes = Math.trunc((end - start) / 60);
  return minutes === 0 ? 0 : minutes;
}

/**
 * The order of two canonical times.
 *
 * The spelling is not fixed-width — `HH:MM` when the seconds are zero, `HH:MM:SS` otherwise — but
 * a shorter canonical time is a prefix of the longer one for the same minute, so the byte order
 * is still the clock's order.
 */
export function compareTimeText(left: string, right: string, path = ''): number {
  parseClockTime(left, path);
  parseClockTime(right, path);
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

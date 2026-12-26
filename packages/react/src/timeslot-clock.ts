import { createContext, useContext } from 'react';
import type { Context } from 'react';
import {
  addMinutesToInstant,
  civilDateOfInstant,
  isRecord,
  tryParsePlainDate,
} from '@azx-pbc/axiom-runtime';
import type { TimeslotValue } from '@azx-pbc/axiom-runtime';
import { resolveCopyLocale, type CopyLocale } from './shared-copy/locales.js';

/**
 * One timeslot projected into a host-chosen display clock's civil date and minute-of-day window.
 *
 * `localDate` is the civil date (`YYYY-MM-DD`) in the target clock, `startMinutes` and
 * `endMinutes` are integer minutes since midnight (`0..1439`) in that clock, and `zoneLabel` is
 * the optional host-formatted zone label shown beside the window.
 */
export interface TimeslotClockProjection {
  readonly localDate: string;
  readonly startMinutes: number;
  readonly endMinutes: number;
  readonly zoneLabel?: string | undefined;
}

/**
 * One validated `TimeslotClockProjection` with a real calendar `localDate` (`YYYY-MM-DD`),
 * integer minute-of-day bounds (`0..1439`), and a trimmed non-empty `zoneLabel` (or `undefined`
 * when omitted or blank).
 */
export interface ValidatedTimeslotClockProjection {
  readonly localDate: string;
  readonly startMinutes: number;
  readonly endMinutes: number;
  readonly zoneLabel: string | undefined;
}

/**
 * Projects a canonical `TimeslotValue` into a host display clock.
 *
 * Returning `undefined` signals fallback to the slot's explicit UTC representation. Returning a
 * malformed non-`undefined` value (a non-object, an invalid `YYYY-MM-DD` civil `localDate`,
 * non-integer or out-of-range `0..1439` `startMinutes`/`endMinutes`, or a non-string `zoneLabel`)
 * throws `InvalidTimeslotClockProjectionError` during render via
 * `validateTimeslotClockProjection`, allowing `FormErrorBoundary` to catch the host contract
 * failure instead of painting corrupt clock text.
 */
export type TimeslotClockProjector = (slot: TimeslotValue) => TimeslotClockProjection | undefined;

/**
 * Thrown when a host `TimeslotClockProjector` returns a malformed non-`undefined` projection.
 *
 * Returning `undefined` is the supported UTC fallback; returning an invalid civil date,
 * out-of-range or non-integer minutes, or a non-string `zoneLabel` is a host contract failure
 * surfaced consistently across Web and Native renderers.
 */
export class InvalidTimeslotClockProjectionError extends Error {
  override readonly name: string = 'InvalidTimeslotClockProjectionError';

  constructor(detail: string) {
    super(`Invalid TimeslotClockProjection: ${detail}`);
  }
}

function validateMinuteOfDay(value: unknown, member: 'startMinutes' | 'endMinutes'): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1439) {
    throw new InvalidTimeslotClockProjectionError(
      `${member} must be an integer in 0..1439, received ${String(value)}`,
    );
  }
  return value === 0 ? 0 : value;
}

/**
 * Validates one non-`undefined` `TimeslotClockProjection` returned by a host projector.
 *
 * Checks that `projection` is a non-array record, `localDate` is a valid `YYYY-MM-DD` civil date,
 * `startMinutes` and `endMinutes` are integers in `0..1439`, and `zoneLabel` is either `undefined`
 * or a string. Blank or whitespace-only `zoneLabel` strings normalize consistently to `undefined`,
 * and non-empty labels are trimmed. Throws `InvalidTimeslotClockProjectionError` on any violation.
 */
export function validateTimeslotClockProjection(
  projection: TimeslotClockProjection,
): ValidatedTimeslotClockProjection {
  const raw: unknown = projection;
  if (!isRecord(raw)) {
    throw new InvalidTimeslotClockProjectionError('projection must be an object or undefined');
  }
  const localDate = raw['localDate'];
  if (typeof localDate !== 'string' || tryParsePlainDate(localDate) === undefined) {
    throw new InvalidTimeslotClockProjectionError(
      `localDate must be a valid YYYY-MM-DD civil date, received ${String(localDate)}`,
    );
  }
  const startMinutes = validateMinuteOfDay(raw['startMinutes'], 'startMinutes');
  const endMinutes = validateMinuteOfDay(raw['endMinutes'], 'endMinutes');
  const zoneLabel = raw['zoneLabel'];
  if (zoneLabel !== undefined && typeof zoneLabel !== 'string') {
    throw new InvalidTimeslotClockProjectionError(
      `zoneLabel must be a string or undefined, received ${typeof zoneLabel}`,
    );
  }
  const trimmedZone = zoneLabel === undefined ? '' : zoneLabel.trim();
  const normalizedZone = trimmedZone === '' ? undefined : trimmedZone;
  return {
    localDate,
    startMinutes,
    endMinutes,
    zoneLabel: normalizedZone,
  };
}

/** The minute of day (`0..1439`) a canonical instant's clock fields spell. */
function minutesOfDayOfInstant(instant: string): number {
  // `addMinutesToInstant` returned this spelling, so the slices are its fixed fields, the
  // same one-canonical-spelling read `startOfDayInstant` uses in the runtime.
  return Number(instant.slice(11, 13)) * 60 + Number(instant.slice(14, 16));
}

/** The symmetric fixed-offset validation bound, UTC-14:00 to UTC+14:00; real-world zones range from UTC-12:00 to UTC+14:00. */
const MAX_FIXED_OFFSET_MINUTES = 840;

/**
 * Builds a `TimeslotClockProjector` for a service clock at a known constant UTC offset.
 *
 * Each slot's `start` and `end` instants shift by `offsetMinutes` with pure integer and
 * civil-date arithmetic from the runtime's instant helpers, so the projection is exact across
 * midnight, month, year, and leap-day boundaries on Node, browsers, and Hermes. The shifted
 * start's civil date becomes `localDate`, and a window that crosses midnight may report
 * `endMinutes < startMinutes`, which every consumer of `validateTimeslotClockProjection`
 * already treats as ordinary. Daylight saving is a zone property, not a fixed offset, so a
 * host whose service zone observes DST supplies its own IANA/DST projector instead.
 *
 * Throws `RangeError` at factory time when `offsetMinutes` is not a safe integer in
 * `-840..840` (UTC-14:00 to UTC+14:00). A malformed slot instant is outside the
 * `TimeslotValue` contract and throws through from the runtime parser rather than being
 * swallowed. `zoneLabel` is trimmed, and omitted when absent, blank, or whitespace-only.
 */
export function createFixedOffsetTimeslotProjector(
  offsetMinutes: number,
  zoneLabel?: string,
): TimeslotClockProjector {
  if (
    !Number.isSafeInteger(offsetMinutes) ||
    offsetMinutes < -MAX_FIXED_OFFSET_MINUTES ||
    offsetMinutes > MAX_FIXED_OFFSET_MINUTES
  ) {
    throw new RangeError(
      `offsetMinutes must be a safe integer in -840..840, received ${String(offsetMinutes)}`,
    );
  }
  const trimmedZone = zoneLabel === undefined ? '' : zoneLabel.trim();
  const zone = trimmedZone === '' ? undefined : trimmedZone;
  return (slot: TimeslotValue): TimeslotClockProjection => {
    const shiftedStart = addMinutesToInstant(slot.start, offsetMinutes);
    const shiftedEnd = addMinutesToInstant(slot.end, offsetMinutes);
    const projection: TimeslotClockProjection = {
      localDate: civilDateOfInstant(shiftedStart),
      startMinutes: minutesOfDayOfInstant(shiftedStart),
      endMinutes: minutesOfDayOfInstant(shiftedEnd),
    };
    return zone === undefined ? projection : { ...projection, zoneLabel: zone };
  };
}

/**
 * The clock each shipped language reads, resolved through the package's single locale authority.
 *
 * English and Arabic read a twelve-hour clock with localized period words; the other seven
 * shipped languages read a twenty-four-hour clock. A tag `resolveCopyLocale` cannot carry to one
 * of the nine languages, including an omitted one, falls back to `en`, matching both renderers'
 * locale tables without consulting `Intl`.
 */
const CLOCK_LANGUAGE: Readonly<Record<CopyLocale, 'en' | 'ar' | 'hour24'>> = Object.freeze({
  en: 'en',
  ar: 'ar',
  es: 'hour24',
  pt: 'hour24',
  fr: 'hour24',
  de: 'hour24',
  it: 'hour24',
  ru: 'hour24',
  zh: 'hour24',
});

/** The AM/PM words for the two twelve-hour locales. */
const HOUR12_PERIODS: Readonly<Record<'en' | 'ar', { readonly am: string; readonly pm: string }>> =
  Object.freeze({
    en: Object.freeze({ am: 'AM', pm: 'PM' }),
    ar: Object.freeze({ am: 'ص', pm: 'م' }),
  });

function clockLanguageOf(locale: string | undefined): 'en' | 'ar' | 'hour24' {
  const resolved = resolveCopyLocale(locale);
  return resolved === undefined ? 'en' : CLOCK_LANGUAGE[resolved];
}

/**
 * Whether a locale conventionally formats timeslot clocks on a twelve-hour day.
 *
 * `en` (including omitted or unrecognized tags) and `ar` read a twelve-hour clock with localized
 * period words; `es`, `pt`, `fr`, `de`, `it`, `ru`, and `zh` read a twenty-four-hour clock.
 */
export function usesTimeslotHour12(locale: string | undefined): boolean {
  return clockLanguageOf(locale) !== 'hour24';
}

/**
 * Formats one minute-of-day clock reading (`0..1439`) in the host locale without calling `Intl`,
 * optionally retaining whole seconds (`0..59`) and non-zero milliseconds (`0..999`).
 *
 * `en` and `ar` render a twelve-hour clock with localized AM/PM words (`9:00 AM`, `9:00:30 PM`,
 * `9:00 ص`), while `es`, `pt`, `fr`, `de`, `it`, `ru`, and `zh` render a twenty-four-hour clock
 * (`09:00`, `21:00:30`). Missing or unrecognized locale tags default to `en`. Pure integer
 * arithmetic ensures identical output on Node, browsers, and Hermes.
 */
export function formatTimeslotClockMinutes(
  minutes: number,
  locale: string | undefined,
  seconds?: number,
  milliseconds?: number,
): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const hasMillis = milliseconds !== undefined && milliseconds !== 0;
  const secondsSuffix =
    seconds === undefined && !hasMillis
      ? ''
      : `:${String(seconds ?? 0).padStart(2, '0')}${hasMillis ? `.${String(milliseconds).padStart(3, '0')}` : ''}`;
  const language = clockLanguageOf(locale);
  if (language === 'hour24') {
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}${secondsSuffix}`;
  }
  const periods = HOUR12_PERIODS[language];
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${String(hour12)}:${String(minute).padStart(2, '0')}${secondsSuffix} ${hour < 12 ? periods.am : periods.pm}`;
}

/**
 * Narrow context carrying `SessionProps.projectTimeslot`, stored off `DisplayOptions`.
 *
 * Keeping the projector in its own context ensures toggling the display clock re-renders only
 * timeslot controls that subscribe to it, never unrelated field bindings.
 */
export const TimeslotClockProjectorContext: Context<TimeslotClockProjector | undefined> =
  createContext<TimeslotClockProjector | undefined>(undefined);

/**
 * Reads the nearest provider's `projectTimeslot` projector, or `undefined` when none is installed.
 */
export function useTimeslotClockProjector(): TimeslotClockProjector | undefined {
  return useContext(TimeslotClockProjectorContext);
}

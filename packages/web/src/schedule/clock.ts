import {
  InvalidTimeslotClockProjectionError,
  formatTimeslotClockMinutes,
  validateTimeslotClockProjection,
} from '@azx-pbc/axiom-react';
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { isRecord } from '@azx-pbc/axiom-runtime';
import type { TimeslotValue } from '@azx-pbc/axiom-runtime';
import {
  dateTimeGlue,
  formatCivilDate,
  isCivilDateString,
  isInstantString,
} from '../format/date.js';
import type { CivilDateString } from '../format/date.js';
import { resolveLocale } from '../format/locale.js';
import type { Locale } from '../format/locale.js';

/**
 * One offered window, read from the wire's `timeslot` value.
 *
 * The wire proves `start < end`, so the length is the epoch-ms difference and a window that
 * crosses UTC midnight is ordinary rather than malformed. `slotOf` reads the instants' own UTC
 * digits, which `utcRangeLabel` explicitly marks. A host projector may rebase the civil date and
 * minute fields to its display clock while keeping `startEpochMs` and `durationMinutes` from the
 * canonical UTC instants.
 */
export interface TimeslotSlot {
  readonly value: TimeslotValue;
  readonly localDate: string;
  /** The clock reading of `start` that `rangeLabel` paints, in minutes after midnight. */
  readonly startMinutes: number;
  /** The clock reading of `end` to paint; below `startMinutes` when the window crosses midnight. */
  readonly endMinutes: number;
  /** The window's real length in minutes, fractional when the instants carry seconds. */
  readonly durationMinutes: number;
  /** The UTC instant `start` names, in epoch milliseconds; the chronological sort key. */
  readonly startEpochMs: number;
}

/** One validated projection applied to a `TimeslotSlot`. */
export interface ProjectedTimeslot {
  readonly slot: TimeslotSlot;
  readonly localDate: CivilDateString;
  readonly zoneLabel: string | undefined;
}

/** Whether a value is the `{ slotId, localDate, start, end }` record a timeslot carries. */
export function isTimeslotValue(value: unknown): value is TimeslotValue {
  if (!isRecord(value)) return false;
  return (
    typeof value['slotId'] === 'string' &&
    typeof value['localDate'] === 'string' &&
    typeof value['start'] === 'string' &&
    typeof value['end'] === 'string'
  );
}

/** The UTC clock reading an ISO instant spells, in minutes after midnight, or `undefined`. */
export function clockMinutes(iso: string): number | undefined {
  const match = /T(\d{2}):(\d{2})/u.exec(iso);
  if (match === null) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return undefined;
  if (hours > 23 || minutes > 59) return undefined;
  return hours * 60 + minutes;
}

/**
 * One offered window, or `undefined` when the value is not a complete, ordered timeslot.
 *
 * A window is valid when its instants are canonical and `start < end` in epoch milliseconds, so
 * an overnight arrival and one ending at midnight are as ordinary as a same-day morning. The
 * UTC clock readings are presentation only; the length comes from the instants themselves.
 */
export function slotOf(value: unknown): TimeslotSlot | undefined {
  if (!isTimeslotValue(value)) return undefined;
  if (!isCivilDateString(value.localDate)) return undefined;
  if (!isInstantString(value.start) || !isInstantString(value.end)) return undefined;
  const startEpochMs = Date.parse(value.start);
  const endEpochMs = Date.parse(value.end);
  if (!Number.isFinite(startEpochMs) || !Number.isFinite(endEpochMs)) return undefined;
  if (endEpochMs <= startEpochMs) return undefined;
  const startMinutes = clockMinutes(value.start);
  const endMinutes = clockMinutes(value.end);
  if (startMinutes === undefined || endMinutes === undefined) return undefined;
  return {
    value,
    localDate: value.localDate,
    startMinutes,
    endMinutes,
    durationMinutes: (endEpochMs - startEpochMs) / 60_000,
    startEpochMs,
  };
}

/** The host locale's language, or `en` when none is stated. The one resolver normalises it. */
function languageOf(locale: string | undefined): Locale {
  return resolveLocale(locale).language;
}

/**
 * The languages that read a twelve-hour clock in this chrome.
 *
 * The resolver keeps no region, so the clock is one convention per language rather than a
 * per-locale database answer: English and Arabic read a twelve-hour day, and the other seven read
 * a twenty-four hour day. A host that needs a regional convention asks for that locale through
 * its own control, because the shipped table holds the language and not the region.
 */
const HOUR12_LANGUAGES: ReadonlySet<Locale> = new Set<Locale>(['en', 'ar']);

/** Whether a locale conventionally reads a 12-hour clock. */
export function usesHour12(locale: string | undefined): boolean {
  return HOUR12_LANGUAGES.has(languageOf(locale));
}

/**
 * One clock reading in the host locale: `9:00 AM` on a twelve-hour clock, `09:00` otherwise.
 *
 * Delegates to `@azx-pbc/axiom-react`'s `formatTimeslotClockMinutes` so Web and Native share one
 * pure, `Intl`-free clock formatter across Node, browsers, and Hermes.
 */
export function timeLabel(minutes: number, locale: string | undefined): string {
  return formatTimeslotClockMinutes(minutes, locale);
}

/** One canonical instant's clock, retaining seconds and milliseconds when it carries them. */
function instantTimeLabel(
  iso: string,
  minutes: number,
  locale: string | undefined,
  showSeconds: boolean,
): string {
  const seconds = iso.slice(17, 19);
  const milliseconds = iso.slice(20, 23);
  const clock = timeLabel(minutes, locale);
  if (!showSeconds) return clock;
  const preciseSeconds = `${seconds}${milliseconds === '000' ? '' : `.${milliseconds}`}`;
  if (!usesHour12(locale)) return `${clock}:${preciseSeconds}`;
  const period = clock.lastIndexOf(' ');
  return period === -1
    ? `${clock}:${preciseSeconds}`
    : `${clock.slice(0, period)}:${preciseSeconds}${clock.slice(period)}`;
}

/** A window as `9:00–11:00 AM` (or `09:00–11:00`), never the wire's ISO text. */
export function rangeLabel(slot: TimeslotSlot, locale: string | undefined): string {
  // One precision applies to both ends, so a precise end does not make its start look like a
  // different reading merely because that start happens to carry zero seconds.
  const showSeconds =
    slot.value.start.slice(17, 23) !== '00.000' || slot.value.end.slice(17, 23) !== '00.000';
  return `${instantTimeLabel(slot.value.start, slot.startMinutes, locale, showSeconds)}–${instantTimeLabel(slot.value.end, slot.endMinutes, locale, showSeconds)}`;
}

/**
 * A window as its UTC clock range, marked `UTC` so no reader mistakes the digits for local time.
 *
 * This is the picker's label under a day heading that already names the service date; the full
 * label a read-only readout needs is `utcWindowLabel`.
 */
export function utcRangeLabel(slot: TimeslotSlot, locale: string | undefined): string {
  return `${rangeLabel(slot, locale)} UTC`;
}

/**
 * A window as a localized UTC label: the start instant's UTC date, then its UTC clock range.
 *
 * Used wherever a timeslot has to read as text without a host-supplied service label, such as a
 * read-only binding, a summary cell or an unlabelled option. `localDate` is the service-local
 * civil date, so pairing it with digits marked `UTC` could move the start to a different day.
 * The instant itself supplies the date this fallback needs without a timezone database.
 */
export function utcWindowLabel(slot: TimeslotSlot, locale: string | undefined): string {
  const language = languageOf(locale);
  const range = utcRangeLabel(slot, locale);
  const startDate = slot.value.start.slice(0, 10);
  return isCivilDateString(startDate)
    ? `${formatCivilDate(startDate, language)}${dateTimeGlue(language)}${range}`
    : range;
}

/**
 * Projects one canonical `TimeslotSlot` through a host `TimeslotClockProjector`.
 *
 * Returns `undefined` when no projector is supplied or when the projector returns `undefined`
 * (signalling fallback to the explicit UTC label). Throws `InvalidTimeslotClockProjectionError`
 * via `validateTimeslotClockProjection` when the projector returns a malformed projection so
 * `FormErrorBoundary` catches it cleanly. Never caches slot results and never reads `Intl`.
 */
export function projectTimeslotSlot(
  slot: TimeslotSlot,
  projectTimeslot: TimeslotClockProjector | undefined,
): ProjectedTimeslot | undefined {
  if (projectTimeslot === undefined) return undefined;
  const raw = projectTimeslot(slot.value);
  if (raw === undefined) return undefined;
  const valid = validateTimeslotClockProjection(raw);
  if (!isCivilDateString(valid.localDate)) {
    throw new InvalidTimeslotClockProjectionError(
      `localDate must be a valid YYYY-MM-DD civil date, received ${valid.localDate}`,
    );
  }
  return {
    slot: {
      value: slot.value,
      localDate: valid.localDate,
      startMinutes: valid.startMinutes,
      endMinutes: valid.endMinutes,
      durationMinutes: slot.durationMinutes,
      startEpochMs: slot.startEpochMs,
    },
    localDate: valid.localDate,
    zoneLabel: valid.zoneLabel,
  };
}

/**
 * A projected window's clock range, appending `zoneLabel` when provided and never appending `UTC`.
 */
export function projectedRangeLabel(
  slot: TimeslotSlot,
  zoneLabel: string | undefined,
  locale: string | undefined,
): string {
  const range = rangeLabel(slot, locale);
  return zoneLabel === undefined ? range : `${range} ${zoneLabel}`;
}

/**
 * A projected window's full localized label: projected civil date, locale glue, and projected
 * clock range (with optional `zoneLabel`, never `UTC`).
 */
export function projectedWindowLabel(
  projected: ProjectedTimeslot,
  locale: string | undefined,
): string {
  const language = languageOf(locale);
  const range = projectedRangeLabel(projected.slot, projected.zoneLabel, locale);
  return `${formatCivilDate(projected.localDate, language)}${dateTimeGlue(language)}${range}`;
}

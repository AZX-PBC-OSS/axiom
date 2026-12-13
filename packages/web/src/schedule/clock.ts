import { calendarLocale } from '../format/calendar-locale.js';
import { resolveLocale } from '../format/locale.js';
import type { Locale } from '../format/locale.js';
import { projectedWindowLabelWith, utcWindowLabelWith } from './clock-core.js';
import type { ProjectedTimeslot, TimeslotSlot } from './clock-core.js';

/**
 * The schedule picker's window labels, addressed by the shipped language a host states.
 *
 * The mechanics live in `clock-core.ts`, parameterised by one `date-fns` locale object, so a
 * single-locale copy door reaches only its own calendar table. This module is the locale-keyed
 * face of it: it resolves the caller's language through `calendarLocale` and delegates, which is
 * what lets a control, a picker or a summary keep naming a language rather than a calendar.
 */
export {
  clockMinutes,
  isTimeslotValue,
  projectTimeslotSlot,
  projectedRangeLabel,
  rangeLabel,
  slotOf,
  timeLabel,
  usesHour12,
  utcRangeLabel,
} from './clock-core.js';
export type { ProjectedTimeslot, TimeslotSlot } from './clock-core.js';

/** The host locale's language, or `en` when none is stated. The one resolver normalises it. */
function languageOf(locale: string | undefined): Locale {
  return resolveLocale(locale).language;
}

/**
 * A window as a localized UTC label: the start instant's UTC date, then its UTC clock range.
 *
 * Used wherever a timeslot has to read as text without a host-supplied service label, such as a
 * read-only binding, a summary cell or an unlabelled option.
 */
export function utcWindowLabel(slot: TimeslotSlot, locale: string | undefined): string {
  return utcWindowLabelWith(slot, locale, calendarLocale(languageOf(locale)));
}

/**
 * A projected window's full localized label: projected civil date, locale glue, and projected
 * clock range (with optional `zoneLabel`, never `UTC`).
 */
export function projectedWindowLabel(
  projected: ProjectedTimeslot,
  locale: string | undefined,
): string {
  return projectedWindowLabelWith(projected, locale, calendarLocale(languageOf(locale)));
}

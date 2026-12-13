import { calendarLocale } from './calendar-locale.js';
import { DEFAULT_DIGIT_POLICY } from './digits.js';
import type { DigitPolicy } from './digits.js';
import {
  dateTimeGlueWith,
  formatCivilDateWith,
  formatInstantWith,
  monthNameWith,
} from './date-core.js';
import type { CivilDateString, InstantString } from './date-core.js';
import type { Locale } from './locale.js';

/**
 * The date readout, addressed by the shipped language a host states.
 *
 * The formatting itself lives in `date-core.ts`, parameterised by one `date-fns` locale object,
 * so a single-locale copy door reaches only its own calendar table. This module is the
 * locale-keyed face of it: it resolves the caller's language through `calendarLocale` and
 * delegates, which is what lets a host page, a picker and a read-only binding keep naming a
 * language rather than a calendar object.
 */
export type { CivilDateString, InstantString } from './date-core.js';
export { isCivilDateString, isInstantString } from './date-core.js';

/**
 * The month's own spelling for a shipped language.
 *
 * Exported because the DayPicker caption and grid label must use the readout's month word rather
 * than `react-day-picker`'s `Intl`-backed `formatMonthYear`.
 */
export function monthName(locale: Locale, month: number): string {
  return monthNameWith(calendarLocale(locale), month);
}

/**
 * The separator one locale places between a civil date and a clock reading.
 *
 * A schedule labels a window the service clock cannot name as `<date><glue><clock> UTC`, so it
 * joins the two with the same punctuation an instant readout uses rather than a second table.
 */
export function dateTimeGlue(locale: Locale): string {
  return dateTimeGlueWith(calendarLocale(locale));
}

/**
 * A civil date as the locale writes it, in the digits the policy asks for.
 *
 * The default is Western digits for every locale, Arabic included; a host that wants the
 * Arabic-Indic numerals asks for them explicitly.
 */
export function formatCivilDate(
  date: CivilDateString,
  locale: Locale,
  policy: DigitPolicy = DEFAULT_DIGIT_POLICY,
): string {
  return formatCivilDateWith(date, calendarLocale(locale), policy);
}

/**
 * A canonical UTC instant as the locale writes it, always in UTC with no host timezone lookup.
 *
 * Seconds are included when non-zero and omitted at whole minutes, followed by `UTC`, so two
 * hosts in different zones render identical bytes without consulting `Intl`.
 */
export function formatInstant(
  instant: InstantString,
  locale: Locale,
  policy: DigitPolicy = DEFAULT_DIGIT_POLICY,
): string {
  return formatInstantWith(instant, calendarLocale(locale), policy);
}

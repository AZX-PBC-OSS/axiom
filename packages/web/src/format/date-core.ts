import { assertNever, INSTANT_PATTERN, tryParsePlainDate } from '@azx-pbc/axiom-runtime';
import type { Locale as DateFnsLocale } from 'date-fns/locale';
import { DEFAULT_DIGIT_POLICY, presentDigits } from './digits.js';
import type { DigitPolicy } from './digits.js';
import { resolveLocale } from './locale.js';
import type { Locale } from './locale.js';

declare const civilDateBrand: unique symbol;
declare const instantBrand: unique symbol;

/** A civil date already known to be a real `YYYY-MM-DD` day. */
export type CivilDateString = string & { readonly [civilDateBrand]: 'CivilDateString' };

/** A canonical UTC instant (`YYYY-MM-DDTHH:mm:ss.sssZ`) whose civil date is a real day. */
export type InstantString = string & { readonly [instantBrand]: 'InstantString' };

/**
 * True when `value` is a civil date the wire can spell: four digits, a month `01..12` and a day
 * that exists in that month.
 *
 * This is the only place a date is checked. Every formatter takes the brand and reads the
 * components without parsing them again, so a value that reached a table is known to be a day.
 * The calendar rules are the runtime's, through `tryParsePlainDate`, so the renderer and the
 * engine accept exactly the same strings.
 */
export function isCivilDateString(value: unknown): value is CivilDateString {
  return typeof value === 'string' && tryParsePlainDate(value) !== undefined;
}

/**
 * True when `value` is a canonical UTC instant (`YYYY-MM-DDTHH:mm:ss.sssZ`) on a real civil day.
 *
 * The shape and calendar rules are the runtime's (`INSTANT_PATTERN` and `tryParsePlainDate`), so
 * an impossible day such as `2026-02-30T00:00:00.000Z` is refused before it can reach a table.
 */
export function isInstantString(value: unknown): value is InstantString {
  return (
    typeof value === 'string' &&
    INSTANT_PATTERN.test(value) &&
    tryParsePlainDate(value.slice(0, 10)) !== undefined
  );
}

type DateToken =
  | { readonly kind: 'day' }
  | { readonly kind: 'month' }
  | { readonly kind: 'year' }
  | { readonly kind: 'literal'; readonly text: string };

const DAY: DateToken = { kind: 'day' };
const MONTH: DateToken = { kind: 'month' };
const YEAR: DateToken = { kind: 'year' };

/** A literal separator in a date pattern. */
function literal(text: string): DateToken {
  return { kind: 'literal', text };
}

/** The twelve month indexes date-fns names, for the validated 1-based month a date carries. */
const CALENDAR_MONTHS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

/**
 * The shipped language a date-fns locale states, from that locale's own code.
 *
 * The calendar object is the only calendar authority a formatter receives, so its `code`
 * (`zh-CN`, `en-US`) is what decides the date order and the punctuation. The resolver is the
 * package's one tag reader, so an unknown code reads English exactly as an unknown host tag does
 * rather than making the formatter partial.
 */
function languageOfCalendar(calendar: DateFnsLocale): Locale {
  return resolveLocale(calendar.code).language;
}

/**
 * The month's own spelling, from the date-fns table the formatter was given.
 *
 * Russian takes the genitive a date selects (`4 марта`), which is why the lookup asks for the
 * formatting context rather than the standalone one a calendar heading uses. Chinese is the one
 * language whose month is a numeral completed by the pattern's `月` unit, so the wide name
 * (`三月`) would repeat the unit; the numeral is the pattern's, not a second month table.
 *
 * Exported because the DayPicker caption and grid label must use the readout's month word rather
 * than `react-day-picker`'s `Intl`-backed `formatMonthYear`.
 */
export function monthNameWith(calendar: DateFnsLocale, month: number): string {
  if (languageOfCalendar(calendar) === 'zh') return String(month);
  const index = CALENDAR_MONTHS[month - 1];
  if (index === undefined) return String(month);
  return calendar.localize.month(index, {
    width: 'wide',
    context: 'formatting',
  });
}

/**
 * One documented order per locale, with the shape a reader sees.
 *
 * en  4 March 2026
 * es  4 de marzo de 2026
 * fr  4 mars 2026
 * de  4. März 2026
 * ru  4 марта 2026
 * it  4 marzo 2026
 * zh  2026年3月4日
 * ar  4 مارس 2026
 * pt  4 de março de 2026
 *
 * A numeric order such as `03/04/2026` names two different days depending on the reader, so no
 * locale is given one unless the language itself writes an explicit unit: Chinese states `年`,
 * `月` and `日`, which fixes the order without a month name. Every other locale spells the month.
 * English is regionless here, so it takes the day-first form the reference host's own en-AU
 * reading uses rather than the US month-first comma form. German writes the day as an ordinal,
 * which is the full stop after it.
 */
const DATE_PATTERNS: Readonly<Record<Locale, readonly DateToken[]>> = Object.freeze({
  en: Object.freeze([DAY, literal(' '), MONTH, literal(' '), YEAR]),
  es: Object.freeze([DAY, literal(' de '), MONTH, literal(' de '), YEAR]),
  fr: Object.freeze([DAY, literal(' '), MONTH, literal(' '), YEAR]),
  de: Object.freeze([DAY, literal('. '), MONTH, literal(' '), YEAR]),
  ru: Object.freeze([DAY, literal(' '), MONTH, literal(' '), YEAR]),
  it: Object.freeze([DAY, literal(' '), MONTH, literal(' '), YEAR]),
  zh: Object.freeze([YEAR, literal('年'), MONTH, literal('月'), DAY, literal('日')]),
  ar: Object.freeze([DAY, literal(' '), MONTH, literal(' '), YEAR]),
  pt: Object.freeze([DAY, literal(' de '), MONTH, literal(' de '), YEAR]),
});

/**
 * The punctuation joining a formatted civil date and a UTC clock reading in one locale.
 *
 * Arabic uses the Arabic comma, Chinese places a plain space after `日`, and the remaining seven
 * separate the date and the clock with an ASCII comma and space.
 */
const INSTANT_DATE_TIME_GLUE: Readonly<Record<Locale, string>> = Object.freeze({
  en: ', ',
  es: ', ',
  fr: ', ',
  de: ', ',
  ru: ', ',
  it: ', ',
  zh: ' ',
  ar: '، ',
  pt: ', ',
});

/**
 * The separator one locale places between a civil date and a clock reading.
 *
 * A schedule labels a window the service clock cannot name as `<date><glue><clock> UTC`, so it
 * joins the two with the same punctuation an instant readout uses rather than a second table.
 */
export function dateTimeGlueWith(calendar: DateFnsLocale): string {
  return INSTANT_DATE_TIME_GLUE[languageOfCalendar(calendar)];
}

/**
 * A civil date as the locale writes it, in the digits the policy asks for.
 *
 * The default is Western digits for every locale, Arabic included; a host that wants the
 * Arabic-Indic numerals asks for them explicitly.
 */
export function formatCivilDateWith(
  date: CivilDateString,
  calendar: DateFnsLocale,
  policy: DigitPolicy = DEFAULT_DIGIT_POLICY,
): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  return presentDigits(renderDateParts(calendar, year, month, day), policy);
}

/**
 * A canonical UTC instant as the locale writes it, always in UTC with no host timezone lookup.
 *
 * Reuses `DATE_PATTERNS` so summary readouts and civil dates state one date order per locale.
 * Seconds are included when non-zero and omitted at whole minutes, followed by `UTC`, so two
 * hosts in different zones render identical bytes without consulting `Intl`.
 */
export function formatInstantWith(
  instant: InstantString,
  calendar: DateFnsLocale,
  policy: DigitPolicy = DEFAULT_DIGIT_POLICY,
): string {
  const year = Number(instant.slice(0, 4));
  const month = Number(instant.slice(5, 7));
  const day = Number(instant.slice(8, 10));
  const hours = instant.slice(11, 13);
  const minutes = instant.slice(14, 16);
  const seconds = instant.slice(17, 19);
  const dateText = renderDateParts(calendar, year, month, day);
  const clock = seconds === '00' ? `${hours}:${minutes}` : `${hours}:${minutes}:${seconds}`;
  const glue = dateTimeGlueWith(calendar);
  return presentDigits(`${dateText}${glue}${clock} UTC`, policy);
}

function renderDateParts(
  calendar: DateFnsLocale,
  year: number,
  month: number,
  day: number,
): string {
  return DATE_PATTERNS[languageOfCalendar(calendar)]
    .map((token) => renderDateToken(token, calendar, year, month, day))
    .join('');
}

function renderDateToken(
  token: DateToken,
  calendar: DateFnsLocale,
  year: number,
  month: number,
  day: number,
): string {
  switch (token.kind) {
    case 'day':
      return String(day);
    case 'month':
      return monthNameWith(calendar, month);
    case 'year':
      return String(year).padStart(4, '0');
    case 'literal':
      return token.text;
    default:
      return assertNever(token);
  }
}

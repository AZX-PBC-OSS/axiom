/**
 * The chrome's locale mechanics, as one door.
 *
 * The tables are vendored so the same bytes render on Node, in a browser and on Hermes: no host
 * locale database and no locale-sensitive formatting API is consulted. A tag that is not one of
 * the nine languages reads English, the same fallback the copy catalogue takes.
 *
 * The amount formatters return digits in the locale's marks and, for money, the currency code
 * beside them. They deliberately stop there: the mark a currency uses and the side of the amount
 * it sits on belong to the copy layer's sentence (`FormCopy.display`), which is the one place a
 * value and its wording are placed together. A host that needs that placement asks `formCopy`,
 * not this door.
 *
 * The input brands are the boundary's. `isDecimalString`, `isCivilDateString`,
 * `isCanonicalMoneyText` and `isCurrencyCode` answer once, and every formatter takes the brand
 * so a plain string cannot reach a table that assumes canonical text.
 */
export { LOCALES, resolveLocale } from './locale.js';
export type { Locale, ResolvedLocale } from './locale.js';

export { CALENDAR_LOCALES, calendarLocale } from './calendar-locale.js';

export { DEFAULT_DIGIT_POLICY, DIGIT_POLICIES, toArabicIndicDigits } from './digits.js';
export type { DigitPolicy } from './digits.js';

export { formatDecimal, isDecimalString } from './number.js';

export { formatMoney, isCanonicalMoneyText, isCurrencyCode } from './money.js';
export type { CanonicalMoneyText, CurrencyCode, MoneyDisplay } from './money.js';

export {
  dateTimeGlue,
  formatCivilDate,
  formatInstant,
  isCivilDateString,
  isInstantString,
} from './date.js';
export type { CivilDateString, InstantString } from './date.js';

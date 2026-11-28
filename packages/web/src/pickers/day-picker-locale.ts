import { ar, de, enUS, es, fr, it, pt, ru, zhCN } from 'react-day-picker/locale';
import type { DayPickerLocale } from 'react-day-picker/locale';
import { monthName } from '../format/date.js';
import type { Locale } from '../format/locale.js';

/**
 * The picker tables, kept out of the `./format` door.
 *
 * `react-day-picker/locale` spreads the bare date-fns object and adds DayPicker's own `labels`.
 * The spread copies references, so `localize` is the same object `calendarLocale` returns: the
 * readout and the calendars cannot spell a month differently. Only the labels are new, and they
 * are what make a day button and the navigation toolbar speak the picker's language rather than
 * the English default. A host that imports `./format` for the readout therefore pays none of
 * this.
 *
 * `zh` maps to `zhCN`, matching the readout table: Hans is the only Chinese shipped.
 */
const PICKER_LOCALES: Readonly<Record<Locale, DayPickerLocale>> = Object.freeze({
  en: enUS,
  es,
  fr,
  de,
  ru,
  it,
  zh: zhCN,
  ar,
  pt,
});

/** The DayPicker table for a shipped language. */
export function pickerLocale(locale: Locale): DayPickerLocale {
  return PICKER_LOCALES[locale];
}

/**
 * A month and its year in the readout's words.
 *
 * DayPicker's `formatCaption` and `labelGrid` go through `DateLib.formatMonthYear`, which calls
 * `Intl.DateTimeFormat` for the year-first locales (Chinese among them). This builds the same
 * caption from `monthName`, the table `formatCivilDate` reads, so the calendar never invokes the
 * host formatter and its month word is the readout's. Chinese states its units, as the readout
 * does: `2026年3月`.
 */
export function pickerMonthYear(date: Date, locale: Locale): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = date.getMonth() + 1;
  return locale === 'zh'
    ? `${year}年${monthName(locale, month)}月`
    : `${monthName(locale, month)} ${year}`;
}

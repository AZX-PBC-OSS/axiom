import { ar } from 'date-fns/locale/ar';
import { de } from 'date-fns/locale/de';
import { enUS } from 'date-fns/locale/en-US';
import { es } from 'date-fns/locale/es';
import { fr } from 'date-fns/locale/fr';
import { it } from 'date-fns/locale/it';
import { pt } from 'date-fns/locale/pt';
import { ru } from 'date-fns/locale/ru';
import { zhCN } from 'date-fns/locale/zh-CN';
import type { Locale as DateFnsLocale } from 'date-fns/locale';
import type { Locale } from './locale.js';

/**
 * The one bare date-fns locale object per shipped language, for the readout.
 *
 * date-fns is pure data and pure arithmetic: it consults no locale database and no host locale
 * formatter, which is the determinism the device floor requires. This table carries only the
 * month and day data a readout needs. The pickers read `pickerLocale`, which spreads these same
 * objects and adds DayPicker's labels; because the spread copies references, both tables share
 * one `localize` object rather than two tables that can drift.
 *
 * `zh` maps to `zhCN`. That table is Simplified Chinese (Hans), and Hans is the only Chinese the
 * shipped table promises: a `zh-Hant` tag resolves to `zh` and therefore reads the same Hans
 * words and the same month grid, while the resolver still reports the tag's script.
 */
export const CALENDAR_LOCALES: Readonly<Record<Locale, DateFnsLocale>> = Object.freeze({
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

/** The bare date-fns table for a shipped language. */
export function calendarLocale(locale: Locale): DateFnsLocale {
  return CALENDAR_LOCALES[locale];
}

import { DEFAULT_DIGIT_POLICY } from './digits.js';
import type { Locale } from './locale.js';
import { groupCanonicalNumericText } from './number.js';

/**
 * Byte sizes in the units a person reads, for every surface that states one.
 *
 * A media constraint sentence and a capture panel's file line quote sizes on the same field, so
 * they must read the same unit: one table, one scale, one rounding rule. The table is vendored
 * so the same bytes render on Node, in a browser and on Hermes; no host formatter is consulted.
 * Sizes are base 1000, the unit spelling storage services and file managers use (`2 KB` is 2000
 * bytes).
 */

/** The byte base this module's sizes use: 1000, not 1024. */
export const BYTE_BASE = 1000;

interface ByteUnits {
  readonly b: string;
  readonly scaled: readonly [string, string, string, string];
}

const LATIN_BYTE_UNITS: ByteUnits = Object.freeze({
  b: 'B',
  scaled: ['KB', 'MB', 'GB', 'TB'] as const,
});

/**
 * Localized byte-size unit symbols across all nine shipped locales.
 *
 * French uses octet units (`o`, `ko`, `Mo`, `Go`, `To`), Russian uses Cyrillic units
 * (`Б`, `КБ`, `МБ`, `ГБ`, `ТБ`), Arabic uses Arabic unit words, Chinese uses `字节` for bytes
 * alongside `KB`/`MB`/`GB`/`TB`, and the remaining five keep `B`/`KB`/`MB`/`GB`/`TB`.
 */
const BYTE_UNITS: Readonly<Record<Locale, ByteUnits>> = Object.freeze({
  en: LATIN_BYTE_UNITS,
  es: LATIN_BYTE_UNITS,
  pt: LATIN_BYTE_UNITS,
  de: LATIN_BYTE_UNITS,
  it: LATIN_BYTE_UNITS,
  fr: Object.freeze({ b: 'o', scaled: ['ko', 'Mo', 'Go', 'To'] as const }),
  ru: Object.freeze({ b: 'Б', scaled: ['КБ', 'МБ', 'ГБ', 'ТБ'] as const }),
  ar: Object.freeze({
    b: 'بايت',
    scaled: ['كيلوبايت', 'ميغابايت', 'غيغابايت', 'تيرابايت'] as const,
  }),
  zh: Object.freeze({ b: '字节', scaled: ['KB', 'MB', 'GB', 'TB'] as const }),
});

/**
 * A byte count as the size a sentence states, in the locale's marks and unit symbols.
 *
 * The scale runs the table's full range, B through TB, so a 5.1 GB file and a 5 GB limit compare
 * two sizes in the same unit rather than two integer byte counts. The count is a number the
 * engine reported, so a count the record cannot have carries no text at all. One decimal at
 * most, and none when the value is whole: `0 B`, `999 B`, `2 KB`, `1.4 MB`.
 */
export function formatBytes(bytes: number, locale: Locale): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  const units = BYTE_UNITS[locale];
  let value = bytes;
  let unitIndex = 0;
  while (unitIndex < units.scaled.length && value >= BYTE_BASE) {
    value /= BYTE_BASE;
    unitIndex += 1;
  }
  let rounded = Math.round(value * 10) / 10;
  // Rounding can carry 999.95 into the next unit. Promote that carry before rendering so the
  // reader never sees 1,000 of a unit when the larger unit states the same size more clearly.
  if (rounded >= BYTE_BASE && unitIndex < units.scaled.length) {
    rounded /= BYTE_BASE;
    unitIndex += 1;
  }
  const unit =
    unitIndex === 0
      ? units.b
      : (units.scaled[unitIndex - 1] ?? units.scaled[units.scaled.length - 1]);
  // The quotient is a number this host computes, so the separator is the table's: Spanish and
  // French write `12,5 MB` / `12,5 Mo`, where an English full stop would state a different number.
  const canonical = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  const text = groupCanonicalNumericText(canonical, locale, DEFAULT_DIGIT_POLICY);
  return `${text} ${unit}`;
}

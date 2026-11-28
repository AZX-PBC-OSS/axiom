import { describe, expect, it } from 'vitest';
import { ar, de, enUS, es, fr, it as itLocale, pt, ru } from 'react-day-picker/locale';
import type { Locale as DateFnsLocale } from 'date-fns/locale';
import { tryParsePlainDate } from '@azx-pbc/axiom-runtime';
import {
  LOCALES,
  formatCivilDate,
  formatInstant,
  isCivilDateString,
  isInstantString,
} from '../format/index.js';
import type { InstantString } from '../format/index.js';
import { civilDate } from './format-harness.js';

/**
 * Every locale has one documented order, and no locale prints a bare numeric order.
 *
 * `03/04/2026` is two dates depending on who reads it, so eight languages spell the month and
 * Chinese states `年`/`月`/`日`, which fixes a numeric order without a month name. The table is
 * the contract a host's page and its tests both read.
 */
describe('civil dates', () => {
  it.each([
    ['en', '4 March 2026'],
    ['es', '4 de marzo de 2026'],
    ['fr', '4 mars 2026'],
    ['de', '4. März 2026'],
    ['ru', '4 марта 2026'],
    ['it', '4 marzo 2026'],
    ['zh', '2026年3月4日'],
    ['ar', '4 مارس 2026'],
    ['pt', '4 de março de 2026'],
  ] as const)('%s writes one documented order', (locale, expected) => {
    expect(formatCivilDate(civilDate('2026-03-04'), locale)).toBe(expected);
  });

  it('never prints a numeric order that two readers could read two ways', () => {
    for (const locale of LOCALES) {
      expect(formatCivilDate(civilDate('2026-03-04'), locale)).not.toMatch(
        /^\d{1,4}[./]\d{1,2}[./]\d{1,4}$/u,
      );
    }
  });

  it('pads the year but not the day', () => {
    expect(formatCivilDate(civilDate('0099-01-05'), 'en')).toBe('5 January 0099');
  });

  it('accepts a leap day only in a leap year', () => {
    expect(formatCivilDate(civilDate('2024-02-29'), 'en')).toBe('29 February 2024');
    expect(isCivilDateString('2026-02-29')).toBe(false);
  });

  it('uses the digit policy on the day and the year', () => {
    expect(formatCivilDate(civilDate('2026-03-04'), 'ar', 'arabic-indic')).toBe('٤ مارس ٢٠٢٦');
    expect(formatCivilDate(civilDate('2026-03-04'), 'en', 'arabic-indic')).toBe('٤ March ٢٠٢٦');
  });

  it.each([
    '2026-02-30',
    '2026-13-01',
    '2026-00-10',
    '2026-01-00',
    '2026-3-4',
    '2026-03-04T00:00:00Z',
  ] as const)('refuses %s as a civil date', (text) => {
    expect(isCivilDateString(text)).toBe(false);
  });

  it('refuses a value that is not text', () => {
    expect(isCivilDateString(20260304)).toBe(false);
    expect(isCivilDateString(null)).toBe(false);
  });
});

/**
 * The month word the formatter spells is the one `react-day-picker/locale` carries.
 *
 * The calendar and the readout are two paintings of one table, so a shared language must spell
 * the month the same way in both. Chinese is excluded from the word comparison: its pattern uses
 * the numeral completed by `月`, and the picker paints the table's `三月` caption.
 */
const DAY_PICKER_LOCALES = {
  en: enUS,
  es,
  fr,
  de,
  ru,
  it: itLocale,
  ar,
  pt,
} satisfies Readonly<Record<Exclude<(typeof LOCALES)[number], 'zh'>, DateFnsLocale>>;

const SHARED_LANGUAGES = ['en', 'es', 'fr', 'de', 'ru', 'it', 'ar', 'pt'] as const;

describe('the month word', () => {
  it.each(SHARED_LANGUAGES)('%s matches react-day-picker/locale', (locale) => {
    const word = DAY_PICKER_LOCALES[locale].localize.month(2, {
      width: 'wide',
      context: 'formatting',
    });
    expect(formatCivilDate(civilDate('2026-03-04'), locale)).toContain(word);
  });

  it('keeps the English order day-first', () => {
    expect(formatCivilDate(civilDate('2026-03-04'), 'en')).toBe('4 March 2026');
  });
});

describe('the civil-date doors', () => {
  it.each([
    ['0000-01-01', true],
    ['2024-02-29', true],
    ['2026-03-04', true],
    ['9999-12-31', true],
    ['2026-02-30', false],
    ['2026-13-01', false],
    ['2026-00-10', false],
    ['2026-01-00', false],
    ['2026-3-4', false],
    ['2026-03-04T00:00:00Z', false],
    ['not a date', false],
    ['', false],
  ] as const)('states %s as a civil date: %s', (text, expected) => {
    // The expected answer is stated here, not computed from the same parser: a door that accepted
    // everything, or refused everything, fails on this table rather than agreeing with itself.
    expect(isCivilDateString(text)).toBe(expected);
    expect(tryParsePlainDate(text) !== undefined).toBe(expected);
  });

  it('returns the components rather than throwing for a valid date', () => {
    expect(tryParsePlainDate('2026-03-04')).toEqual({ year: 2026, month: 3, day: 4 });
    expect(tryParsePlainDate('2026-02-30')).toBeUndefined();
    expect(tryParsePlainDate('2026-13-01')).toBeUndefined();
  });
});

function instant(text: string): InstantString {
  if (!isInstantString(text)) throw new Error(`${text} is not a canonical UTC instant`);
  return text;
}

describe('UTC instants', () => {
  it.each([
    ['en', '4 March 2026, 09:30 UTC'],
    ['es', '4 de marzo de 2026, 09:30 UTC'],
    ['fr', '4 mars 2026, 09:30 UTC'],
    ['de', '4. März 2026, 09:30 UTC'],
    ['ru', '4 марта 2026, 09:30 UTC'],
    ['it', '4 marzo 2026, 09:30 UTC'],
    ['zh', '2026年3月4日 09:30 UTC'],
    ['ar', '4 مارس 2026، 09:30 UTC'],
    ['pt', '4 de março de 2026, 09:30 UTC'],
  ] as const)(
    '%s formats a whole-minute UTC instant in its documented date order',
    (locale, expected) => {
      expect(formatInstant(instant('2026-03-04T09:30:00.000Z'), locale)).toBe(expected);
    },
  );

  it('includes seconds when non-zero and honours the digit policy', () => {
    expect(formatInstant(instant('2026-03-04T09:30:45.000Z'), 'de')).toBe(
      '4. März 2026, 09:30:45 UTC',
    );
    expect(formatInstant(instant('2026-03-04T09:30:00.000Z'), 'ar', 'arabic-indic')).toBe(
      '٤ مارس ٢٠٢٦، ٠٩:٣٠ UTC',
    );
  });

  it.each([
    '2026-03-04',
    '2026-02-30T09:30:00.000Z',
    '2026-03-04T24:00:00.000Z',
    '2026-03-04T09:30:00Z',
    'not an instant',
  ] as const)('refuses %s as a canonical UTC instant', (text) => {
    expect(isInstantString(text)).toBe(false);
  });
});

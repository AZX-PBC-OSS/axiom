import { asDecimalString } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';
import type { Locale } from '../format/index.js';
import { LOCALES, formatDecimal, isDecimalString } from '../format/index.js';
import { decimal } from './format-harness.js';

const GROUP_MARKS: Readonly<Record<Locale, string>> = {
  en: ',',
  es: '.',
  fr: '\u202F',
  de: '.',
  ru: '\u00A0',
  it: '.',
  zh: ',',
  ar: ',',
  pt: '.',
};

const DECIMAL_MARKS: Readonly<Record<Locale, string>> = {
  en: '.',
  es: ',',
  fr: ',',
  de: ',',
  ru: ',',
  it: ',',
  zh: '.',
  ar: '.',
  pt: ',',
};

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';

/** Read a displayed number back to canonical text, through the marks the locale printed. */
function parseBack(text: string, locale: Locale): string {
  const western = text.replace(/[٠-٩]/gu, (digit) => {
    const index = ARABIC_INDIC.indexOf(digit);
    return index === -1 ? digit : String(index);
  });
  const ungrouped = western.split(GROUP_MARKS[locale]).join('');
  const canonical = ungrouped.replace(DECIMAL_MARKS[locale], '.');
  return asDecimalString(canonical);
}

/**
 * The locale's grouping and decimal marks, without a host formatting API.
 *
 * The table is the contract: en, zh and ar group with a comma and separate with a full stop;
 * es, de, it and pt group with a full stop and separate with a comma; fr and ru group with a
 * no-break space and separate with a comma. The two spaces are different code points and the
 * tests below pin which one each locale uses.
 */
describe('number grouping and separators', () => {
  it.each([
    ['en', '1,234,567.89'],
    ['es', '1.234.567,89'],
    ['fr', '1\u202F234\u202F567,89'],
    ['de', '1.234.567,89'],
    ['ru', '1\u00A0234\u00A0567,89'],
    ['it', '1.234.567,89'],
    ['zh', '1,234,567.89'],
    ['ar', '1,234,567.89'],
    ['pt', '1.234.567,89'],
  ] as const)('%s groups the integer part with its own marks', (locale, expected) => {
    expect(formatDecimal(decimal('1234567.89'), locale)).toBe(expected);
  });

  it('groups from the right at three digits and leaves a short integer alone', () => {
    expect(formatDecimal(decimal('999'), 'en')).toBe('999');
    expect(formatDecimal(decimal('1000'), 'en')).toBe('1,000');
    expect(formatDecimal(decimal('0'), 'fr')).toBe('0');
  });

  it('holds back a four-digit group where CLDR minimumGroupingDigits is two', () => {
    // Spanish and Italian are the two shipped locales whose CLDR 48 minimumGroupingDigits is 2.
    expect(formatDecimal(decimal('1234.5'), 'es')).toBe('1234,5');
    expect(formatDecimal(decimal('1234.5'), 'it')).toBe('1234,5');
    // Grouping starts at five digits and keeps applying above it.
    expect(formatDecimal(decimal('12345'), 'es')).toBe('12.345');
    expect(formatDecimal(decimal('123456'), 'it')).toBe('123.456');
    // The other seven group a four-digit integer from four.
    expect(formatDecimal(decimal('1234.5'), 'en')).toBe('1,234.5');
    expect(formatDecimal(decimal('1234.5'), 'pt')).toBe('1.234,5');
    expect(formatDecimal(decimal('1234.5'), 'fr')).toBe('1\u202F234,5');
  });

  it('never groups the fraction', () => {
    expect(formatDecimal(decimal('0.123456789'), 'es')).toBe('0,123456789');
    expect(formatDecimal(decimal('1234.5678'), 'en')).toBe('1,234.5678');
  });

  it('keeps the sign outside the groups', () => {
    expect(formatDecimal(decimal('-1234.5'), 'en')).toBe('-1,234.5');
    expect(formatDecimal(decimal('-0.5'), 'de')).toBe('-0,5');
  });

  it('uses U+202F for French and U+00A0 for Russian, never a breaking space', () => {
    expect(formatDecimal(decimal('1234.5'), 'fr')).toBe('1\u202F234,5');
    expect(formatDecimal(decimal('1234.5'), 'ru')).toBe('1\u00A0234,5');
    expect(formatDecimal(decimal('1234.5'), 'fr')).not.toContain(' ');
    expect(formatDecimal(decimal('1234.5'), 'ru')).not.toContain(' ');
  });

  it('keeps Arabic punctuation ASCII and changes only the numerals on request', () => {
    expect(formatDecimal(decimal('1234.5'), 'ar')).toBe('1,234.5');
    expect(formatDecimal(decimal('1234.5'), 'ar', 'arabic-indic')).toBe('١,٢٣٤.٥');
  });

  it('reads an Arabic-Indic display back to the same canonical value', () => {
    const display = formatDecimal(decimal('-1234.5'), 'ar', 'arabic-indic');
    expect(display).toBe('-١,٢٣٤.٥');
    expect(parseBack(display, 'ar')).toBe('-1234.5');
  });

  it('never changes the value when the grouping changes', () => {
    const values = ['0', '0.5', '-0.5', '999', '1000', '1234.5', '-1234567.89', '0.123456789'];
    for (const locale of LOCALES) {
      for (const text of values) {
        const grouped = formatDecimal(decimal(text), locale);
        expect(parseBack(grouped, locale), `${locale} ${text}`).toBe(text);
      }
    }
  });

  it('prints different groups for one value and reads every spelling back to it', () => {
    const text = '1234567.89';
    const outputs = LOCALES.map((locale) => formatDecimal(decimal(text), locale));
    expect(new Set(outputs).size).toBeGreaterThan(1);
    for (const locale of LOCALES) {
      expect(parseBack(formatDecimal(decimal(text), locale), locale)).toBe(text);
    }
  });

  it.each(['0', '1', '1.5', '-1.5', '0.0001', '-0.5', '12345678901234567890.25'] as const)(
    'accepts canonical decimal %s',
    (text) => {
      expect(isDecimalString(text)).toBe(true);
    },
  );

  it.each(['01', '1.50', '1.', '-0', '.5', '+1', '1e3', ' 1', '1,5'] as const)(
    'refuses non-canonical decimal %s',
    (text) => {
      expect(isDecimalString(text)).toBe(false);
    },
  );

  it('refuses a value that is not text', () => {
    expect(isDecimalString(1.5)).toBe(false);
    expect(isDecimalString(null)).toBe(false);
    expect(isDecimalString(undefined)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { DIGIT_POLICIES, toArabicIndicDigits } from '../format/index.js';

/**
 * The numeral mapping is its own function and its own test.
 *
 * The policy is a parameter, not a fact of the locale: the default stays Western for Arabic too,
 * and this mapping is what a host asks for when it wants the Arabic-Indic numerals.
 */
describe('the Arabic-Indic digit mapping', () => {
  it('maps all ten Western digits in order', () => {
    expect(toArabicIndicDigits('0123456789')).toBe('٠١٢٣٤٥٦٧٨٩');
  });

  it('leaves marks, letters and spaces alone', () => {
    expect(toArabicIndicDigits('1,234.50 EUR')).toBe('١,٢٣٤.٥٠ EUR');
  });

  it('is idempotent, because it only reads Western digits', () => {
    expect(toArabicIndicDigits(toArabicIndicDigits('1200'))).toBe('١٢٠٠');
  });

  it('names the two policies the parameter accepts', () => {
    expect(DIGIT_POLICIES).toEqual(['western', 'arabic-indic']);
  });
});

import { assertNever } from '@azx-pbc/axiom-runtime';

/**
 * How a locale writes its numerals.
 *
 * The policy is a parameter rather than a fact of the language: Western digits are the default
 * for every locale, Arabic included, because the chrome and the record must not disagree about
 * what a digit is. A host that wants Arabic-Indic numerals asks for them explicitly.
 */
export const DIGIT_POLICIES = ['western', 'arabic-indic'] as const;

/** The numeral set one formatter writes. */
export type DigitPolicy = (typeof DIGIT_POLICIES)[number];

/** Western digits are the default for every locale, including Arabic. */
export const DEFAULT_DIGIT_POLICY: DigitPolicy = 'western';

/** U+0660..U+0669, indexed by the Western digit each one replaces. */
const ARABIC_INDIC_DIGITS: readonly string[] = Object.freeze([
  '\u0660',
  '\u0661',
  '\u0662',
  '\u0663',
  '\u0664',
  '\u0665',
  '\u0666',
  '\u0667',
  '\u0668',
  '\u0669',
]);

/**
 * The Arabic-Indic spelling of every Western digit in `value`.
 *
 * The mapping is one code point for one code point: separators, signs, letters and spaces are
 * untouched, so a formatted number keeps the locale's punctuation while its numerals change. An
 * Arabic-Indic digit already present is left alone, which makes the function idempotent.
 */
export function toArabicIndicDigits(value: string): string {
  return value.replace(/[0-9]/gu, (digit) => ARABIC_INDIC_DIGITS[Number(digit)] ?? digit);
}

/** The numerals one policy writes, applied to text whose digits are Western. */
export function presentDigits(value: string, policy: DigitPolicy): string {
  switch (policy) {
    case 'western':
      return value;
    case 'arabic-indic':
      return toArabicIndicDigits(value);
    default:
      return assertNever(policy);
  }
}

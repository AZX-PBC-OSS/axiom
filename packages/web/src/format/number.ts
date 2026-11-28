import type { DecimalString } from '@azx-pbc/axiom-runtime';
import { DECIMAL_TEXT_PATTERN } from '@azx-pbc/axiom-runtime';
import { DEFAULT_DIGIT_POLICY, presentDigits } from './digits.js';
import type { DigitPolicy } from './digits.js';
import type { Locale } from './locale.js';

/** The marks one locale prints between digits, and when it starts grouping. */
interface NumberMechanics {
  readonly group: string;
  readonly decimal: string;
  /**
   * CLDR's `minimumGroupingDigits`: the count of digits the integer part must exceed before a
   * separator appears.
   *
   * Spanish and Italian hold back a four-digit integer (`1234`) and group from five (`12.345`).
   * The other seven group from four. The table below is CLDR 48's answer, read through Node
   * 26.13.0's ICU when the marks were authored: en, fr, de, ru, zh, ar and pt state 1; es and it
   * state 2.
   */
  readonly minimumGroupingDigits: 1 | 2;
}

/**
 * The display marks, vendored rather than read from the host.
 *
 * Locale  Group                                Decimal                minimumGroupingDigits
 * en      `,` U+002C                           `.` U+002E             1
 * es      `.` U+002E                           `,` U+002C             2
 * fr      U+202F NARROW NO-BREAK SPACE         `,` U+002C             1
 * de      `.` U+002E                           `,` U+002C             1
 * ru      U+00A0 NO-BREAK SPACE                `,` U+002C             1
 * it      `.` U+002E                           `,` U+002C             2
 * zh      `,` U+002C                           `.` U+002E             1
 * ar      `,` U+002C                           `.` U+002E             1
 * pt      `.` U+002E                           `,` U+002C             1
 *
 * French groups with U+202F because a group must not break across a line and the narrow form is
 * the typographic width French text uses; Russian groups with U+00A0 for the same no-break
 * reason at the ordinary space's width. Arabic keeps the ASCII comma and full stop: the
 * separator and the numeral set are independent choices, and the digit policy is where the
 * numerals change. This is the display table; the buffered input has its own table because it
 * must accept what a reader types rather than what a page prints.
 */
const NUMBER_MECHANICS: Readonly<Record<Locale, NumberMechanics>> = Object.freeze({
  en: { group: ',', decimal: '.', minimumGroupingDigits: 1 },
  es: { group: '.', decimal: ',', minimumGroupingDigits: 2 },
  fr: { group: '\u202F', decimal: ',', minimumGroupingDigits: 1 },
  de: { group: '.', decimal: ',', minimumGroupingDigits: 1 },
  ru: { group: '\u00A0', decimal: ',', minimumGroupingDigits: 1 },
  it: { group: '.', decimal: ',', minimumGroupingDigits: 2 },
  zh: { group: ',', decimal: '.', minimumGroupingDigits: 1 },
  ar: { group: ',', decimal: '.', minimumGroupingDigits: 1 },
  pt: { group: '.', decimal: ',', minimumGroupingDigits: 1 },
});

/**
 * True when `value` is canonical decimal text.
 *
 * The brand is the runtime's own, so a value that passes here is the same value every other
 * package accepts; this module does not mint a second decimal brand. The shape pattern admits
 * `-0` and the canonical language does not, so the one excluded spelling is refused here as
 * the runtime's own constructor refuses it.
 */
export function isDecimalString(value: unknown): value is DecimalString {
  return typeof value === 'string' && value !== '-0' && DECIMAL_TEXT_PATTERN.test(value);
}

/**
 * Groups the integer part of already-canonical numeric text and writes the locale's two marks.
 *
 * The caller owns the brand: `formatDecimal` hands it a `DecimalString`, and the money formatter
 * hands it money text at a declared scale. The function therefore re-validates nothing; it
 * splits on the canonical `.`, groups the whole part from the right and leaves the fraction's
 * digits in the order the value holds them.
 */
export function groupCanonicalNumericText(
  text: string,
  locale: Locale,
  policy: DigitPolicy,
): string {
  const marks = NUMBER_MECHANICS[locale];
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const point = unsigned.indexOf('.');
  const whole = point === -1 ? unsigned : unsigned.slice(0, point);
  const fraction = point === -1 ? '' : unsigned.slice(point + 1);
  const grouped = groupWhole(whole, marks.group, marks.minimumGroupingDigits);
  const sign = negative ? '-' : '';
  const decimal = fraction === '' ? '' : `${marks.decimal}${fraction}`;
  return presentDigits(`${sign}${grouped}${decimal}`, policy);
}

/**
 * A canonical decimal as the locale prints it: `1234.5` is `1,234.5` in `en` and `1234,5` in
 * `es`, which does not group a four-digit integer. The value is the caller's brand, so a
 * non-canonical spelling is unrepresentable here.
 */
export function formatDecimal(
  value: DecimalString,
  locale: Locale,
  policy: DigitPolicy = DEFAULT_DIGIT_POLICY,
): string {
  return groupCanonicalNumericText(value, locale, policy);
}

/**
 * A digit run grouped from the right once it is long enough for the locale to warrant a separator.
 *
 * CLDR's `minimumGroupingDigits` is the threshold: a locale with 2 leaves a four-digit integer
 * ungrouped and starts at five. The fraction never reaches this function.
 */
function groupWhole(digits: string, mark: string, minimumGroupingDigits: 1 | 2): string {
  if (digits.length < 3 + minimumGroupingDigits) return digits;
  let grouped = '';
  for (let end = digits.length; end > 0; end -= 3) {
    const start = Math.max(0, end - 3);
    const chunk = digits.slice(start, end);
    grouped = grouped === '' ? chunk : `${chunk}${mark}${grouped}`;
  }
  return grouped;
}

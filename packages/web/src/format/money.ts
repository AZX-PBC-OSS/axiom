import { CURRENCY_CODE_PATTERN } from '@azx-pbc/axiom-runtime';
import { DEFAULT_DIGIT_POLICY } from './digits.js';
import type { DigitPolicy } from './digits.js';
import type { Locale } from './locale.js';
import { groupCanonicalNumericText } from './number.js';

declare const canonicalMoneyTextBrand: unique symbol;

/**
 * Money text at a declared scale: the `.`-separated amount the existing buffer prints, such as
 * `1200.00` or `-0.50`.
 *
 * It is deliberately not canonical decimal text: a scale of two legitimately keeps two trailing
 * zeros, and the amount is still exact because the declaration, not the spelling, states the
 * scale.
 */
export type CanonicalMoneyText = string & {
  readonly [canonicalMoneyTextBrand]: 'CanonicalMoneyText';
};

const CANONICAL_MONEY_TEXT_PATTERN: RegExp = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]{1,6})?$/;

/**
 * True when `value` is the `.`-separated money text a declared scale produces.
 *
 * The wire allows a scale of `0..6`, so one to six fraction digits is the bound. Negative zero
 * is refused for the same reason the wire refuses `-0`: two spellings of zero would be two
 * amounts to a reader and one amount to the record.
 */
export function isCanonicalMoneyText(value: unknown): value is CanonicalMoneyText {
  if (typeof value !== 'string' || !CANONICAL_MONEY_TEXT_PATTERN.test(value)) return false;
  return !value.startsWith('-') || /[1-9]/u.test(value);
}

declare const currencyCodeBrand: unique symbol;

/** An ISO 4217-shaped currency code: three upper-case ASCII letters. */
export type CurrencyCode = string & { readonly [currencyCodeBrand]: 'CurrencyCode' };

/** True when `value` is three upper-case ASCII letters. */
export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && CURRENCY_CODE_PATTERN.test(value);
}

/**
 * One amount as the chrome prints it, with the currency it is denominated in.
 *
 * `amount` carries the locale's grouping and decimal marks and no currency mark at all. The copy
 * layer owns placement, so this function cannot invent a symbol before or after the digits; it
 * returns the currency code beside the amount so the layer that writes the sentence has both.
 */
export interface MoneyDisplay {
  readonly amount: string;
  readonly currency: CurrencyCode;
}

/**
 * The money display for one amount, locale and currency.
 *
 * The digits, sign and scale are the caller's canonical text unchanged; only the integer part is
 * grouped and only the two marks are localised. CLDR's `minimumGroupingDigits` applies: Spanish
 * prints a four-digit amount as `1234,00` and a five-digit one as `12.345,00`, while German
 * prints `1.234,00` at four. The currency is passed through, not printed, because placement
 * belongs to the copy layer.
 */
export function formatMoney(
  amount: CanonicalMoneyText,
  locale: Locale,
  currency: CurrencyCode,
  policy: DigitPolicy = DEFAULT_DIGIT_POLICY,
): MoneyDisplay {
  return {
    amount: groupCanonicalNumericText(amount, locale, policy),
    currency,
  };
}

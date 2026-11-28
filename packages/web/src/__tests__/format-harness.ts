import { asDecimalString } from '@azx-pbc/axiom-runtime';
import type { DecimalString } from '@azx-pbc/axiom-runtime';
import { isCanonicalMoneyText, isCivilDateString, isCurrencyCode } from '../format/index.js';
import type { CanonicalMoneyText, CivilDateString, CurrencyCode } from '../format/index.js';

/** Canonical decimal text for a test case; a bad fixture is a test bug, so it may throw. */
export function decimal(value: string): DecimalString {
  return asDecimalString(value);
}

/** Money text at a declared scale for a test case. */
export function moneyText(value: string): CanonicalMoneyText {
  if (!isCanonicalMoneyText(value)) throw new Error(`not canonical money text: ${value}`);
  return value;
}

/** An ISO-shaped currency code for a test case. */
export function currencyCode(value: string): CurrencyCode {
  if (!isCurrencyCode(value)) throw new Error(`not a currency code: ${value}`);
  return value;
}

/** A civil date for a test case. */
export function civilDate(value: string): CivilDateString {
  if (!isCivilDateString(value)) throw new Error(`not a civil date: ${value}`);
  return value;
}

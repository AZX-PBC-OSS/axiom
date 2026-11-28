import { AxiomError } from '../model/errors.js';
import type { DecimalString, MoneyValue, RoundingMode } from '../model/types.js';
import { CURRENCY_CODE_PATTERN, INTEGER_TEXT_PATTERN } from '../model/types.js';
import { isRecord } from '../model/guards.js';
import { asDecimalString, roundDecimal } from './decimal.js';

const MAX_SCALE = 6;

/**
 * Reads a money value from untrusted input. A money value is the
 * object `{ minor, currency, scale }` and nothing else: a JSON number here would be
 * a float inside a canonical value, so it is refused rather than coerced.
 */
export function toMoneyValue(value: unknown, path = ''): MoneyValue {
  if (!isRecord(value)) {
    throw new AxiomError('ENGINE_ERROR', 'money must be an object', path);
  }
  const keys = Object.keys(value).sort();
  if (keys.length !== 3 || keys.join(',') !== 'currency,minor,scale') {
    throw new AxiomError(
      'ENGINE_ERROR',
      'money must declare exactly minor, currency and scale',
      path,
    );
  }
  const { minor, currency, scale } = value;
  if (typeof minor !== 'string' || !INTEGER_TEXT_PATTERN.test(minor)) {
    throw new AxiomError('ENGINE_ERROR', 'money minor must be a canonical integer string', path);
  }
  if (typeof currency !== 'string' || !CURRENCY_CODE_PATTERN.test(currency)) {
    throw new AxiomError('ENGINE_ERROR', 'money currency must be three upper-case letters', path);
  }
  if (typeof scale !== 'number' || !Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) {
    throw new AxiomError('ENGINE_ERROR', `money scale must be an integer 0..${MAX_SCALE}`, path);
  }
  // `-0` is the integer zero with a spelling canonical JSON refuses, so it is normalised
  // rather than carried into a value that must hash.
  return { minor, currency, scale: Object.is(scale, -0) ? 0 : scale };
}

/**
 * `money_minor`: the minor-unit amount as an exact decimal.
 * All money arithmetic happens on this value, never on the amount as a whole.
 */
export function moneyMinor(money: MoneyValue, path = ''): DecimalString {
  const value = toMoneyValue(money, path);
  return asDecimalString(value.minor, path);
}

/**
 * `money_from_minor`: the only conversion from a decimal to money.
 * The rounding mode is required, so an amount is never rounded by a hidden default.
 */
export function moneyFromMinor(
  minor: DecimalString,
  currency: string,
  scale: number,
  mode: RoundingMode,
  path = '',
): MoneyValue {
  if (!CURRENCY_CODE_PATTERN.test(currency)) {
    throw new AxiomError('ENGINE_ERROR', 'money currency must be three upper-case letters', path);
  }
  if (!Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) {
    throw new AxiomError('ENGINE_ERROR', `money scale must be an integer 0..${MAX_SCALE}`, path);
  }
  return {
    minor: roundDecimal(minor, 0, mode, path),
    currency,
    scale: Object.is(scale, -0) ? 0 : scale,
  };
}

function assertSameMoney(a: MoneyValue, b: MoneyValue, path: string): void {
  if (a.currency !== b.currency || a.scale !== b.scale) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `money operands differ in currency or scale: ${a.currency}/${String(a.scale)} and ${b.currency}/${String(b.scale)}`,
      path,
    );
  }
}

/** A canonical integer string from an exact integer. Zero is never negative. */
function minorText(units: bigint): DecimalString {
  return asDecimalString(units === 0n ? '0' : units.toString());
}

/** Adds or subtracts two money values in minor units once both are known to match. */
function combineMoney(a: MoneyValue, b: MoneyValue, subtract: boolean, path: string): MoneyValue {
  const left = toMoneyValue(a, path);
  const right = toMoneyValue(b, path);
  assertSameMoney(left, right, path);
  // A minor amount is an exact integer, so the arithmetic is integer arithmetic. Routing it
  // through the decimal budget refused a long minor the wire accepted.
  const units = subtract
    ? BigInt(left.minor) - BigInt(right.minor)
    : BigInt(left.minor) + BigInt(right.minor);
  return {
    minor: minorText(units),
    currency: left.currency,
    scale: left.scale,
  } satisfies MoneyValue;
}

/**
 * `money` ordering: matching currency and scale, exact integer comparison of the minor amounts.
 * Currency and scale are part of the value, so money that spells the same amount differently
 * never compares at all rather than being coerced.
 */
export function compareMoney(a: MoneyValue, b: MoneyValue, path = ''): number {
  const left = toMoneyValue(a, path);
  const right = toMoneyValue(b, path);
  assertSameMoney(left, right, path);
  const leftMinor = BigInt(left.minor);
  const rightMinor = BigInt(right.minor);
  return leftMinor < rightMinor ? -1 : leftMinor > rightMinor ? 1 : 0;
}

/**
 * The canonical display text of an amount: its minor units placed at its declared scale,
 * with no currency symbol, grouping or trailing zeros beyond the scale.
 *
 * This is the one formatter: `to_string(money)` and the React binding's `renderValueText`
 * both read it, so an amount a rule composes into a message and the amount a control shows
 * are spelled identically. A currency symbol is the host's decision, so the text carries
 * none; `money_currency` names the code when the text needs it.
 */
export function moneyAmountText(minor: string, scale: number): string | undefined {
  if (minor === '-0' || !INTEGER_TEXT_PATTERN.test(minor)) return undefined;
  if (!Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) return undefined;
  const sign = minor.startsWith('-') ? '-' : '';
  const digits = sign === '' ? minor : minor.slice(1);
  if (scale === 0) return `${sign}${digits}`;
  const padded = digits.padStart(scale + 1, '0');
  const whole = padded.slice(0, padded.length - scale);
  const fraction = padded.slice(padded.length - scale);
  return `${sign}${whole}.${fraction}`;
}

/** The exact minor-unit sum `+` and `sum` fold: matching currency and scale. */
export function moneyAdd(a: MoneyValue, b: MoneyValue, path = ''): MoneyValue {
  return combineMoney(a, b, false, path);
}

/** The exact minor-unit difference `-` folds: matching currency and scale. */
export function moneySub(a: MoneyValue, b: MoneyValue, path = ''): MoneyValue {
  return combineMoney(a, b, true, path);
}

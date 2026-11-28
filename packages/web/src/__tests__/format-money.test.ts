import { describe, expect, it } from 'vitest';
import { formatMoney, isCanonicalMoneyText, isCurrencyCode } from '../format/index.js';
import { currencyCode, moneyText } from './format-harness.js';

/**
 * Money display is a pure function of the amount, the locale and the currency code.
 *
 * The canonical money text is the `.`-separated amount a declared scale already prints. The
 * formatter adds the locale's grouping and decimal marks and nothing else: no symbol, no code,
 * and no placement, because the copy layer owns the sentence the amount appears in.
 */
describe('money display', () => {
  it.each([
    ['en', '1,200.00'],
    ['es', '1200,00'],
    ['fr', '1\u202F200,00'],
    ['de', '1.200,00'],
    ['ru', '1\u00A0200,00'],
    ['it', '1200,00'],
    ['zh', '1,200.00'],
    ['ar', '1,200.00'],
    ['pt', '1.200,00'],
  ] as const)('%s groups the amount and keeps the currency beside it', (locale, expected) => {
    const display = formatMoney(moneyText('1200.00'), locale, currencyCode('EUR'));
    expect(display.amount).toBe(expected);
    expect(display.currency).toBe('EUR');
  });

  it('groups five digits even where four are held back', () => {
    expect(formatMoney(moneyText('12345.00'), 'es', currencyCode('EUR')).amount).toBe('12.345,00');
    expect(formatMoney(moneyText('123456.00'), 'it', currencyCode('EUR')).amount).toBe(
      '123.456,00',
    );
  });

  it('adds no currency mark of its own', () => {
    const display = formatMoney(moneyText('1200.00'), 'es', currencyCode('EUR'));
    expect(display.amount).not.toContain('€');
    expect(display.amount).not.toContain('EUR');
  });

  it('keeps a scale of zero and a six-digit fraction exact', () => {
    expect(formatMoney(moneyText('1200'), 'es', currencyCode('EUR')).amount).toBe('1200');
    expect(formatMoney(moneyText('1234.123456'), 'es', currencyCode('EUR')).amount).toBe(
      '1234,123456',
    );
    expect(formatMoney(moneyText('12345.123456'), 'es', currencyCode('EUR')).amount).toBe(
      '12.345,123456',
    );
  });

  it('never groups the fraction', () => {
    expect(formatMoney(moneyText('0.123456'), 'en', currencyCode('USD')).amount).toBe('0.123456');
  });

  it('keeps the sign outside the groups', () => {
    expect(formatMoney(moneyText('-1234.50'), 'en', currencyCode('USD')).amount).toBe('-1,234.50');
  });

  it('uses the digit policy on the amount', () => {
    const display = formatMoney(moneyText('1200.00'), 'ar', currencyCode('AED'), 'arabic-indic');
    expect(display.amount).toBe('١,٢٠٠.٠٠');
  });

  it.each(['0', '0.00', '1200', '1200.00', '-0.50', '123456.123456'] as const)(
    'accepts canonical money text %s',
    (text) => {
      expect(isCanonicalMoneyText(text)).toBe(true);
    },
  );

  it.each(['01.00', '1.2.3', '-0.00', '.50', '1.', '1.2345678', '+1.00', '1,00', '-0'] as const)(
    'refuses non-canonical money text %s',
    (text) => {
      expect(isCanonicalMoneyText(text)).toBe(false);
    },
  );

  it('refuses a value that is not money text', () => {
    expect(isCanonicalMoneyText(12)).toBe(false);
    expect(isCanonicalMoneyText(null)).toBe(false);
  });

  it.each(['USD', 'EUR', 'AED', 'CHF'] as const)('accepts currency code %s', (code) => {
    expect(isCurrencyCode(code)).toBe(true);
  });

  it.each(['usd', 'EURO', 'EU', '€', 'EU1'] as const)('refuses currency code %s', (code) => {
    expect(isCurrencyCode(code)).toBe(false);
  });
});

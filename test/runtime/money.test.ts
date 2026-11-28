import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import {
  asDecimalString,
  compareMoney,
  evaluateExpr,
  moneyAdd,
  moneyFromMinor,
  moneyMinor,
  moneySub,
  roundDecimal,
  sameWireValue,
  toMoneyValue,
} from '@azx-pbc/axiom-runtime';
import type { MoneyValue, RoundingMode } from '@azx-pbc/axiom-runtime';

const AUD_2: MoneyValue = { minor: '1050', currency: 'AUD', scale: 2 };

describe('money_minor', () => {
  it('returns the minor amount as an exact decimal', () => {
    expect(moneyMinor(AUD_2)).toBe('1050');
    expect(moneyMinor({ minor: '-250', currency: 'AUD', scale: 2 })).toBe('-250');
  });
});

describe('money_from_minor', () => {
  it('converts with an explicit rounding mode', () => {
    expect(moneyFromMinor(asDecimalString('1050'), 'AUD', 2, 'half_up')).toEqual({
      minor: '1050',
      currency: 'AUD',
      scale: 2,
    });
  });

  it('normalises a negative-zero amount to zero', () => {
    expect(moneyFromMinor(asDecimalString('-0.2'), 'AUD', 2, 'ceiling').minor).toBe('0');
    expect(moneyFromMinor(asDecimalString('-0.2'), 'AUD', 2, 'half_up').minor).toBe('0');
  });

  it('rounds a percentage amount to the nearest minor unit, ties to even', () => {
    // 1050 minor at 5 basis points of a percent: 52.5 minor units exactly.
    expect(moneyFromMinor(asDecimalString('52.5'), 'AUD', 2, 'half_up').minor).toBe('53');
    expect(moneyFromMinor(asDecimalString('52.5'), 'AUD', 2, 'half_even').minor).toBe('52');
    expect(moneyFromMinor(asDecimalString('52.4'), 'AUD', 2, 'ceiling').minor).toBe('53');
  });

  it('refuses a currency or scale outside the model', () => {
    expect(() => moneyFromMinor(asDecimalString('1'), 'aud', 2, 'half_up')).toThrow(/currency/);
    expect(() => moneyFromMinor(asDecimalString('1'), 'AUD', 7, 'half_up')).toThrow(/scale/);
    // Both sides of the range and both non-integer spellings, so each clause of the guard is
    // load-bearing rather than the upper bound alone.
    expect(() => moneyFromMinor(asDecimalString('1'), 'AUD', -1, 'half_up')).toThrow(/scale/);
    expect(() => moneyFromMinor(asDecimalString('1'), 'AUD', 2.5, 'half_up')).toThrow(/scale/);
    // `-0` is a scale the wire cannot spell; it normalises rather than travelling as negative
    // zero, which canonical JSON refuses.
    expect(Object.is(moneyFromMinor(asDecimalString('1'), 'AUD', -0, 'half_up').scale, -0)).toBe(
      false,
    );
  });
});

describe('rounding modes', () => {
  const cases: readonly (readonly [string, number, RoundingMode, string])[] = [
    ['2.5', 0, 'up', '3'],
    ['2.5', 0, 'down', '2'],
    ['2.5', 0, 'ceiling', '3'],
    ['2.5', 0, 'floor', '2'],
    ['2.5', 0, 'half_up', '3'],
    ['2.5', 0, 'half_even', '2'],
    ['-2.5', 0, 'up', '-3'],
    ['-2.5', 0, 'down', '-2'],
    ['-2.5', 0, 'ceiling', '-2'],
    ['-2.5', 0, 'floor', '-3'],
    ['-2.5', 0, 'half_up', '-3'],
    ['-2.5', 0, 'half_even', '-2'],
    ['1.005', 2, 'half_up', '1.01'],
    ['1.005', 2, 'half_even', '1'],
    ['13.125', 0, 'half_up', '13'],
    ['13.125', 0, 'ceiling', '14'],
  ];

  it.each(cases)('rounds %s at scale %i with %s to %s', (value, scale, mode, expected) => {
    expect(roundDecimal(asDecimalString(value), scale, mode)).toBe(expected);
  });

  it('refuses a scale outside the budget', () => {
    expect(() => roundDecimal(asDecimalString('1.5'), 35, 'half_up')).toThrow(/scale/);
    expect(() => roundDecimal(asDecimalString('1.5'), -1, 'half_up')).toThrow(/scale/);
  });
});

describe('money arithmetic', () => {
  it('adds and subtracts exactly in minor units', () => {
    expect(moneyAdd(AUD_2, { minor: '250', currency: 'AUD', scale: 2 })).toEqual({
      minor: '1300',
      currency: 'AUD',
      scale: 2,
    });
    expect(moneySub(AUD_2, { minor: '250', currency: 'AUD', scale: 2 })).toEqual({
      minor: '800',
      currency: 'AUD',
      scale: 2,
    });
    expect(moneySub({ minor: '0', currency: 'AUD', scale: 2 }, AUD_2)).toEqual({
      minor: '-1050',
      currency: 'AUD',
      scale: 2,
    });
  });

  it('never produces negative zero', () => {
    expect(
      moneyAdd(
        { minor: '0', currency: 'AUD', scale: 2 },
        { minor: '0', currency: 'AUD', scale: 2 },
      ),
    ).toEqual({ minor: '0', currency: 'AUD', scale: 2 });
    expect(moneySub(AUD_2, AUD_2)).toEqual({ minor: '0', currency: 'AUD', scale: 2 });
  });

  it('refuses operands that differ in currency or scale', () => {
    expect(() => moneyAdd(AUD_2, { minor: '250', currency: 'USD', scale: 2 })).toThrow(
      /currency or scale/,
    );
    expect(() => moneySub(AUD_2, { minor: '250', currency: 'AUD', scale: 0 })).toThrow(
      /currency or scale/,
    );
  });
});

/**
 * A minor amount is a canonical *integer* string, so its arithmetic is integer arithmetic.
 * Routing it through the decimal budget refused a long amount the wire accepted, and the
 * currency/scale check is what keeps two different amounts from being compared at all.
 */
describe('money minor arithmetic is integer-exact', () => {
  const LONG = '9'.repeat(40);
  const NEXT = `1${'0'.repeat(40)}`;
  const long: MoneyValue = { minor: LONG, currency: 'AUD', scale: 2 };
  const next: MoneyValue = { minor: NEXT, currency: 'AUD', scale: 2 };

  function evaluateMoney(expression: string): unknown {
    const compiled = compileExpr(expression, {});
    if (!compiled.ok) throw new Error(compiled.diagnostics[0]?.detail);
    const evaluated = evaluateExpr(compiled.expression, { values: {} }, {});
    return evaluated.kind === 'value' || evaluated.kind === 'outcome' ? evaluated.value : evaluated;
  }

  function moneyExpression(op: string, left: string, right: string): string {
    return `money { "minor": "${left}", "currency": "AUD", "scale": 2 } ${op} money { "minor": "${right}", "currency": "AUD", "scale": 2 }`;
  }

  it('compares long minors exactly', () => {
    expect(compareMoney(long, { ...long })).toBe(0);
    expect(compareMoney(long, next)).toBe(-1);
    expect(compareMoney(next, long)).toBe(1);
  });

  it('orders and equates long money through the expression operators', () => {
    expect(evaluateMoney(moneyExpression('==', LONG, LONG))).toBe(true);
    expect(evaluateMoney(moneyExpression('==', LONG, NEXT))).toBe(false);
    expect(evaluateMoney(moneyExpression('<', LONG, NEXT))).toBe(true);
    expect(evaluateMoney(moneyExpression('>', LONG, NEXT))).toBe(false);
  });

  it('adds long minors exactly', () => {
    expect(moneyAdd(long, { minor: '1', currency: 'AUD', scale: 2 })).toEqual(next);
    expect(moneySub(next, { minor: '1', currency: 'AUD', scale: 2 })).toEqual(long);
  });

  it('sums long minors exactly', () => {
    expect(
      evaluateMoney(
        `sum([money { "minor": "${LONG}", "currency": "AUD", "scale": 2 }, money { "minor": "1", "currency": "AUD", "scale": 2 }, money { "minor": "1", "currency": "AUD", "scale": 2 }])`,
      ),
    ).toEqual({ minor: `1${'0'.repeat(39)}1`, currency: 'AUD', scale: 2 });
  });

  it('keeps money that spells one amount differently structurally unequal', () => {
    // `1000` at scale 2 and `10` at scale 1 are not the same money: scale is part of the value.
    expect(
      sameWireValue(
        { minor: '1000', currency: 'AUD', scale: 2 },
        { minor: '10', currency: 'AUD', scale: 1 },
      ),
    ).toBe(false);
  });

  it('still refuses a long minor across currencies or scales', () => {
    expect(() => compareMoney(long, { minor: LONG, currency: 'NZD', scale: 2 })).toThrow(
      /currency or scale/,
    );
    expect(() => moneyAdd(long, { minor: LONG, currency: 'AUD', scale: 0 })).toThrow(
      /currency or scale/,
    );
  });
});

describe('money wire reads', () => {
  it('accepts the canonical shape', () => {
    expect(toMoneyValue({ minor: '1050', currency: 'AUD', scale: 2 })).toEqual(AUD_2);
  });

  it('refuses a float, an extra member, a bad currency and a bad scale', () => {
    expect(() => toMoneyValue({ minor: 10.5, currency: 'AUD', scale: 2 })).toThrow(/minor/);
    expect(() => toMoneyValue({ minor: '1050', currency: 'AUD', scale: 2, extra: true })).toThrow(
      /exactly/,
    );
    expect(() => toMoneyValue({ minor: '1050', currency: 'AU', scale: 2 })).toThrow(/currency/);
    expect(() => toMoneyValue({ minor: '1050', currency: 'AUD', scale: 2.5 })).toThrow(/scale/);
    expect(() => toMoneyValue('1050')).toThrow(/object/);
  });
});

describe('canonical decimal text', () => {
  it('refuses a non-canonical spelling rather than normalising it', () => {
    for (const text of ['1.50', '01', '-0', '1.', '.5', '1e3', '']) {
      expect(() => asDecimalString(text), text).toThrow(/canonical decimal/);
    }
  });

  it('accepts canonical spellings', () => {
    for (const text of ['0', '-0.5', '1.5', '1050', '-250']) {
      expect(asDecimalString(text)).toBe(text);
    }
  });
});

describe('money wire boundaries', () => {
  it.each([
    ['-0', /canonical integer/],
    ['007', /canonical integer/],
    ['1e3', /canonical integer/],
    ['1.5', /canonical integer/],
  ])('refuses a minor amount spelled %s', (minor) => {
    expect(() => toMoneyValue({ minor, currency: 'AUD', scale: 2 })).toThrow(/canonical integer/);
  });

  it('accepts scale 0 and 6 and refuses -1 and 7', () => {
    expect(toMoneyValue({ minor: '1', currency: 'AUD', scale: 0 })).toEqual({
      minor: '1',
      currency: 'AUD',
      scale: 0,
    });
    expect(toMoneyValue({ minor: '1', currency: 'AUD', scale: 6 }).scale).toBe(6);
    expect(Object.is(toMoneyValue({ minor: '1', currency: 'AUD', scale: -0 }).scale, -0)).toBe(
      false,
    );
    expect(() => toMoneyValue({ minor: '1', currency: 'AUD', scale: -1 })).toThrow(/scale/);
    expect(() => toMoneyValue({ minor: '1', currency: 'AUD', scale: 7 })).toThrow(/scale/);
  });

  it('refuses a missing member and an array', () => {
    expect(() => toMoneyValue({ minor: '1', currency: 'AUD' })).toThrow(
      /exactly minor, currency and scale/,
    );
    expect(() => toMoneyValue(['1', 'AUD', 2])).toThrow(/must be an object/);
  });
});

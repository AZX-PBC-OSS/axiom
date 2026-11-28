import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  asDecimalString,
  evaluate,
  moneyAdd,
  moneyFromMinor,
  moneySub,
  moneyAmountText,
  roundDecimal,
  subtractDecimalTexts,
  sumDecimalTexts,
} from '@azx-pbc/axiom-runtime';
import type { DecimalString, MoneyValue, RoundingMode } from '@azx-pbc/axiom-runtime';
import { propertyOptions } from '../support/property.js';

/**
 * Exact money and decimal arithmetic.
 *
 * Money is an exact minor-unit integer with its currency and scale in the value, so addition and
 * subtraction are associative over one currency and scale and a mixed pair is refused rather than
 * coerced. The one place an amount is rounded — `money_from_minor` — takes the mode explicitly,
 * so no total loses a digit to a hidden default. The properties below never compare the
 * implementation to itself: each states an algebraic fact of the domain.
 */

function decimalOf(whole: number, fraction: number): DecimalString {
  const sign = whole < 0 ? '-' : '';
  const digits = String(fraction).padStart(6, '0').replace(/0+$/u, '');
  const magnitude = Math.abs(whole);
  const text =
    digits === '' ? `${sign}${String(magnitude)}` : `${sign}${String(magnitude)}.${digits}`;
  return asDecimalString(text === '-0' ? '0' : text);
}

const DECIMAL = fc
  .tuple(fc.integer({ min: -10_000, max: 10_000 }), fc.integer({ min: 0, max: 999_999 }))
  .map(([whole, fraction]) => decimalOf(whole, fraction));

const MONEY: fc.Arbitrary<MoneyValue> = fc
  .record({
    minor: fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }),
    currency: fc.constantFrom('AUD', 'NZD', 'USD'),
    scale: fc.integer({ min: 0, max: 6 }),
  })
  .map(({ minor, currency, scale }) => ({
    minor: minor === 0 ? '0' : String(minor),
    currency,
    scale,
  }));

/** One money amount in a stated currency and scale, so three operands share one domain. */
function moneyIn(currency: string, scale: number): fc.Arbitrary<MoneyValue> {
  return fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }).map((minor) => ({
    minor: minor === 0 ? '0' : String(minor),
    currency,
    scale,
  }));
}

/** Three amounts of one currency and scale: the only domain `+` and `-` are defined over. */
const MONEY_TRIPLE = fc
  .record({ currency: fc.constantFrom('AUD', 'NZD', 'USD'), scale: fc.integer({ min: 0, max: 6 }) })
  .chain(({ currency, scale }) =>
    fc.tuple(moneyIn(currency, scale), moneyIn(currency, scale), moneyIn(currency, scale)),
  );

const ROUNDING: readonly RoundingMode[] = [
  'up',
  'down',
  'ceiling',
  'floor',
  'half_up',
  'half_even',
];

describe('decimal arithmetic is exact and associative', () => {
  it('adds without gaining or losing a fraction digit', () => {
    fc.assert(
      fc.property(DECIMAL, DECIMAL, DECIMAL, (a, b, c) => {
        expect(sumDecimalTexts([a, b, c])).toBe(sumDecimalTexts([sumDecimalTexts([a, b]), c]));
        expect(sumDecimalTexts([a, b, c])).toBe(sumDecimalTexts([a, sumDecimalTexts([b, c])]));
        expect(subtractDecimalTexts(subtractDecimalTexts(a, b), c)).toBe(
          subtractDecimalTexts(a, sumDecimalTexts([b, c])),
        );
      }),
      propertyOptions(),
    );
  });

  it('states zero for the empty sum', () => {
    expect(sumDecimalTexts([])).toBe('0');
  });
});

describe('money arithmetic is exact over one currency and scale', () => {
  it('is associative under addition and consistent with subtraction', () => {
    fc.assert(
      fc.property(MONEY_TRIPLE, ([a, b, c]) => {
        expect(moneyAdd(moneyAdd(a, b), c)).toEqual(moneyAdd(a, moneyAdd(b, c)));
        expect(moneySub(moneySub(a, b), c)).toEqual(moneySub(a, moneyAdd(b, c)));
        // The currency and the scale are part of the value, not a formatting choice.
        expect(moneyAdd(a, b).currency).toBe(a.currency);
        expect(moneyAdd(a, b).scale).toBe(a.scale);
      }),
      propertyOptions(),
    );
  });

  it('refuses a mixed currency or a mixed scale instead of coercing one to the other', () => {
    fc.assert(
      fc.property(MONEY, fc.constantFrom('currency' as const, 'scale' as const), (a, change) => {
        const other: MoneyValue =
          change === 'currency'
            ? { ...a, currency: a.currency === 'AUD' ? 'NZD' : 'AUD' }
            : { ...a, scale: a.scale === 6 ? 5 : a.scale + 1 };
        expect(() => moneyAdd(a, other)).toThrow(AxiomError);
        expect(() => moneySub(a, other)).toThrow(AxiomError);
      }),
      propertyOptions(),
    );
  });

  it('keeps the declared scale through the one money constructor', () => {
    fc.assert(
      fc.property(MONEY, fc.constantFrom(...ROUNDING), (amount, mode) => {
        const built = moneyFromMinor(
          asDecimalString(amount.minor),
          amount.currency,
          amount.scale,
          mode,
        );
        expect(built).toEqual(amount);
        const text = moneyAmountText(amount.minor, amount.scale);
        expect(text).toBeDefined();
        if (amount.scale === 0) {
          expect(text).toBe(amount.minor);
        } else {
          // The fraction is rendered at exactly the declared scale, trailing zeros included:
          // a total cannot silently lose its scale on the way to a submission.
          expect(text?.split('.')[1]?.length).toBe(amount.scale);
        }
      }),
      propertyOptions(),
    );
  });

  it('rounds to the declared scale idempotently', () => {
    fc.assert(
      fc.property(
        MONEY,
        fc.constantFrom(0, 1, 2, 3),
        fc.constantFrom(...ROUNDING),
        (amount, scale, mode) => {
          const once = roundDecimal(asDecimalString(amount.minor), scale, mode);
          expect(roundDecimal(once, scale, mode)).toBe(once);
        },
      ),
      propertyOptions(),
    );
  });
});

/**
 * The evaluator's `sum` over a declared array.
 *
 * `moneyAdd` is one fold; `sum` is the language's aggregate and has its own empty-list answer
 * (numeric `0`, money undecided because money names no currency to total into) and its own
 * mixed-domain refusal. The expected total is computed by the test from integer units, not by
 * asking `sum` what it computed.
 */

const SUM_SOURCE = compile(
  JSON.stringify({
    schemaId: 'property_money_sum',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_money',
        primitive: 'array',
        items: { primitive: 'money', currency: 'AUD', scale: 2 },
        control: 'tags',
        rowKey: { mode: 'assigned' },
      },
      { fieldId: 'f_money_total', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
      {
        fieldId: 'f_dec',
        primitive: 'array',
        items: { primitive: 'decimal' },
        control: 'tags',
        rowKey: { mode: 'assigned' },
      },
      { fieldId: 'f_dec_total', primitive: 'decimal', control: 'decimal' },
    ],
    rules: [
      {
        ruleId: 'r_money_sum',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_money_total',
        evaluateOn: 'client',
        expr: { kind: 'call', op: 'sum', args: [{ kind: 'path', path: 'f_money' }] },
      },
      {
        ruleId: 'r_dec_sum',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_dec_total',
        evaluateOn: 'client',
        expr: { kind: 'call', op: 'sum', args: [{ kind: 'path', path: 'f_dec' }] },
      },
    ],
  }),
);
if (!SUM_SOURCE.ok) throw new Error('the sum fixture did not compile');
const SUM_SCHEMA = SUM_SOURCE.schema;

/** Six fractional digits, the most a generated decimal carries, as the model's fixed scale. */
const MODEL_SCALE = 6;

function modelUnits(text: DecimalString): bigint {
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const [whole = '0', fraction = ''] = unsigned.split('.');
  const units = BigInt(`${whole}${fraction.padEnd(MODEL_SCALE, '0')}`);
  return negative ? -units : units;
}

function modelText(units: bigint): string {
  if (units === 0n) return '0';
  const negative = units < 0n;
  const magnitude = (negative ? -units : units).toString().padStart(MODEL_SCALE + 1, '0');
  const whole = magnitude.slice(0, magnitude.length - MODEL_SCALE);
  const fraction = magnitude.slice(magnitude.length - MODEL_SCALE).replace(/0+$/u, '');
  const text = fraction === '' ? whole : `${whole}.${fraction}`;
  return negative ? `-${text}` : text;
}

const DECIMAL_LIST = fc.array(DECIMAL, { maxLength: 5 });
const MONEY_LIST = fc.array(
  fc.integer({ min: -10_000, max: 10_000 }).map(
    (minor): MoneyValue => ({
      minor: minor === 0 ? '0' : String(minor),
      currency: 'AUD',
      scale: 2,
    }),
  ),
  { maxLength: 5 },
);

function ruleOf(report: ReturnType<typeof evaluate>, ruleId: string) {
  const result = report.rules.find((entry) => entry.ruleId === ruleId);
  if (result === undefined) throw new Error(`the report has no ${ruleId}`);
  return result;
}

describe('sum over a declared array', () => {
  it('totals one currency and scale exactly, and states the documented empty answer', () => {
    fc.assert(
      fc.property(MONEY_LIST, DECIMAL_LIST, (money, decimals) => {
        const report = evaluate(SUM_SCHEMA, { values: { f_money: money, f_dec: decimals } }, {});
        const moneyResult = ruleOf(report, 'r_money_sum');
        const decResult = ruleOf(report, 'r_dec_sum');

        if (money.length === 0) {
          // Money has no zero: an empty total is undecided rather than AUD 0.00.
          expect(moneyResult.status).toBe('UNKNOWN');
          expect(moneyResult.value).toBeNull();
        } else {
          const total = money.reduce((sum, amount) => sum + BigInt(amount.minor), 0n);
          expect(moneyResult.status).toBe('PASS');
          expect(moneyResult.value).toEqual({
            minor: total === 0n ? '0' : total.toString(),
            currency: 'AUD',
            scale: 2,
          });
        }

        const totalUnits = decimals.reduce((sum, value) => sum + modelUnits(value), 0n);
        expect(decResult.status).toBe('PASS');
        expect(decResult.value).toBe(modelText(totalUnits));
      }),
      propertyOptions(),
    );
  });

  it('refuses a mixed currency or scale with a diagnostic instead of a total', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.integer({ min: -1000, max: 1000 }).map(
            (minor): MoneyValue => ({
              minor: minor === 0 ? '0' : String(minor),
              currency: 'AUD',
              scale: 2,
            }),
          ),
          { minLength: 1, maxLength: 4 },
        ),
        fc.constantFrom('currency' as const, 'scale' as const),
        (money, change) => {
          const mixed: MoneyValue =
            change === 'currency'
              ? { minor: '1', currency: 'USD', scale: 2 }
              : { minor: '1', currency: 'AUD', scale: 3 };
          const report = evaluate(
            SUM_SCHEMA,
            { values: { f_money: [...money, mixed], f_dec: [] } },
            {},
          );
          expect(ruleOf(report, 'r_money_sum')).toMatchObject({ status: 'UNKNOWN', value: null });
          expect(report.diagnostics).toContainEqual(
            expect.objectContaining({ code: 'ENGINE_ERROR', ruleId: 'r_money_sum' }),
          );
        },
      ),
      propertyOptions(),
    );
  });
});

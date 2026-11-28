import { Decimal } from 'decimal.js';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import type { CallOperator, ExprNode, LiteralDomain, WireValue } from '@azx-pbc/axiom-runtime';
import { canonicalDecimal, evaluateExpr } from '@azx-pbc/axiom-runtime';
import type { ExprEvaluation, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { constantOf } from '../expr/lint.js';

/**
 * `/` is one arithmetic rule with four observable faces: the evaluator, the folder, the money
 * ratio and the compile-time refusals. This file holds them to one statement at a time.
 *
 * The expected numeric quotient is derived independently by `decimal.js` at the language's own
 * 34-digit, half-even configuration, so a mistake in the bigint rational is not compared with
 * itself. A zero divisor is not a number: both the evaluator and the folder must say so, and the
 * evaluator must carry the same `ENGINE_ERROR` the other division forms carry.
 */

const HalfEven = Decimal.clone({
  precision: 34,
  rounding: Decimal.ROUND_HALF_EVEN,
  toExpNeg: -9e15,
  toExpPos: 9e15,
});

function literal(domain: LiteralDomain, value: WireValue): ExprNode {
  return { kind: 'literal', domain, value };
}

function call(op: CallOperator, args: readonly ExprNode[]): ExprNode {
  return { kind: 'call', op, args };
}

function numericText(node: ExprNode): string {
  if (node.kind !== 'literal') throw new Error('a generated operand is not a literal');
  return typeof node.value === 'number' ? String(node.value) : String(node.value);
}

function evaluate(node: ExprNode): ExprEvaluation {
  return evaluateExpr({ exprVersion: 1, expr: node, declarations: { fields: [] } }, { values: {} });
}

const integerOperand = fc
  .oneof(
    fc.integer({ min: -10_000, max: 10_000 }),
    fc.constant(0),
    fc.constantFrom(Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER),
  )
  .map((value) => literal('integer', value));

const decimalOperand = fc
  .constantFrom(
    '0',
    '0.001',
    '-0.001',
    '1.5',
    '-2.25',
    '10',
    '-10.5',
    '9999999999999999999999999999999999',
    '0.0000000000000000000000000000000001',
  )
  .map((value) => literal('decimal', value));

const operand = fc.oneof(integerOperand, decimalOperand);

function expectedQuotient(left: ExprNode, right: ExprNode): string {
  return canonicalDecimal(new HalfEven(numericText(left)).div(numericText(right)));
}

describe('/: the evaluator, the folder and the documented rule agree', () => {
  it('holds over generated operand pairs, including negatives, decimals and zero divisors', () => {
    fc.assert(
      fc.property(operand, operand, (left, right) => {
        const node = call('/', [left, right]);
        const evaluated = evaluate(node);
        const folded = constantOf(node);
        const divisor = numericText(right);
        if (new Decimal(divisor).isZero()) {
          expect(evaluated.kind).toBe('failed');
          if (evaluated.kind === 'failed') {
            expect(evaluated.diagnostic.code).toBe('ENGINE_ERROR');
            expect(evaluated.diagnostic.params?.['detail'] ?? '').toContain('divisor is zero');
          }
          expect(folded).toBeUndefined();
          return;
        }
        const expected = expectedQuotient(left, right);
        expect(evaluated.kind).toBe('value');
        if (evaluated.kind === 'value') expect(evaluated.value).toBe(expected);
        expect(folded).toEqual({ domain: 'decimal', value: expected });
      }),
      { numRuns: 200, seed: 20261125 },
    );
  });

  it('answers the four documented cases exactly', () => {
    const value = (node: ExprNode): unknown => {
      const result = evaluate(node);
      if (result.kind !== 'value')
        throw new Error(`the division failed: ${JSON.stringify(result)}`);
      return result.value;
    };
    expect(value(call('/', [literal('integer', 7), literal('integer', 2)]))).toBe('3.5');
    expect(value(call('/', [literal('integer', 1), literal('integer', 3)]))).toBe(
      '0.3333333333333333333333333333333333',
    );
    expect(
      value(
        call('/', [
          literal('money', { minor: '2500', currency: 'AUD', scale: 2 }),
          literal('money', { minor: '10000', currency: 'AUD', scale: 2 }),
        ]),
      ),
    ).toBe('0.25');
  });
});

describe('/: the money ratio, the measured scaling and the refusals', () => {
  function money(minor: string, currency: string, scale: number): ExprNode {
    return literal('money', { minor, currency, scale });
  }

  it('answers a decimal ratio for one currency and scale', () => {
    const result = evaluate(call('/', [money('1500', 'AUD', 2), money('500', 'AUD', 2)]));
    expect(result).toMatchObject({ kind: 'value', value: '3' });
  });

  it.each([
    ['currency', money('1500', 'AUD', 2), money('500', 'NZD', 2)],
    ['scale', money('1500', 'AUD', 2), money('500', 'AUD', 0)],
  ])('refuses a %s mismatch exactly as `+` does', (_label, left, right) => {
    const result = evaluate(call('/', [left, right]));
    expect(result.kind).toBe('failed');
    if (result.kind === 'failed') {
      expect(result.diagnostic.code).toBe('ENGINE_ERROR');
      expect(result.diagnostic.params?.['detail'] ?? '').toContain('differ in currency or scale');
    }
  });

  it('keeps the money domain when money is divided by a unit-less number', () => {
    // `money / number` is defined: the amount keeps its declared currency and scale, so no
    // division built-in and no rounding mode is asked for at the call site.
    const result = compileExpr('money "10.00" "AUD" / 2', { fields: [] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.expression.expr).toMatchObject({ kind: 'call', op: '/' });
    expect(evaluate(result.expression.expr)).toMatchObject({
      kind: 'value',
      value: { minor: '500', currency: 'AUD', scale: 2 },
    });
  });

  it('states a scale by rounding the minor units, not by a division built-in', () => {
    // The removed `div_round(m, d, places, mode)` is `round(m / d, places)`, and a money
    // amount is read to its minor units, rounded, and built back: the repair the guide names.
    const result = compileExpr(
      'money_from_minor(round(money_minor(money "10.00" "AUD") / 3, 2), "AUD", 2, "half_up")',
      { fields: [] },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(evaluate(result.expression.expr)).toMatchObject({
      kind: 'value',
      value: { minor: '333', currency: 'AUD', scale: 2 },
    });
  });

  it.each([
    [
      'quantity',
      {
        fields: [
          {
            fieldId: 'f_q',
            primitive: 'quantity',
            control: 'quantity',
            units: ['sqm'],
            scale: 2,
          },
        ],
      } satisfies ExpressionDeclarations,
      'f_q / 2 >= f_q',
    ],
    [
      'duration',
      {
        fields: [{ fieldId: 'f_d', primitive: 'duration', control: 'duration', unit: 'minutes' }],
      } satisfies ExpressionDeclarations,
      'f_d / 2 >= f_d',
    ],
  ])('keeps the %s unit through division by a unit-less number', (_label, declarations, source) => {
    // The comparison with a value of the field's own domain is the discriminator: a decimal
    // quotient would be refused there, so this states that the unit travelled through `/`.
    const result = compileExpr(source, declarations);
    expect(result.ok, source).toBe(true);
  });

  it('refuses a literal zero divisor at compile', () => {
    const result = compileExpr('1 / 0 == 0', { fields: [] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('INVALID_CONSTANT_EXPRESSION');
    expect(result.diagnostics[0]?.detail).toContain('literal zero');
  });

  it('refuses a zero that arrives in the record at run time', () => {
    const declarations: ExpressionDeclarations = {
      fields: [
        { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
      ],
    };
    const compiled = compileExpr('f_a / f_b == 1', declarations);
    if (!compiled.ok) throw new Error('the division did not compile');
    const result = evaluateExpr(compiled.expression, { values: { f_a: 10, f_b: 0 } });
    expect(result.kind).toBe('failed');
    if (result.kind === 'failed') {
      expect(result.diagnostic.code).toBe('ENGINE_ERROR');
      expect(result.diagnostic.params?.['detail'] ?? '').toContain('divisor is zero');
    }
  });
});

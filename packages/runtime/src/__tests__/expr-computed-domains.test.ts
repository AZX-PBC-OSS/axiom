import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type { EvaluationInput, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * A built-in result keeps the static domain the typechecker proved for it.
 *
 * `typed()` attaches a call node the domain `resultDomain` states, and an operator whose result
 * type is its operand's (`abs`) carries the operand's domain instead. Without that, a decimal
 * result reaches `compareOrdered`/`valuesEqual` as text of no domain: an ordering answers
 * `ENGINE_ERROR` (then `UNKNOWN`) and an equality falls back to the wire, so `abs(-10) > abs(-2)`
 * compares `"10"` with `"2"` as code points and answers the opposite of the language rule.
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_other', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_today', primitive: 'date', control: 'date' },
    { fieldId: 'f_at', primitive: 'instant', control: 'datetime' },
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_names', primitive: 'array', items: { primitive: 'string' }, control: 'text' },
    {
      fieldId: 'f_amounts',
      primitive: 'array',
      items: { primitive: 'decimal' },
      control: 'decimal',
    },
  ],
};

const CONTEXT = { recordDate: '2026-05-01' };

function evaluateValue(source: string, values: EvaluationInput['values']): unknown {
  const compiled = compileExpr(source, DECLARATIONS);
  if (!compiled.ok) {
    const [diagnostic] = compiled.diagnostics;
    throw new Error(
      `\`${source}\` was refused: ${diagnostic?.code ?? 'unknown'} ${diagnostic?.detail ?? ''}`,
    );
  }
  const result = evaluateExpr(compiled.expression, { values }, CONTEXT);
  if (result.kind === 'failed') {
    throw new Error(
      `\`${source}\` failed: ${result.diagnostic.code} ${JSON.stringify(result.diagnostic.params ?? {})}`,
    );
  }
  return result.value;
}

describe('a computed value compared by order', () => {
  it.each([
    // The decision-flipping case: numeric 10 > 2, code-point "10" < "2".
    ['abs(f_amount) > abs(f_other)', { f_amount: '-10', f_other: '-2' }, true],
    ['abs(f_amount) > 0', { f_amount: '-2' }, true],
    ['abs(f_amount) == 0', { f_amount: '0' }, true],
    ['ceil(f_amount) > 1', { f_amount: '2.1' }, true],
    ['floor(f_amount) == 2', { f_amount: '2.9' }, true],
    [
      'between(add_years(f_today, 1), f_today, context.record_date)',
      { f_today: '2025-01-01' },
      true,
    ],
    [
      'start_of_day(instant "2026-03-01T13:45:30.000Z") >= instant "2026-03-01T00:00:00.000Z"',
      {},
      true,
    ],
    ['year(civil_date(f_at)) == 2026', { f_at: '2026-03-01T13:45:30.000Z' }, true],
    [
      'days_between(context.record_date, civil_date(f_at)) <= 30',
      { f_at: '2026-04-20T13:45:30.000Z' },
      true,
    ],
    ['substring(f_name, 0, 1) < "b"', { f_name: 'abc' }, true],
    ['index_of(f_name, "b") > 0', { f_name: 'abc' }, true],
    ['join(f_names, ",") < "z"', { f_names: ['a', 'b'] }, true],
    ['concat(f_name, "!") < "z"', { f_name: 'abc' }, true],
  ])('%s decides %j as %j', (source, values, expected) => {
    expect(evaluateValue(source, values)).toBe(expected);
  });

  it('carries the domain through a comprehension projection', () => {
    // Every `abs` element keeps the decimal domain, so `sum` reads each one as a number.
    expect(evaluateValue('sum(map(x in f_amounts: abs(x)))', { f_amounts: ['1', '-2'] })).toBe('3');
  });

  it('keeps reading a money operand as money', () => {
    expect(
      evaluateValue(
        'abs(money { "minor": "-1050", "currency": "AUD", "scale": 2 }) > money { "minor": "1049", "currency": "AUD", "scale": 2 }',
        {},
      ),
    ).toBe(true);
  });
});

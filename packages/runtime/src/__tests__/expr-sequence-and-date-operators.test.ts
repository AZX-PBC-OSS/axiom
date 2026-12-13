import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { applyBuiltin, evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  EvaluationInput,
  ExpressionDeclarations,
  Outcome,
  RuntimeValue,
} from '@azx-pbc/axiom-runtime';

/**
 * The compiled vectors for the date-component, text-to-domain and list operators.
 *
 * Every case is compiled from source and evaluated through the real compiler and evaluator, so
 * the operand domain, the result domain and the sentinel fold are exercised the way a rule
 * meets them. `weekday` pins ISO 8601: Monday is 1 and Sunday is 7, so 2026-01-01 (a Thursday)
 * is 4 and 2026-01-04 is 7.
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_date', primitive: 'date', control: 'date' },
    { fieldId: 'f_text', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_ints',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'integer' },
      control: 'integer',
    },
    {
      fieldId: 'f_amounts',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'decimal' },
      control: 'decimal',
    },
    {
      fieldId: 'f_names',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
      control: 'text',
    },
    { fieldId: 'f_missing', primitive: 'integer', control: 'integer' },
  ],
};

type Result =
  | { readonly kind: 'value'; readonly value: RuntimeValue }
  | { readonly kind: 'outcome'; readonly value: RuntimeValue; readonly outcome: Outcome }
  | { readonly kind: 'failed'; readonly code: string; readonly params: unknown };

function run(source: string, values: EvaluationInput['values']): Result {
  const compiled = compileExpr(source, DECLARATIONS);
  if (!compiled.ok) {
    const [diagnostic] = compiled.diagnostics;
    throw new Error(
      `\`${source}\` was refused: ${diagnostic?.code ?? 'unknown'} ${diagnostic?.detail ?? ''}`,
    );
  }
  const result = evaluateExpr(compiled.expression, { values });
  if (result.kind === 'failed') {
    return { kind: 'failed', code: result.diagnostic.code, params: result.diagnostic.params };
  }
  if (result.kind === 'outcome') {
    return { kind: 'outcome', value: result.value, outcome: result.outcome };
  }
  return { kind: 'value', value: result.value };
}

function value(source: string, values: EvaluationInput['values']): RuntimeValue {
  const result = run(source, values);
  if (result.kind === 'failed') {
    throw new Error(`\`${source}\` failed: ${result.code} ${JSON.stringify(result.params ?? {})}`);
  }
  return result.value;
}

describe('date components', () => {
  it.each([
    ['year(f_date) == 2026', '2026-01-31', true],
    ['month(f_date) == 1', '2026-01-31', true],
    ['day(f_date) == 31', '2026-01-31', true],
    ['weekday(f_date) == 4', '2026-01-01', true],
    ['weekday(f_date) == 7', '2026-01-04', true],
    ['weekday(f_date) == 1', '2026-01-04', false],
  ])('%s with %s decides %j', (source, date, expected) => {
    expect(value(source, { f_date: date })).toBe(expected);
  });

  it('reads the components from the value, not the device clock', () => {
    expect(value('year(f_date)', { f_date: '1999-12-31' })).toBe(1999);
    expect(value('month(f_date)', { f_date: '1999-12-31' })).toBe(12);
    expect(value('day(f_date)', { f_date: '2024-02-29' })).toBe(29);
    expect(value('weekday(f_date)', { f_date: '2026-01-01' })).toBe(4);
  });

  it('answers UNKNOWN for an absent date', () => {
    expect(run('year(f_date) == 2026', {}).kind).toBe('outcome');
    expect(run('year(f_date) == 2026', {})).toMatchObject({ outcome: 'UNKNOWN' });
  });

  it.each(['year', 'month', 'day', 'weekday'] as const)(
    '%s answers UNKNOWN for a redacted date and the empty value',
    (op) => {
      const compiled = compileExpr(`${op}(f_date)`, DECLARATIONS);
      if (!compiled.ok) {
        throw new Error(
          `\`${op}(f_date)\` was refused: ${compiled.diagnostics[0]?.code ?? 'unknown'}`,
        );
      }
      // EXPR-13.1.12 gives these four operators a specific rule: every undetermined operand,
      // including a redacted date, answers UNKNOWN rather than propagating DEFERRED.
      const redacted = evaluateExpr(compiled.expression, {
        values: { f_date: '2026-01-31' },
        redacted: [{ fieldId: 'f_date' }],
      });
      expect(redacted.kind === 'outcome' ? redacted.outcome : redacted.kind).toBe('UNKNOWN');
      expect(run(`${op}(f_date)`, { f_date: null })).toMatchObject({ outcome: 'UNKNOWN' });
    },
  );
});

describe('parse_date and parse_instant', () => {
  it('reads canonical text and misses otherwise, including a non-existent day', () => {
    expect(value('parse_date(f_text) == date "2026-01-31"', { f_text: '2026-01-31' })).toBe(true);
    expect(value('parse_date(f_text) == null', { f_text: '2026-02-30' })).toBe(true);
    expect(value('parse_date(f_text) == null', { f_text: '31/01/2026' })).toBe(true);
    expect(
      value('parse_instant(f_text) == instant "2026-01-31T00:00:00.000Z"', {
        f_text: '2026-01-31T00:00:00.000Z',
      }),
    ).toBe(true);
    expect(value('parse_instant(f_text) == null', { f_text: '2026-02-30T00:00:00.000Z' })).toBe(
      true,
    );
    expect(value('parse_instant(f_text) == null', { f_text: '2026-01-31T24:00:00.000Z' })).toBe(
      true,
    );
  });

  it('answers UNKNOWN for absent text', () => {
    expect(run('parse_date(f_text) == null', {})).toMatchObject({ outcome: 'UNKNOWN' });
  });
});

describe('sort', () => {
  it('orders decimals numerically, not as text', () => {
    expect(
      value('sort(f_amounts) == [decimal "9", decimal "10"]', { f_amounts: ['10', '9'] }),
    ).toBe(true);
    expect(value('first(sort(f_amounts)) == decimal "9"', { f_amounts: ['10', '9'] })).toBe(true);
  });

  it('keeps the element domain through the result', () => {
    // `min` states `list<decimal> -> decimal`; without the element domain the comparison would
    // be `ENGINE_ERROR` rather than a decided answer.
    expect(value('min(sort(f_amounts)) == decimal "9"', { f_amounts: ['10', '9'] })).toBe(true);
    expect(value('1 in sort(f_amounts)', { f_amounts: ['2', '1'] })).toBe(true);
  });

  it('orders text by code point and is stable', () => {
    expect(value('sort(f_names) == ["a", "b", "c"]', { f_names: ['b', 'a', 'c'] })).toBe(true);
  });

  it('answers UNKNOWN when an element cannot be read', () => {
    expect(run('sort([f_missing, 1]) == []', {})).toMatchObject({ outcome: 'UNKNOWN' });
    expect(run('sort(f_ints) == []', {})).toMatchObject({ outcome: 'UNKNOWN' });
  });
});

describe('slice, distinct and reverse', () => {
  it.each([
    ['slice(f_names, 1, 2) == ["b", "c"]', { f_names: ['a', 'b', 'c', 'd'] }, true],
    ['slice(f_names, 5, 2) == []', { f_names: ['a'] }, true],
    ['slice(f_ints, 0, 2) == [1, 2]', { f_ints: [1, 2, 3] }, true],
    ['reverse(f_ints) == [3, 2, 1]', { f_ints: [1, 2, 3] }, true],
    ['distinct(f_amounts) == [decimal "1", decimal "2"]', { f_amounts: ['1', '1', '2'] }, true],
    ['distinct([decimal "1", 1]) == [decimal "1"]', {}, true],
    ['distinct(f_names) == ["a", "b"]', { f_names: ['a', 'b', 'a'] }, true],
  ])('%s decides %j as %j', (source, values, expected) => {
    expect(value(source, values)).toBe(expected);
  });

  it('refuses a negative window at evaluation', () => {
    const result = run('slice(f_names, 0 - 1, 2) == []', { f_names: ['a'] });
    expect(result.kind).toBe('failed');
    expect(result).toMatchObject({ code: 'ENGINE_ERROR' });
  });
});

describe('the value-only door orders by the language rule', () => {
  it('answers between over decimals, money and quantity', () => {
    expect(
      applyBuiltin('between', ['10', '9', '20'], '', {
        domains: ['decimal', 'decimal', 'decimal'],
      }),
    ).toBe(true);
    const money = (minor: string): RuntimeValue => ({ minor, currency: 'AUD', scale: 2 });
    expect(applyBuiltin('between', [money('150'), money('100'), money('200')])).toBe(true);
    const quantity = (amount: string): RuntimeValue => ({ value: amount, unit: 'sqm' });
    expect(applyBuiltin('between', [quantity('5'), quantity('4'), quantity('6')])).toBe(true);
  });

  it('orders text by code point', () => {
    expect(applyBuiltin('between', ['😀', '\uFFFF', '\u{10FFFF}'])).toBe(true);
  });

  it('refuses mixed quantity units rather than coercing them', () => {
    const sqm = { value: '5', unit: 'sqm' };
    const lm = { value: '5', unit: 'lm' };
    expect(() => applyBuiltin('between', [sqm, lm, sqm])).toThrow(/unit/);
  });
});

describe('parse_decimal holds the exponent budget', () => {
  it('misses beyond 4,096 fraction digits instead of accepting an unusable value', () => {
    const atBudget = `0.${'0'.repeat(4095)}1`;
    const beyond = `0.${'0'.repeat(4097)}1`;
    expect(applyBuiltin('parse_decimal', [atBudget])).not.toBeNull();
    expect(applyBuiltin('parse_decimal', [beyond])).toBeNull();
  });

  it('never makes the next arithmetic call the one that fails', () => {
    const beyond = `0.${'0'.repeat(4097)}1`;
    const parsed = applyBuiltin('parse_decimal', [beyond]);
    expect(parsed).toBeNull();
    expect(applyBuiltin('round', [parsed ?? '0', 2])).toBe('0');
  });
});

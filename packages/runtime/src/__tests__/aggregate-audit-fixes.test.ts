import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type { ExprEvaluation, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * The aggregate fixes the audit of `spec/semantics/expr-v1.md` section 10 named.
 *
 * Every case is an authored expression compiled through the public `compileExpr` door and
 * evaluated through `evaluateExpr`, so the parser, the static checker and the evaluator answer
 * one language. Each case is a behaviour the two spellings of the same question share: a list
 * operand and the comprehension that projects it must never disagree.
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_absent', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_money', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    { fieldId: 'f_qty', primitive: 'quantity', control: 'quantity' },
    { fieldId: 'f_ints', primitive: 'array', items: { primitive: 'integer' }, control: 'integer' },
    {
      fieldId: 'f_amounts',
      primitive: 'array',
      items: { primitive: 'decimal' },
      control: 'decimal',
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_marks',
          primitive: 'array',
          fields: [{ fieldId: 'f_points', primitive: 'decimal', control: 'decimal' }],
        },
      ],
    },
  ],
};

function compile(source: string) {
  const result = compileExpr(source, DECLARATIONS);
  if (!result.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result.expression;
}

function evaluate(source: string, values: Readonly<Record<string, unknown>> = {}): ExprEvaluation {
  return evaluateExpr(compile(source), { values });
}

/** The value a compiled expression produced, failing loudly when it refused instead. */
function value(source: string, values: Readonly<Record<string, unknown>> = {}): unknown {
  const result = evaluate(source, values);
  if (result.kind === 'failed') {
    throw new Error(`\`${source}\` failed: ${result.diagnostic.code}`);
  }
  return result.value;
}

/** The outcome a compiled expression decided, or the engine failure it refused with. */
function outcomeOf(source: string, values: Readonly<Record<string, unknown>> = {}): string {
  const result = evaluate(source, values);
  if (result.kind === 'failed') return result.diagnostic.code;
  return result.kind === 'outcome' ? result.outcome : 'VALUE';
}

describe('every aggregate is all-or-nothing across both spellings', () => {
  it('last reads past an interior undetermined element and answers UNKNOWN', () => {
    // `f_absent` is declared and not submitted, so the list member is UNKNOWN. The
    // comprehension spelling already answers the sentinel; the list spelling returned the
    // trailing `2`, which is a partial result (`EXPR-10.2.4`, `EXPR-10.2.10`).
    expect(outcomeOf('last([decimal "1", f_absent, decimal "2"])')).toBe('UNKNOWN');
    expect(outcomeOf('last(x in [decimal "1", f_absent, decimal "2"]: x)')).toBe('UNKNOWN');
  });

  it('last answers DEFERRED when the interior element is redacted', () => {
    // The same fold carries the other sentinel: a member computed elsewhere is DEFERRED, and
    // `last` must not return a value it cannot prove is the last one.
    const result = evaluateExpr(compile('last([decimal "1", f_absent, decimal "2"])'), {
      values: {},
      redacted: [{ fieldId: 'f_absent' }],
    });
    expect(result.kind === 'outcome' ? result.outcome : result.kind).toBe('DEFERRED');
  });

  it('first keeps its documented edge, and both spellings agree there', () => {
    // `EXPR-10.2.9` stops a missing element at the edge it must reach, so an element after
    // the first decided one cannot change the answer. The comprehension agrees by stopping
    // at the same element, which is why only `last` gained the all-elements fold.
    expect(value('first([decimal "1", f_absent, decimal "2"])')).toBe('1');
    expect(value('first(x in [decimal "1", f_absent, decimal "2"]: x)')).toBe('1');
  });

  it('last is still decided when every element is decided', () => {
    expect(value('last([decimal "1", decimal "2"])')).toBe('2');
    expect(value('last([])')).toBeNull();
  });
});

describe('mode ties resolve under the canonical order', () => {
  it.each([
    ['mode([decimal "9", decimal "10"])', '9'],
    ['mode([decimal "2", decimal "10"])', '2'],
    ['mode([1, 1, 0])', 1],
    ['mode([100, 20])', 20],
    ['mode([decimal "3", decimal "12"])', '3'],
    ['mode([decimal "0.5", decimal "0.25"])', '0.25'],
    ['mode([decimal "-2", decimal "-10"])', '-10'],
    ['mode([decimal "2", decimal "10", decimal "10"])', '10'],
  ])('%s answers %j', (source, expected) => {
    // Numeric ties compare by exact decimal value, never by the text's code points or the
    // order the classes were first seen in (`EXPR-10.2.13`).
    expect(value(source)).toBe(expected);
  });

  it('compares text ties by code point, including astral text', () => {
    // `"\u{10000}"` sorts before `"\uE000"` by code point; UTF-16 code-unit order says the
    // reverse, because the surrogate D800 is below E000.
    expect(value('mode(["\u{10000}", "\uE000"])')).toBe('\uE000');
    expect(value('mode(["b", "a"])')).toBe('a');
  });

  it('orders a boolean tie false before true', () => {
    expect(value('mode([true, false])')).toBe(false);
  });

  it('keeps a mixed integer/decimal projection in the decimal domain', () => {
    // The checker unifies `[1, 1, decimal "2"]` to `list<decimal>`, so a decimal result is
    // canonical text on the wire rather than the JSON number the integer element arrived as
    // (`EXPR-5.1.10`, `EXPR-6.1.9`).
    expect(value('mode([1, 1, decimal "2"])')).toBe('1');
    expect(typeof value('mode([1, 1, decimal "2"])')).toBe('string');
  });

  it('keeps a computed numeric list in its declared domain', () => {
    // A `map` producer attaches each projected element's domain; the fold reads that agreed
    // domain rather than the first element's, so a decimal list stays decimal.
    expect(value('mode(map(x in f_amounts: x))', { f_amounts: ['2', '10'] })).toBe('2');
    expect(typeof value('mode(map(x in f_amounts: x))', { f_amounts: ['2', '10'] })).toBe('string');
  });
});

describe('an empty comprehension projects the value it names, not the source', () => {
  it('sums money only when the projection states money', () => {
    // `sum([])` over money is UNKNOWN (`EXPR-10.2.2`); the source here is `list<integer>`, so
    // reading its domain for the empty fold answered decimal `0` for a money-typed expression.
    expect(outcomeOf('sum(x in f_ints: f_money)', { f_ints: [] })).toBe('UNKNOWN');
    expect(
      value('sum(x in f_ints: f_money)', {
        f_ints: [1],
        f_money: { minor: '150', currency: 'AUD', scale: 2 },
      }),
    ).toEqual({
      minor: '150',
      currency: 'AUD',
      scale: 2,
    });
  });

  it('sums quantity only when the projection states quantity', () => {
    expect(outcomeOf('sum(x in f_ints: f_qty)', { f_ints: [] })).toBe('UNKNOWN');
  });

  it('keeps the source domain for the binder itself, in both spellings', () => {
    expect(value('sum(x in f_ints: x)', { f_ints: [] })).toBe('0');
    expect(value('sum(x in f_ints: $it)', { f_ints: [] })).toBe('0');
    expect(value('sum(x in f_amounts: x)', { f_amounts: [] })).toBe('0');
  });

  it('keeps the numeric zero for a declared numeric projection', () => {
    expect(value('sum(x in f_ints: f_absent)', { f_ints: [] })).toBe('0');
  });
});

describe('a decided absence is a missing reading to the value folds', () => {
  it('makes a per-row first feed a total only through an explicit coalesce', () => {
    // `first` over an empty list is the empty value `null` (`EXPR-10.2.9`), and `sum` reads a
    // `null` element as a missing reading (`EXPR-10.2.3`). The composition is spec-consistent
    // and silent unless the author coalesces at the boundary; this vector pins the rule.
    const values = {
      f_rows: [
        { f_code: 'A', f_marks: [{ f_points: '1' }] },
        { f_code: 'B', f_marks: [] },
      ],
    };
    expect(outcomeOf('sum(x in f_rows: first(y in x.f_marks: y.f_points))', values)).toBe(
      'UNKNOWN',
    );
    expect(
      value('sum(x in f_rows: first(y in x.f_marks: y.f_points) ?? decimal "0")', values),
    ).toBe('1');
  });
});

import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  CompiledExpression,
  EvaluationInput,
  ExprEvaluation,
  ExprNode,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';

/**
 * Lists, comprehensions and aggregates, `spec/semantics/expr-v1.md` section 10, driven
 * through authored source so the parser, the static checker and the evaluator are exercised
 * as one language.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_other_total', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_index', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_other_index', primitive: 'integer', control: 'integer' },
    {
      fieldId: 'f_numbers',
      primitive: 'array',
      items: { primitive: 'decimal' },
    },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    {
      fieldId: 'f_items',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_total', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_price', primitive: 'money', control: 'money' },
        {
          fieldId: 'f_marks',
          primitive: 'array',
          fields: [{ fieldId: 'f_points', primitive: 'decimal', control: 'decimal' }],
        },
      ],
    },
  ],
};

const ITEMS = [
  { f_code: 'A', f_line_total: '10.5' },
  { f_code: 'B', f_line_total: '2' },
];

function compile(source: string) {
  const result = compileExpr(source, declarations);
  if (!result.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result.expression;
}

function evaluate(source: string, values: Readonly<Record<string, unknown>>): ExprEvaluation {
  return evaluateExpr(compile(source), { values }, {});
}

/** The value a compiled expression produced, failing loudly when it refused instead. */
function value(source: string, values: Readonly<Record<string, unknown>> = {}) {
  const result = evaluate(source, values);
  if (result.kind === 'failed') {
    throw new Error(`\`${source}\` failed: ${result.diagnostic.code}`);
  }
  return result.value;
}

function outcome(source: string, input: EvaluationInput) {
  const result = evaluateExpr(compile(source), input, {});
  return result.kind === 'outcome' ? result.outcome : result.kind;
}

function failureCode(source: string, input: EvaluationInput) {
  const result = evaluateExpr(compile(source), input, {});
  expect(result.kind).toBe('failed');
  return result.kind === 'failed' ? result.diagnostic.code : undefined;
}

describe('value projections and aggregates', () => {
  it.each([
    ['sum(x in f_items: x.f_line_total)', '12.5'],
    ['sum(x in f_items: x.f_line_total)', '12.5'],
    ['sum(x in f_items: x.f_line_total if x.f_code == "A")', '10.5'],
    ['sum([])', '0'],
    ['min(x in f_items: x.f_line_total)', '2'],
    ['max(x in f_items: x.f_line_total)', '10.5'],
    ['min([date "2026-02-01", date "2026-01-01"])', '2026-01-01'],
    ['max(["b", "a"])', 'b'],
    ['len(f_items)', 2],
    ['count_where(x in f_items: x.f_code == "A")', 1],
    ['count_where(x in f_items: $i > 0)', 1],
    ['len(f_items)', 2],
    ['all(x in f_items: x.f_line_total > decimal "0")', true],
    ['any(x in f_items: x.f_code == "B")', true],
    ['all([])', true],
    ['any([])', false],
    ['is_unique(f_items, f_code)', true],
  ])('%s produces %j', (source, expected) => {
    expect(value(source, { f_items: ITEMS })).toEqual(expected);
  });

  it('counts a duplicate key as not unique', () => {
    expect(
      value('is_unique(f_items, f_code)', {
        f_items: [
          { f_code: 'A', f_line_total: '1' },
          { f_code: 'A', f_line_total: '2' },
        ],
      }),
    ).toBe(false);
  });

  it('sums money by projecting money_minor inside the aggregate', () => {
    // summing minor units keeps the empty-list zero well-typed, and the
    // conversion back to money happens once with an explicit rounding mode.
    const price = (minor: string) => ({ minor, currency: 'AUD', scale: 2 });
    expect(
      value('money_from_minor(sum(x in f_items: money_minor(x.f_price)), "AUD", 2, "half_up")', {
        f_items: [
          { f_code: 'A', f_line_total: '1', f_price: price('1050') },
          { f_code: 'B', f_line_total: '2', f_price: price('250') },
        ],
      }),
    ).toEqual(price('1300'));
  });

  it('nests binders and keeps each scope separate', () => {
    const source = 'sum(x in f_items: sum(m in x.f_marks: m.f_points))';
    expect(
      value(source, {
        f_items: [
          { f_code: 'A', f_line_total: '1', f_marks: [{ f_points: '1.5' }, { f_points: '2.5' }] },
          { f_code: 'B', f_line_total: '2', f_marks: [{ f_points: '3' }] },
        ],
      }),
    ).toBe('7');
  });

  it('reads neighbours, whose boundary is UNKNOWN rather than absent', () => {
    const rows = [
      { f_code: 'A', f_line_total: '1' },
      { f_code: 'A', f_line_total: '2' },
      { f_code: 'B', f_line_total: '3' },
    ];
    // The boundary neighbour is the empty value, and a member read on it is `UNKNOWN`, so
    // the predicate at that element is undecided. A predicate count propagates it rather
    // than undercounting the matches it can see (`EXPR-10.2.3`).
    expect(value('count_where(x in f_items: $prev.f_code == x.f_code)', { f_items: rows })).toEqual(
      {
        undetermined: 'UNKNOWN',
      },
    );
    expect(value('count_where(x in f_items: $next.f_code == x.f_code)', { f_items: rows })).toEqual(
      {
        undetermined: 'UNKNOWN',
      },
    );
    // The first element has no predecessor, so the comparison is undetermined rather than
    // false, and `all` folds that outcome as the lattice says.
    expect(
      outcome('all(x in f_items: $prev.f_line_total < x.f_line_total)', {
        values: { f_items: rows },
      }),
    ).toBe('UNKNOWN');
  });

  it('folds mixed outcomes with UNKNOWN beating DEFERRED across elements', () => {
    const projection = 'sum(x in f_items: x.f_line_total)';
    // A redacted list is DEFERRED; an absent list is UNKNOWN, and UNKNOWN wins.
    expect(
      outcome(projection, { values: { f_items: ITEMS }, redacted: [{ fieldId: 'f_items' }] }),
    ).toBe('DEFERRED');
    expect(outcome(projection, { values: {} })).toBe('UNKNOWN');
    expect(outcome(projection, { values: { f_items: null } })).toBe('UNKNOWN');
    // `sum` over an empty numeric comprehension is decimal zero, not undecided (`EXPR-10.2.2`).
    expect(outcome('sum(x in f_items: x.f_line_total)', { values: { f_items: [] } })).toBe('value');
    expect(outcome('min(x in f_items: x.f_line_total)', { values: { f_items: [] } })).toBe(
      'UNKNOWN',
    );
    expect(outcome('sum(x in f_items: x.f_line_total)', { values: { f_items: [] } })).toBe('value');
  });

  it.each(['sum', 'avg', 'median', 'mode', 'sort', 'distinct', 'reverse'] as const)(
    '%s propagates list and element sentinels without a partial result',
    (op) => {
      expect(outcome(`${op}(f_numbers)`, { values: {} })).toBe('UNKNOWN');
      expect(
        outcome(`${op}(f_numbers)`, {
          values: { f_numbers: ['1', '2'] },
          redacted: [{ fieldId: 'f_numbers' }],
        }),
      ).toBe('DEFERRED');

      const source = `${op}([f_total, f_other_total])`;
      expect(
        outcome(source, {
          values: { f_total: '1', f_other_total: '2' },
          redacted: [{ fieldId: 'f_other_total' }],
        }),
      ).toBe('DEFERRED');
      // The later local read must still win over the earlier deferred element.
      expect(
        outcome(source, {
          values: { f_total: '1', f_other_total: '2' },
          redacted: [{ fieldId: 'f_total' }],
          access: [{ fieldId: 'f_other_total', access: 'masked' }],
        }),
      ).toBe('UNKNOWN');
    },
  );

  it('slice propagates list and element sentinels without a partial window', () => {
    expect(outcome('slice(f_numbers, 0, 2)', { values: {} })).toBe('UNKNOWN');
    expect(
      outcome('slice(f_numbers, 0, 2)', {
        values: { f_numbers: ['1', '2'] },
        redacted: [{ fieldId: 'f_numbers' }],
      }),
    ).toBe('DEFERRED');

    const source = 'slice([f_total, f_other_total], 0, 2)';
    expect(
      outcome(source, {
        values: { f_total: '1', f_other_total: '2' },
        redacted: [{ fieldId: 'f_other_total' }],
      }),
    ).toBe('DEFERRED');
    // The later local read must still win over the earlier deferred element.
    expect(
      outcome(source, {
        values: { f_total: '1', f_other_total: '2' },
        redacted: [{ fieldId: 'f_total' }],
        access: [{ fieldId: 'f_other_total', access: 'masked' }],
      }),
    ).toBe('UNKNOWN');
  });

  it('slice propagates undetermined and empty index operands', () => {
    const sources = [
      'slice([decimal "1", decimal "2"], f_index, 1)',
      'slice([decimal "1", decimal "2"], 0, f_index)',
    ] as const;
    for (const source of sources) {
      expect(outcome(source, { values: {} })).toBe('UNKNOWN');
      expect(outcome(source, { values: { f_index: null } })).toBe('UNKNOWN');
      expect(
        outcome(source, {
          values: { f_index: 0 },
          redacted: [{ fieldId: 'f_index' }],
        }),
      ).toBe('DEFERRED');
    }

    // The evaluator must not return the deferred list before reading an unknown index.
    expect(
      outcome('slice(f_numbers, f_index, 1)', {
        values: { f_numbers: ['1', '2'], f_index: 0 },
        redacted: [{ fieldId: 'f_numbers' }],
        access: [{ fieldId: 'f_index', access: 'masked' }],
      }),
    ).toBe('UNKNOWN');
    expect(
      outcome('slice([f_total, f_other_total], f_index, 1)', {
        values: { f_total: '1', f_other_total: '2', f_index: 0 },
        redacted: [{ fieldId: 'f_other_total' }],
        access: [{ fieldId: 'f_index', access: 'masked' }],
      }),
    ).toBe('UNKNOWN');
    expect(
      outcome('slice([f_total, f_other_total], f_index, 1)', {
        values: { f_total: '1', f_other_total: '2', f_index: 0 },
        redacted: [{ fieldId: 'f_index' }],
        access: [{ fieldId: 'f_other_total', access: 'masked' }],
      }),
    ).toBe('UNKNOWN');
    expect(
      outcome('slice([decimal "1", decimal "2"], f_index, f_other_index)', {
        values: { f_index: 0, f_other_index: 1 },
        redacted: [{ fieldId: 'f_index' }],
        access: [{ fieldId: 'f_other_index', access: 'masked' }],
      }),
    ).toBe('UNKNOWN');
  });

  it.each(['sum', 'avg', 'median', 'mode'] as const)(
    '%s folds sentinels in a comprehension without a partial projection',
    (op) => {
      expect(
        outcome(`${op}(x in [f_other_total]: x)`, {
          values: { f_other_total: '2' },
          redacted: [{ fieldId: 'f_other_total' }],
        }),
      ).toBe('DEFERRED');

      // The later local read must still win over the earlier deferred projection.
      expect(
        outcome(`${op}(x in [f_other_total, f_total]: x)`, {
          values: { f_other_total: '2', f_total: '1' },
          redacted: [{ fieldId: 'f_other_total' }],
          access: [{ fieldId: 'f_total', access: 'masked' }],
        }),
      ).toBe('UNKNOWN');
    },
  );

  it('never reports a partial sum when one element is missing', () => {
    // The missing member leaves the total undetermined.
    expect(
      outcome('sum(x in f_items: x.f_line_total)', {
        values: { f_items: [ITEMS[0], { f_code: 'B' }] },
      }),
    ).toBe('UNKNOWN');
    // A predicate count is a fold over outcomes, not a tally of the readable ones: the
    // element whose member is missing is undecided, so the count is undecided rather than
    // smaller (`EXPR-10.2.3`).
    expect(
      value('count_where(x in f_items: x.f_line_total > decimal "0")', {
        f_items: [ITEMS[0], { f_code: 'B' }],
      }),
    ).toEqual({ undetermined: 'UNKNOWN' });
  });

  it('defers a filtered projection whose predicate is DEFERRED', () => {
    // a filter that cannot be decided makes the produced list
    // undetermined rather than silently shorter.
    const source = 'sum(x in [f_total]: x if f_flag == true)';
    const deferred = evaluateExpr(
      compile(source),
      { values: { f_total: '1', f_flag: true }, redacted: [{ fieldId: 'f_flag' }] },
      {},
    );
    expect(deferred.kind === 'outcome' ? deferred.outcome : deferred.kind).toBe('DEFERRED');

    // A local reading this device cannot make wins over the deferred filter.
    const unreadable = evaluateExpr(
      compile(source),
      {
        values: { f_total: '1', f_flag: true },
        access: [{ fieldId: 'f_total', access: 'masked' }],
        redacted: [{ fieldId: 'f_flag' }],
      },
      {},
    );
    expect(unreadable.kind === 'outcome' ? unreadable.outcome : unreadable.kind).toBe('UNKNOWN');
  });

  it('refuses a comprehension source larger than the rows the record declares', () => {
    // The cap follows the declared rows: a list literal no declaration backs keeps the
    // historical 10,000-element floor, and a source past it is refused before the first
    // element is bound rather than after an unbounded binding list is allocated. The AST is
    // built directly because 10,001 literals cannot be written inside the source budget.
    const items = Array.from(
      { length: 10_001 },
      (_, index): ExprNode => ({ kind: 'literal', domain: 'integer', value: index }),
    );
    const expression: CompiledExpression = {
      exprVersion: 1,
      declarations,
      expr: {
        kind: 'call',
        op: 'count_where',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'x' },
            source: { kind: 'list', items },
            predicate: {
              kind: 'compare',
              op: '>',
              args: [
                { kind: 'path', path: 'x' },
                { kind: 'literal', domain: 'integer', value: 0 },
              ],
            },
          },
        ],
      },
    };
    const result = evaluateExpr(expression, { values: {} }, {});
    if (result.kind !== 'failed') throw new Error(`the source was not refused: ${result.kind}`);
    expect(result.diagnostic.code).toBe('COST_BUDGET_EXCEEDED');
    // The refusal states the limit it crossed, so a caller can size the record or split the
    // aggregate instead of reading a bare "engine error", and names the cause in prose beside
    // the machine-readable dimension.
    expect(result.diagnostic.params).toEqual({
      limit: 10_000,
      dimension: 'comprehension_elements',
      detail: expect.stringContaining('comprehension source'),
    });
  });

  it('accepts a thirty-thousand-element aggregate over a declared array', () => {
    // A 30k-row array is a legal record. The historical 10,000-element cap refused its
    // aggregate and surfaced as an engine error, which was a budget leaking into meaning.
    const result = evaluate('sum(x in f_items: x.f_line_total)', {
      f_items: Array.from({ length: 30_000 }, () => ({ f_line_total: '1' })),
    });
    expect(result.kind === 'failed' ? result.diagnostic.code : result.value).toBe('30000');
  });

  it('refuses an evaluation whose predicate costs more than the rows allow', () => {
    // The budget scales with the declared rows, so a legal per-row predicate never trips it.
    // 200 conjuncts is 601 visits per element: 10,000 rows would spend 6.01 million visits
    // against an allowance of 1.28 million, so the refusal is the per-rule budget rather than
    // an arbitrary element cap.
    const predicate = Array.from({ length: 200 }, () => 'x.f_line_total > decimal "0"').join(
      ' and ',
    );
    const source = `all(x in f_items: ${predicate})`;
    expect(
      failureCode(source, {
        values: { f_items: Array.from({ length: 10_000 }, () => ({ f_line_total: '1' })) },
      }),
    ).toBe('COST_BUDGET_EXCEEDED');
  });

  it('accepts a comprehension source at the element cap', () => {
    // Every row lacks the member the predicate reads, so every outcome is UNDECIDED and the
    // fail-closed count is undecided; a decided zero would need ten thousand decided misses.
    expect(
      value('count_where(x in f_items: x.f_code == "A")', {
        f_items: Array.from({ length: 10_000 }, () => ({})),
      }),
    ).toEqual({ undetermined: 'UNKNOWN' });
  });
});

describe('static typing of list forms', () => {
  it.each([
    ['sum(x in f_items: x.f_code)', 'TYPE_MISMATCH'],
    ['all(x in f_items: x.f_line_total)', 'TYPE_MISMATCH'],
    ['is_unique(f_items, f_missing)', 'UNKNOWN_IDENTIFIER'],
    ['digest([1], 1)', 'TYPE_MISMATCH'],
    ['digest(f_name, 1)', 'TYPE_MISMATCH'],
    ['digest([f_name], decimal "1")', 'TYPE_MISMATCH'],
    ['$it.f_code == "A"', 'UNKNOWN_IDENTIFIER'],
  ])('%s is refused with %s', (source, code) => {
    const result = compileExpr(source, declarations);
    expect(result.ok ? undefined : result.diagnostics[0]?.code).toBe(code);
  });

  it('suggests an element member for a misspelt uniqueness key', () => {
    const result = compileExpr('is_unique(f_items, f_codee)', declarations);
    expect(result.ok ? [] : result.diagnostics[0]?.suggestions).toContain('f_code');
  });
});

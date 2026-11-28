import { describe, expect, it } from 'vitest';
import type { EvaluationInput, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import { compileExpr } from '@azx-pbc/axiom-compiler';

/**
 * Element access and row identity, decided at the compile boundary.
 *
 * `EXPR-3.1.3` makes indexing a syntax error and names the only element access v1 has: a
 * comprehension binder. `EXPR-10.1.2` makes `$it` the current element. A path that descends
 * into a list — `f_rows.f_amount` — therefore names no value: a row has no identity until a
 * binder names it. The reader already refuses the path (`element access uses a comprehension
 * binder`), so the checker accepting it made a plausible mistake compile and then decide
 * nothing. These cases pin the two sides together: every form below is either refused with
 * the repair, or accepted and evaluated, never accepted and failing.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    { fieldId: 'f_cost', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    {
      fieldId: 'f_nums',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'integer' },
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
};

const twoRows: EvaluationInput = {
  values: {
    f_rows: [
      { f_code: 'a', f_amount: 1 },
      { f_code: 'b', f_amount: 2 },
    ],
  },
};

function refusal(source: string): { code: string; detail: string } {
  const result = compileExpr(source, declarations);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const diagnostic = result.diagnostics[0];
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return { code: diagnostic.code, detail: diagnostic.detail };
}

describe('element access needs a binder', () => {
  it('refuses a row member read through the array, naming the path and the repair', () => {
    const diagnostic = refusal('f_rows.f_amount');
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.detail).toContain('f_rows.f_amount');
    expect(diagnostic.detail).toContain('a row has no identity until a binder names it');
    expect(diagnostic.detail).toContain('sum(r in f_rows: r.f_amount)');
  });

  it('refuses the same member inside an aggregate rather than mistyping the result', () => {
    // Accepting the path made `sum(f_rows.f_amount)` resolve the member to `integer` and then
    // refuse the aggregate as "requires a list, got integer" — a refusal about the wrong thing.
    const diagnostic = refusal('sum(f_rows.f_amount)');
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.detail).toContain('f_rows.f_amount');
  });

  it('refuses a comparison that reads a row member through the array', () => {
    expect(refusal('f_rows.f_code == "a"').code).toBe('TYPE_MISMATCH');
  });

  it('names the binder, not a member, for a scalar array', () => {
    // An integer array has no row, so the repair cannot be a projection of a member.
    const diagnostic = refusal('f_nums.foo');
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.detail).toContain('integer values');
    expect(diagnostic.detail).toContain('binder');
    expect(diagnostic.detail).not.toContain('sum(r in f_nums');
  });

  it('refuses a member read through a context array', () => {
    const context = {
      context: {
        roots: [
          {
            path: 'items',
            primitive: 'array' as const,
            items: { primitive: 'string' as const },
          },
        ],
      },
    };
    const result = compileExpr('context.items.code', { fields: [], ...context });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.detail).toContain('context.items.code');
    expect(result.diagnostics[0]?.detail).toContain('binder');
  });

  it('accepts the binder form and evaluates it', () => {
    const compiled = compileExpr('sum(r in f_rows: r.f_amount)', declarations);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const result = evaluateExpr(compiled.expression, twoRows);
    expect(result.kind).toBe('value');
    if (result.kind !== 'value') return;
    expect(result.value).toBe('3');
  });
});

describe('the compiler and the reader agree about a path', () => {
  const forms = [
    'f_rows.f_amount',
    'f_rows.f_code == "a"',
    'sum(f_rows.f_amount)',
    'sum(r in f_rows: r.f_amount)',
    'all(r in f_rows: r.f_code != "")',
    'count_where(r in f_rows: r.f_amount > 0)',
  ] as const;

  it.each(forms)('%s is refused or accepted-and-evaluated', (source) => {
    const result = compileExpr(source, declarations);
    if (!result.ok) {
      // A refusal must name the path it is about, so an author can act on it.
      expect(result.diagnostics[0]?.detail).toContain('f_rows');
      return;
    }
    const evaluation = evaluateExpr(result.expression, twoRows);
    expect(evaluation.kind, `${source} was accepted but failed`).not.toBe('failed');
  });
});

describe('a uniqueness key names one list of rows', () => {
  it('refuses the wrapped list and gives the form that evaluates', () => {
    const diagnostic = refusal('is_unique([f_rows], f_code)');
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.detail).toContain('is_unique(f_rows, f_code)');
  });

  it('refuses the wrapped composite key with the composite form', () => {
    expect(refusal('is_unique([f_rows], [f_code, f_amount])').detail).toContain(
      'is_unique(f_rows, [f_code, f_amount])',
    );
  });

  it('refuses the wrapped one-argument form', () => {
    // `is_unique([f_rows])` compares one element — the list itself — and a list has no domain
    // to compare in; it is refused rather than answered from a canonical spelling.
    expect(refusal('is_unique([f_rows])').code).toBe('TYPE_MISMATCH');
  });

  it('evaluates the correct key form to a decided answer on a two-row record', () => {
    const unique = compileExpr('is_unique(f_rows, f_code)', declarations);
    const duplicate = compileExpr('is_unique(f_rows, [f_code, f_amount])', declarations);
    expect(unique.ok && duplicate.ok).toBe(true);
    if (!unique.ok || !duplicate.ok) return;

    const distinct = evaluateExpr(unique.expression, twoRows);
    expect(distinct.kind === 'outcome' ? distinct.outcome : distinct.kind).toBe('PASS');

    const repeated = evaluateExpr(unique.expression, {
      values: { f_rows: [{ f_code: 'a' }, { f_code: 'a' }] },
    });
    expect(repeated.kind === 'outcome' ? repeated.outcome : repeated.kind).toBe('FAIL');

    const tuple = evaluateExpr(duplicate.expression, twoRows);
    expect(tuple.kind === 'outcome' ? tuple.outcome : tuple.kind).toBe('PASS');

    const repeatedTuple = evaluateExpr(duplicate.expression, {
      values: {
        f_rows: [
          { f_code: 'a', f_amount: 1 },
          { f_code: 'a', f_amount: 1 },
        ],
      },
    });
    expect(repeatedTuple.kind === 'outcome' ? repeatedTuple.outcome : repeatedTuple.kind).toBe(
      'FAIL',
    );
  });
});

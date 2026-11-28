import { describe, expect, it } from 'vitest';
import type { EvaluationInput, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { UNKNOWN, evaluateExpr } from '@azx-pbc/axiom-runtime';
import { compileExpr } from '@azx-pbc/axiom-compiler';

/**
 * `count_distinct(x in xs: key)`: the projection form of the distinct count.
 *
 * `EXPR-3.1.2` names `count_distinct` among the aggregates a comprehension may be an argument
 * of, and `EXPR-10.2.5` defines the count over the equality classes `is_unique` compares. The
 * comprehension therefore projects the key, and the fold must answer exactly what the list form
 * answers for the same values — otherwise one spelling of one question would have two answers.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_codes',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row' },
      fields: [
        { fieldId: 'f_row', primitive: 'string', control: 'text' },
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_ok', primitive: 'boolean', control: 'checkbox' },
      ],
    },
  ],
};

function value(source: string, input: EvaluationInput): unknown {
  const compiled = compileExpr(source, declarations);
  if (!compiled.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${compiled.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  const result = evaluateExpr(compiled.expression, input);
  if (result.kind === 'failed') {
    throw new Error(`\`${source}\` failed: ${result.diagnostic.code}`);
  }
  return result.value;
}

/** Three rows whose codes are A, A and B, and the declared list of those same codes. */
const rows: EvaluationInput = {
  values: {
    f_rows: [
      { f_row: 'r1', f_code: 'A', f_ok: true },
      { f_row: 'r2', f_code: 'A', f_ok: false },
      { f_row: 'r3', f_code: 'B', f_ok: true },
    ],
    f_codes: ['A', 'A', 'B'],
  },
};

describe('count_distinct over a comprehension', () => {
  it('counts the equality classes of the projected key', () => {
    expect(value('count_distinct(r in f_rows: r.f_code)', rows)).toBe(2);
  });

  it('agrees with the list form on the same values', () => {
    // The two spellings ask one question: a projection over the rows and a declared list of
    // the same codes must answer the same number, including when the list is smaller.
    for (const codes of [
      ['A', 'A', 'B'],
      ['A', 'B'],
      ['A', 'A'],
    ]) {
      const input: EvaluationInput = {
        values: {
          f_codes: codes,
          f_rows: codes.map((code, index) => ({
            f_row: `r${String(index)}`,
            f_code: code,
            f_ok: true,
          })),
        },
      };
      expect(value('count_distinct(r in f_rows: r.f_code)', input), JSON.stringify(codes)).toBe(
        value('count_distinct(f_codes)', input),
      );
    }
  });

  it('propagates an unknown element exactly as the list form does', () => {
    // `f_note` is declared but the record does not hold it, so both the written list and the
    // projection hold one undecided element. A count must not answer the decided remainder.
    const input: EvaluationInput = { values: {} };
    expect(value('count_distinct([f_note])', input)).toBe(UNKNOWN);
    expect(value('count_distinct(v in [f_note]: v)', input)).toBe(UNKNOWN);
  });

  it('drops a row whose filter fails and keeps the rest', () => {
    // The two-role form projects the key only where the predicate is true (`EXPR-10.1.4`).
    expect(value('count_distinct(r in f_rows: r.f_code if r.f_ok)', rows)).toBe(2);
    expect(
      value('count_distinct(r in f_rows: r.f_code if r.f_ok)', {
        values: {
          f_rows: [
            { f_row: 'r1', f_code: 'A', f_ok: false },
            { f_row: 'r2', f_code: 'B', f_ok: false },
          ],
        },
      }),
    ).toBe(0);
  });

  it('keeps the list-only form working', () => {
    expect(value('count_distinct(f_codes)', rows)).toBe(2);
    expect(value('count_distinct(f_codes)', { values: { f_codes: ['A', 'A', 'A'] } })).toBe(1);
  });

  it('refuses a projected key with no domain to compare in', () => {
    const result = compileExpr('count_distinct(r in f_rows: r)', declarations);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(result.diagnostics[0]?.detail).toContain('projected key');
    expect(result.diagnostics[0]?.detail).toContain('no domain to compare in');
  });
});

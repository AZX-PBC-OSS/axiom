import { describe, expect, it } from 'vitest';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import type { CompileExprResult, ExprDiagnostic } from '@azx-pbc/axiom-compiler';

/**
 * The operand contracts every aggregate states, including the ones the audit found missing.
 *
 * A compiler that admits an operand the language does not define a built-in over defers the
 * refusal to evaluation, where the same expression answers `UNKNOWN` on a populated value and
 * a plausible zero on an empty one. Each case here is a refusal at the door, with the form to
 * write in the repair (`EXPR-10.2.2`, `EXPR-10.2.5`).
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_open', primitive: 'array', control: 'tags' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_price', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
        {
          fieldId: 'f_marks',
          primitive: 'array',
          fields: [{ fieldId: 'f_points', primitive: 'decimal', control: 'decimal' }],
        },
        {
          fieldId: 'f_nested',
          primitive: 'array',
          fields: [{ fieldId: 'f_x', primitive: 'integer', control: 'integer' }],
        },
      ],
    },
  ],
};

function accepted(source: string): CompileExprResult & { ok: true } {
  const result = compileExpr(source, DECLARATIONS);
  if (!result.ok) {
    throw new Error(
      `expected \`${source}\` to compile, got ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result;
}

function refusal(source: string): ExprDiagnostic {
  const result = compileExpr(source, DECLARATIONS);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const [first] = result.diagnostics;
  if (first === undefined) throw new Error(`\`${source}\` was refused with no diagnostic`);
  return first;
}

describe('a value fold refuses an open list it can never decide', () => {
  it.each(['sum(f_open)', 'sum(f_open)'])('%s names the missing element type', (source) => {
    // An open list states no element domain, so a populated `sum` can only be UNKNOWN while an
    // empty one answered `0` — the two answers disagree for the same expression. The refusal
    // is the one `min`/`avg`/`first` already state (`EXPR-10.2.2`).
    const diagnostic = refusal(source);
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.detail).toContain('declared element type');
  });

  it.each(['all(f_open)', 'any(f_open)'])('%s names the missing element type', (source) => {
    // The list form folds each value's runtime outcome; an untyped element then reached
    // `statusOf` and raised `ENGINE_ERROR` instead of the expression being refused.
    const diagnostic = refusal(source);
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.detail).toContain('declared boolean element type');
  });

  it('still admits the empty literal, whose zero is the documented identity', () => {
    expect(accepted('sum([])').expression.expr.kind).toBe('call');
    expect(accepted('sum([])').expression.expr.kind).toBe('call');
    expect(accepted('all([])').expression.expr.kind).toBe('call');
    expect(accepted('any([])').expression.expr.kind).toBe('call');
  });
});

describe('the two-argument is_unique key is a primitive value', () => {
  it.each(['is_unique(f_rows, [f_nested])', 'is_unique(f_rows, f_marks)'])(
    '%s refuses a composite key',
    (source) => {
      // The one-argument form and the comprehension form already refuse a key with no domain
      // to compare in; the two-argument form silently compared canonical JSON instead, which
      // is the spelling equality the checker says uniqueness must not use (`EXPR-10.2.5`).
      const diagnostic = refusal(source);
      expect(diagnostic.code).toBe('TYPE_MISMATCH');
      expect(diagnostic.detail).toContain('has no domain to compare in');
      expect(diagnostic.detail).toContain('is_unique(r in xs: r.key)');
    },
  );

  it('keeps a primitive key, money included', () => {
    // Money is primitive and its equality is declared by currency and scale, so the key has a
    // domain to compare in and stays admitted; this is stated rather than left to chance.
    expect(accepted('is_unique(f_rows, f_code)').expression.expr.kind).toBe('call');
    expect(accepted('is_unique(f_rows, f_price)').expression.expr.kind).toBe('call');
    expect(accepted('is_unique(f_rows, [f_code, f_amount])').expression.expr.kind).toBe('call');
  });

  it('refuses a key read from an open list', () => {
    const diagnostic = refusal('is_unique(f_open, [f_code])');
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.detail).toContain('declared element type');
  });
});

import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * Every repair the checker emits is itself a compiling expression.
 *
 * `arity.ts` promises that "each repair is a complete expression, so the diagnostics-repair gate
 * can parse it", and `EXPR-18.1.4` requires each code's fix to be stated. A repair that names an
 * operator that refuses the operand — the array-member refusal used to spell
 * `sum(r in f_rows: r.f_code)` for a string member — is worse than no repair: the author pastes
 * it and meets a second `TYPE_MISMATCH`.
 *
 * The gate never imports the repair tables; it reads the sentence a refusal actually produced and
 * compiles the quoted expression, so a table and the sentence it renders cannot drift apart.
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_points', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_reading', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_ok', primitive: 'boolean', control: 'switch' },
        { fieldId: 'f_when', primitive: 'date', control: 'date' },
        { fieldId: 'f_fee', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
        {
          fieldId: 'f_nested',
          primitive: 'record',
          fields: [{ fieldId: 'f_inner', primitive: 'integer', control: 'integer' }],
        },
      ],
    },
    // The placeholder names the arity repairs use, each declared in the type its repair needs.
    { fieldId: 'x', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'y', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'a', primitive: 'integer', control: 'integer' },
    { fieldId: 'b', primitive: 'integer', control: 'integer' },
    { fieldId: 's', primitive: 'string', control: 'text' },
    { fieldId: 'p', primitive: 'string', control: 'text' },
    { fieldId: 'low', primitive: 'integer', control: 'integer' },
    { fieldId: 'high', primitive: 'integer', control: 'integer' },
  ],
};

/** The first quoted expression a refusal tells the author to `write`. */
function quotedRepair(source: string): string {
  const result = compileExpr(source, DECLARATIONS);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const detail = result.diagnostics[0]?.detail ?? '';
  const match = /write `([^`]+)`/.exec(detail);
  if (match?.[1] === undefined) {
    throw new Error(`the refusal for \`${source}\` states no repair: ${detail}`);
  }
  return match[1];
}

function expectRepairCompiles(source: string): void {
  const repair = quotedRepair(source);
  const compiled = compileExpr(repair, DECLARATIONS);
  if (!compiled.ok) {
    const [diagnostic] = compiled.diagnostics;
    throw new Error(
      `the repair \`${repair}\` for \`${source}\` does not compile: ${diagnostic?.code ?? 'unknown'} ${diagnostic?.detail ?? ''}`,
    );
  }
}

describe('an emitted repair compiles as written', () => {
  it.each([
    'f_rows.f_code == "x"',
    'f_rows.f_points == 1',
    'f_rows.f_reading == decimal "1"',
    'f_rows.f_ok == true',
    'f_rows.f_when == date "2026-01-01"',
    'f_rows.f_fee == f_rows.f_fee',
  ])('offers a compiling projection for %s', (source) => {
    expect(() => expectRepairCompiles(source)).not.toThrow();
  });

  it('offers only the binder form for a member no fold reads', () => {
    const result = compileExpr('f_rows.f_nested == 1', DECLARATIONS);
    if (result.ok) throw new Error('expected the member read to be refused');
    const detail = result.diagnostics[0]?.detail ?? '';
    expect(detail).toContain('$it.f_nested');
    expect(detail).not.toContain('write `first(');
  });

  it.each([
    'round(x)',
    'round_up(x)',
    'round_down(x)',
    'round_even(x)',
    'pow(x)',
    'money_from_minor(x)',
    'between(x, low)',
    'starts_with(s)',
    'ends_with(s)',
    'contains(s)',
  ])('offers a compiling short-call repair for %s', (source) => {
    expect(() => expectRepairCompiles(source)).not.toThrow();
  });
});

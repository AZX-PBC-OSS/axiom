import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import type { CompiledField, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * Record unification across `if` (and `??`) requires the same members.
 *
 * Returning the left branch's fields made `if(flag, {p}, {q}).p` typecheck while the else branch
 * never had a `p`: the rule then answered `UNKNOWN` on the branch the checker had just proved.
 * `EXPR-6.1.6` asks for a common type, and two closed records with different members have none.
 */

const field = (
  fieldId: string,
  primitive: CompiledField['primitive'],
  extra: Partial<CompiledField> = {},
): CompiledField => ({ fieldId, primitive, ...extra });

const record = (fieldId: string, fields: readonly CompiledField[]): CompiledField =>
  field(fieldId, 'record', { fields });

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    field('f_flag', 'boolean'),
    record('f_a', [field('p', 'integer')]),
    record('f_a2', [field('p', 'integer')]),
    record('f_b', [field('q', 'integer')]),
    record('f_money_aud', [field('m', 'money', { currency: 'AUD', scale: 2 })]),
    record('f_money_nzd', [field('m', 'money', { currency: 'NZD', scale: 2 })]),
    record('f_nested_integer', [record('n', [field('v', 'integer')])]),
    record('f_nested_decimal', [record('n', [field('v', 'decimal')])]),
    field('f_rows_a', 'array', { fields: [field('r_code', 'string')] }),
    field('f_rows_b', 'array', { fields: [field('r_code', 'integer')] }),
  ],
};

function refusal(source: string): { code: string; detail: string } {
  const result = compileExpr(source, DECLARATIONS);
  if (result.ok) throw new Error(`expected \`${source}\` to be refused`);
  const [diagnostic] = result.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  return { code: diagnostic.code, detail: diagnostic.detail };
}

describe('two closed records unify only when their members agree', () => {
  it.each([
    'if(f_flag, f_a, f_b).p == 1',
    'if(f_flag, f_a, f_b) ?? f_a',
    'if(f_flag, f_money_aud, f_money_nzd) == if(f_flag, f_money_aud, f_money_nzd)',
    'if(f_flag, f_nested_integer, f_nested_decimal) == if(f_flag, f_a, f_a)',
    'if(f_flag, [f_a], [f_b]) == [f_a]',
  ])('refuses %s', (source) => {
    expect(refusal(source).code).toMatch(/TYPE_MISMATCH|UNKNOWN_IDENTIFIER/);
  });

  it('refuses a record-array pair whose row members differ', () => {
    const result = compileExpr('f_rows_a == f_rows_b', DECLARATIONS);
    expect(result.ok).toBe(false);
  });

  it('still unifies two records that state the same members', () => {
    const result = compileExpr('if(f_flag, f_a, f_a2).p == 1', DECLARATIONS);
    expect(result.ok).toBe(true);
  });

  it('names the branches when the common type does not exist', () => {
    expect(refusal('if(f_flag, f_a, f_b).p == 1').detail).toContain(
      '`if` branches must share one type',
    );
  });
});

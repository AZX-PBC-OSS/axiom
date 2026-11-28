import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * A deprecated built-in still compiles and still evaluates; the compiler only says so.
 *
 * `member` is the first registry entry. The direct call is the compiled form of the postfix read
 * (`EXPR-7.1.5`), so the warning points at the source form and leaves the artifact untouched. The
 * control writes `f_record.f_name`, the form the deprecation recommends, and receives no warning.
 */

const FIELDS = [
  {
    fieldId: 'f_record',
    primitive: 'record',
    fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
  },
  { fieldId: 'f_out', primitive: 'string', control: 'text' },
] as const;

function document(expr: string): string {
  return JSON.stringify({
    schemaId: 'deprecated_builtin',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules: [
      {
        ruleId: 'r_member',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_out',
        evaluateOn: 'client',
        expr,
      },
    ],
  });
}

describe('a deprecated built-in', () => {
  it('compiles with a warning rather than a refusal, naming the replacement', () => {
    const result = compile(document('member(f_record, "f_name")'));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toHaveLength(1);
    const [warning] = result.warnings;
    expect(warning?.code).toBe('DEPRECATED_BUILTIN');
    expect(warning?.path).toBe('$.rules[0].expr');
    expect(warning?.detail).toContain('member');
    expect(warning?.detail).toContain('deprecated since 0.0.1');
    expect(warning?.suggestions[0]).toContain('f_record.f_name');
    expect(warning?.offsetSource).toBe('expression');
  });

  it('keeps answering the call at evaluation, because the artifact still contains it', () => {
    const result = compile(document('member(f_record, "f_name")'));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const report = evaluate(result.schema, { values: { f_record: { f_name: 'x' } } }, {});
    expect(report.rules[0]?.value).toBe('x');
  });

  it('does not warn about the source form it recommends', () => {
    const result = compile(document('f_record.f_name'));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * `is_unique` accepts a computed key through its comprehension form.
 *
 * The keyed form `is_unique(xs, key)` names a member path, but `is_unique(x in xs: projection)`
 * compares whatever the projection evaluates to, so a concatenated, normalised or derived key is
 * expressible. This is the behaviour `docs/integration/adoption-limits.md` item 10 states cannot
 * be written.
 */

/** One projection: `$it.f_code + $it.f_part`, a key no single member states. */
const COMPUTED_KEY = {
  kind: 'comprehension',
  binder: { name: 'x' },
  source: { kind: 'path', path: 'f_rows' },
  valueExpr: {
    kind: 'call',
    op: '+',
    args: [
      { kind: 'path', path: '$it.f_code' },
      { kind: 'path', path: '$it.f_part' },
    ],
  },
} as const;

function document(): string {
  return JSON.stringify({
    schemaId: 's_is_unique_computed',
    schemaVersion: 1,
    exprVersion: 1,
    messages: { m: { en: 'Codes must differ.' } },
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_part', primitive: 'string', control: 'text' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_unique',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm',
        expr: { kind: 'call', op: 'is_unique', args: [COMPUTED_KEY] },
      },
    ],
  });
}

function statusOf(rows: readonly Record<string, string>[]): string | undefined {
  const compiled = compile(document());
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  const report = evaluate(compiled.schema, { values: { f_rows: rows } }, {});
  return report.rules[0]?.status;
}

describe('is_unique over a computed key', () => {
  it('compiles and decides a duplicate the members do not state', () => {
    // `AB` + `C` and `A` + `BC` are the same key, while every member value differs.
    expect(
      statusOf([
        { f_key: 'k1', f_code: 'AB', f_part: 'C' },
        { f_key: 'k2', f_code: 'A', f_part: 'BC' },
      ]),
    ).toBe('FAIL');
  });

  it('passes when every computed key differs', () => {
    expect(
      statusOf([
        { f_key: 'k1', f_code: 'AB', f_part: 'C' },
        { f_key: 'k2', f_code: 'A', f_part: 'BD' },
      ]),
    ).toBe('PASS');
  });
});

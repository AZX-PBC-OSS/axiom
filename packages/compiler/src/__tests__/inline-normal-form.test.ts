import { describe, expect, it } from 'vitest';
import { compile, compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluate, readArtifact } from '@azx-pbc/axiom-runtime';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * The artifact's normal form: `in` over text is `contains` in the emitted slot.
 *
 * `compareType` rewrites the comparison in place, which reaches the artifact only while the
 * checker reads the same object the parser built. `inlineExpression` builds a substituted copy
 * for the value and lint passes, so the checker must type the emitted node: a document whose
 * `in` right operand is a pure computed field then carries the canonical call, not the
 * source-only spelling the runtime refuses with `ENGINE_ERROR`.
 */

const MESSAGES = { m: { en: 'A message.' } } as const;

function document(rules: readonly unknown[]): string {
  return JSON.stringify({
    schemaId: 'inline_normal_form',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_s', primitive: 'string', control: 'text' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ],
    messages: MESSAGES,
    rules,
  });
}

const declarative = {
  ruleId: 'r_note',
  kind: 'compute',
  scope: 'field',
  fieldId: 'f_note',
  evaluateOn: 'client',
  expr: '"abc"',
} as const;

const check = {
  ruleId: 'r_check',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_s',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm',
  expr: '"a" in f_note',
} as const;

describe('the document normal form survives inlining', () => {
  it('emits the contains call for a plain declared field', () => {
    const declarations: ExpressionDeclarations = {
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
    };
    const result = compileExpr('"a" in f_note', declarations);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.expression.expr).toMatchObject({ kind: 'call', op: 'contains' });
  });

  it('emits the contains call when the right operand is a pure computed field', () => {
    const result = compile(document([declarative, check]));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const rule = (result.schema.rules ?? []).find((entry) => entry.ruleId === 'r_check');
    expect(rule).toBeDefined();
    expect(rule?.expr).toMatchObject({ kind: 'call', op: 'contains' });
  });

  it('evaluates without an engine error when the right operand is a pure computed field', () => {
    const result = compile(document([declarative, check]));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    // Admission is the other check a host's artifact passes, so the defect is only real if the
    // artifact is admitted as well as compiled.
    expect(readArtifact(result.schema).ok).toBe(true);
    const report = evaluate(result.schema, { values: { f_s: 'abc' } }, {});
    expect(report.diagnostics.filter((entry) => entry.code === 'ENGINE_ERROR')).toEqual([]);
  });
});

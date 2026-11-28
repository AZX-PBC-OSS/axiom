import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type { EvaluationInput, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * A list compares by the equality rule, member by member.
 *
 * `EXPR-5.1.10` compares integer and decimal numerically, `EXPR-6.1.3` unifies
 * `list<integer>` with `list<decimal>` to `list<decimal>`, and `EXPR-10.1.1` states that `in`
 * uses the rule "exactly as it applies to a list literal". Comparing the wire arrays answered
 * `false` where the compiler had proved one element type — a decision, not a refusal.
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    {
      fieldId: 'f_amounts',
      primitive: 'array',
      items: { primitive: 'decimal' },
      control: 'decimal',
    },
    { fieldId: 'f_ints', primitive: 'array', items: { primitive: 'integer' }, control: 'integer' },
    { fieldId: 'f_names', primitive: 'array', items: { primitive: 'string' }, control: 'text' },
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
  ],
};

function evaluateValue(source: string, values: EvaluationInput['values']): unknown {
  const compiled = compileExpr(source, DECLARATIONS);
  if (!compiled.ok) {
    const [diagnostic] = compiled.diagnostics;
    throw new Error(
      `\`${source}\` was refused: ${diagnostic?.code ?? 'unknown'} ${diagnostic?.detail ?? ''}`,
    );
  }
  const result = evaluateExpr(compiled.expression, { values });
  if (result.kind === 'failed') {
    throw new Error(
      `\`${source}\` failed: ${result.diagnostic.code} ${JSON.stringify(result.diagnostic.params ?? {})}`,
    );
  }
  return result.value;
}

describe('list equality under the equality rule', () => {
  it.each([
    ['[decimal "1"] == [1]', {}, true],
    ['f_amounts == [1, 2]', { f_amounts: ['1', '2'] }, true],
    ['f_amounts == f_ints', { f_amounts: ['1', '2'], f_ints: [1, 2] }, true],
    ['f_amounts != [1, 2]', { f_amounts: ['1', '2'] }, false],
    ['f_amounts == [1, 3]', { f_amounts: ['1', '2'] }, false],
    ['f_amounts == [1]', { f_amounts: ['1', '2'] }, false],
  ])('%s decides %j as %j', (source, values, expected) => {
    expect(evaluateValue(source, values)).toBe(expected);
  });

  it('still refuses to coerce text to a number', () => {
    // `unify(string, decimal)` has no common type, so `"1" in f_amounts` is a compile refusal
    // rather than a membership the equality rule could answer.
    const compiled = compileExpr('"1" in f_amounts', DECLARATIONS);
    expect(compiled.ok).toBe(false);
  });

  it('refuses two lists whose element types do not unify', () => {
    const compiled = compileExpr('f_names == f_amounts', DECLARATIONS);
    expect(compiled.ok).toBe(false);
  });
});

describe('membership over a declared array', () => {
  it.each([
    ['1 in f_amounts', { f_amounts: ['1', '2'] }, true],
    ['f_count in f_amounts', { f_amounts: ['1', '2'], f_count: 2 }, true],
    ['3 in f_amounts', { f_amounts: ['1', '2'] }, false],
  ])('%s decides %j as %j', (source, values, expected) => {
    expect(evaluateValue(source, values)).toBe(expected);
  });
});

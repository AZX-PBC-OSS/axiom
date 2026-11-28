import { describe, expect, it } from 'vitest';
import { evaluateExpr } from '../index.js';
import type { CompiledExpression, ExprNode } from '../index.js';

/**
 * Membership holds a list literal to the element budget.
 *
 * The `in` list-literal branch evaluated every member without asking the allowance, so a
 * hand-built literal above the 10,000-element floor answered membership while the same literal
 * inside `sum` was refused before its first member was bound. Both now call `refuseElements`.
 */

const ITEMS = 10_001;

const DECLARATIONS = { fields: [] };

function literal(value: number): ExprNode {
  return { kind: 'literal', domain: 'integer', value };
}

function bigList(): ExprNode {
  return {
    kind: 'list',
    items: Array.from({ length: ITEMS }, (_, index) => literal(index % 2)),
  };
}

function run(expr: ExprNode): ReturnType<typeof evaluateExpr> {
  const compiled: CompiledExpression = { exprVersion: 1, expr, declarations: DECLARATIONS };
  return evaluateExpr(compiled, { values: {} });
}

function refusalOf(expr: ExprNode): ReturnType<typeof evaluateExpr> {
  const result = run(expr);
  expect(result.kind).toBe('failed');
  return result;
}

describe('a hand-built membership literal', () => {
  it('holds a membership literal to the element budget', () => {
    const result = refusalOf({
      kind: 'compare',
      op: 'in',
      args: [literal(1), bigList()],
    });
    if (result.kind !== 'failed') return;
    expect(result.diagnostic.code).toBe('COST_BUDGET_EXCEEDED');
    expect(result.diagnostic.params?.['dimension']).toBe('comprehension_elements');
  });

  it('refuses the same literal inside sum', () => {
    const result = refusalOf({ kind: 'call', op: 'sum', args: [bigList()] });
    if (result.kind !== 'failed') return;
    expect(result.diagnostic.code).toBe('COST_BUDGET_EXCEEDED');
    expect(result.diagnostic.params?.['dimension']).toBe('comprehension_elements');
  });
});

import { describe, expect, it } from 'vitest';
import { evaluate, evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  CompiledExpression,
  CompiledSchema,
  ExprNode,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';

/**
 * `between`, `to_string(money)` and `add_minutes`: the two range boundaries, the amount text
 * and the instant shift, each decided by the value the evaluator is handed.
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_missing', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_at', primitive: 'instant', control: 'datetime' },
    { fieldId: 'f_fee', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
  ],
};

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const literal = (domain: 'decimal' | 'integer' | 'instant', value: string | number): ExprNode =>
  ({
    kind: 'literal',
    domain,
    value,
  }) as ExprNode;

function call(op: string, ...args: ExprNode[]): ExprNode {
  return { kind: 'call', op, args } as ExprNode;
}

function evaluateSource(expr: ExprNode, values: Record<string, unknown>) {
  const expression: CompiledExpression = { exprVersion: 1, declarations: DECLARATIONS, expr };
  return evaluateExpr(expression, { values }, {});
}

describe('between', () => {
  const ranged = (): ExprNode =>
    call('between', path('f_amount'), literal('decimal', '100'), literal('decimal', '200'));

  it('includes its lower bound', () => {
    const result = evaluateSource(ranged(), { f_amount: '100' });
    expect(result.kind === 'outcome' ? result.value : result.kind).toBe(true);
  });

  it('includes its upper bound', () => {
    const result = evaluateSource(ranged(), { f_amount: '200' });
    expect(result.kind === 'outcome' ? result.value : result.kind).toBe(true);
  });

  it('excludes a value just outside either bound', () => {
    for (const value of ['99.99', '200.01']) {
      const result = evaluateSource(ranged(), { f_amount: value });
      expect(result.kind === 'outcome' ? result.value : result.kind, value).toBe(false);
    }
  });

  it('makes an undecided bound undecided rather than false', () => {
    const undecided = call(
      'between',
      path('f_amount'),
      path('f_missing'),
      literal('decimal', '200'),
    );
    const result = evaluateSource(undecided, { f_amount: '150' });
    expect(result.kind === 'outcome' ? result.outcome : result.kind).toBe('UNKNOWN');
  });
});

describe('to_string over money', () => {
  it('renders the amount at its declared scale with no currency symbol', () => {
    const expression: CompiledExpression = {
      exprVersion: 1,
      declarations: DECLARATIONS,
      expr: call('to_string', path('f_fee')),
    };
    const result = evaluateExpr(
      expression,
      { values: { f_fee: { minor: '1050', currency: 'AUD', scale: 2 } } },
      {},
    );
    expect(result.kind === 'value' ? result.value : result.kind).toBe('10.50');
  });
});

describe('add_minutes', () => {
  function schema(expr: ExprNode): CompiledSchema {
    return {
      schemaId: 'surface_additions',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [...(DECLARATIONS.fields ?? [])],
      rules: [
        {
          ruleId: 'r_check',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr,
        },
      ],
      messages: {},
    };
  }

  it('advances an instant across a day boundary exactly', () => {
    const report = evaluate(
      schema({
        kind: 'compare',
        op: '==',
        args: [
          call('add_minutes', path('f_at'), literal('integer', 45)),
          literal('instant', '2026-02-01T00:15:00.000Z'),
        ],
      }),
      { values: { f_at: '2026-01-31T23:30:00.000Z' } },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
  });

  it('refuses a result past the four-digit year ceiling', () => {
    const report = evaluate(
      schema({
        kind: 'compare',
        op: '==',
        args: [
          call('add_minutes', path('f_at'), literal('integer', 2)),
          literal('instant', '0000-01-01T00:00:00.000Z'),
        ],
      }),
      { values: { f_at: '9999-12-31T23:59:00.000Z' } },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.some((entry) => entry.code === 'ENGINE_ERROR')).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { evaluateExpr } from '../index.js';
import type {
  CallOperator,
  CompiledExpression,
  EvaluationInput,
  ExprEvaluation,
  ExprNode,
} from '../index.js';

/**
 * A produced list carries the operand's element domain, so an empty copy still folds as money.
 *
 * `reverse`, `slice` and `filter` state each kept element's domain, and an empty list states
 * none. `sum` then read the absent domain as numeric and answered decimal `0` for a list declared
 * `list<money<AUD,2>>`. The operand's declared element domain now travels beside the per-element
 * domains; an unknown element domain stays numeric only for a list *literal*, which is the type
 * an empty literal states.
 */

const DECLARATIONS = {
  fields: [
    {
      fieldId: 'f_amounts',
      primitive: 'array' as const,
      items: { primitive: 'money' as const, currency: 'AUD', scale: 2 },
    },
  ],
};

function path(value: string): ExprNode {
  return { kind: 'path', path: value };
}

function integer(value: number): ExprNode {
  return { kind: 'literal', domain: 'integer', value };
}

function money(minor: string): unknown {
  return { minor, currency: 'AUD', scale: 2 };
}

function call(op: CallOperator, args: readonly ExprNode[]): ExprNode {
  return { kind: 'call', op, args };
}

function sum(operand: ExprNode): ExprNode {
  return call('sum', [operand]);
}

function run(expr: ExprNode, values: EvaluationInput['values']): ExprEvaluation {
  const compiled: CompiledExpression = { exprVersion: 1, expr: expr, declarations: DECLARATIONS };
  return evaluateExpr(compiled, { values });
}

function valueOf(expr: ExprNode, values: EvaluationInput['values']): unknown {
  const result = run(expr, values);
  if (result.kind === 'failed') {
    throw new Error(result.diagnostics.map((entry) => entry.code).join(' | '));
  }
  return result.value;
}

describe('an empty list declared over money', () => {
  it('is undetermined when read directly', () => {
    expect(valueOf(sum(path('f_amounts')), { f_amounts: [] })).toEqual({
      undetermined: 'UNKNOWN',
    });
  });

  it('stays undetermined through reverse', () => {
    expect(valueOf(sum(call('reverse', [path('f_amounts')])), { f_amounts: [] })).toEqual({
      undetermined: 'UNKNOWN',
    });
  });

  it('stays undetermined through filter', () => {
    const kept = call('filter', [
      {
        kind: 'comprehension',
        binder: { name: 'x' },
        source: path('f_amounts'),
        predicate: { kind: 'literal', domain: 'boolean', value: true },
      },
    ]);
    expect(valueOf(sum(kept), { f_amounts: [] })).toEqual({ undetermined: 'UNKNOWN' });
  });

  it('stays undetermined through slice', () => {
    expect(
      valueOf(sum(call('slice', [path('f_amounts'), integer(0), integer(0)])), {
        f_amounts: [],
      }),
    ).toEqual({ undetermined: 'UNKNOWN' });
  });

  it('still sums a non-empty copy as money', () => {
    const values = { f_amounts: [money('100'), money('250')] };
    expect(valueOf(sum(call('reverse', [path('f_amounts')])), values)).toEqual(money('350'));
    expect(
      valueOf(sum(call('slice', [path('f_amounts'), integer(0), integer(2)])), values),
    ).toEqual(money('350'));
  });
});

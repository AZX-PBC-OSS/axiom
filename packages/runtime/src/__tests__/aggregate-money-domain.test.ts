import { describe, expect, it } from 'vitest';
import { evaluate, evaluateExpr } from '@azx-pbc/axiom-runtime';
import { compile } from '@azx-pbc/axiom-compiler';
import type {
  CompiledExpression,
  EvaluationInput,
  ExprNode,
  ExpressionDeclarations,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * Money arithmetic and `sum` over money, decided by the value's own currency and scale.
 *
 * The compiler admits `+`, `-` and `sum` on money when the spelling is one static type; an
 * `unknown` slot defers the decision to the value the evaluator is handed, and a real
 * mismatch there is one loud `ENGINE_ERROR` that names both spellings — never a partial
 * total in an unstated currency.
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_aud', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    { fieldId: 'f_nzd', primitive: 'money', currency: 'NZD', scale: 2, control: 'money' },
    { fieldId: 'f_any', primitive: 'money', control: 'money' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_limit', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
        { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
};

function money(minor: string, currency = 'AUD', scale = 2): WireValue {
  return { minor, currency, scale };
}

const path = (value: string): ExprNode => ({ kind: 'path', path: value });

function expression(expr: ExprNode): CompiledExpression {
  return { exprVersion: 1, declarations: DECLARATIONS, expr };
}

/** `op(r in f_rows: r.member)`. */
function projected(op: 'sum', member: string): ExprNode {
  return {
    kind: 'call',
    op,
    args: [
      {
        kind: 'comprehension',
        binder: { name: 'r' },
        source: path('f_rows'),
        valueExpr: path(`r.${member}`),
      },
    ],
  };
}

function run(expr: ExprNode, values: EvaluationInput['values']): unknown {
  const result = evaluateExpr(expression(expr), { values });
  return result.kind === 'value' || result.kind === 'outcome' ? result.value : result.diagnostics;
}

describe('`+` and `-` on money', () => {
  it('adds and subtracts two amounts of one spelling', () => {
    expect(
      run(
        { kind: 'call', op: '+', args: [path('f_aud'), path('f_aud')] },
        { f_aud: money('1250') },
      ),
    ).toEqual(money('2500'));
    expect(
      run(
        { kind: 'call', op: '-', args: [path('f_aud'), path('f_aud')] },
        { f_aud: money('1250') },
      ),
    ).toEqual(money('0'));
  });

  it('refuses an unknown spelling whose value disagrees', () => {
    const result = evaluateExpr(
      expression({ kind: 'call', op: '+', args: [path('f_any'), path('f_aud')] }),
      { values: { f_any: money('100', 'NZD'), f_aud: money('100') } },
    );
    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') return;
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['ENGINE_ERROR']);
  });

  it('adds an unknown spelling whose value agrees', () => {
    expect(
      run(
        { kind: 'call', op: '+', args: [path('f_any'), path('f_aud')] },
        {
          f_any: money('100'),
          f_aud: money('250'),
        },
      ),
    ).toEqual(money('350'));
  });

  it('still refuses multiplication on money', () => {
    const result = evaluateExpr(
      expression({ kind: 'call', op: '*', args: [path('f_aud'), path('f_aud')] }),
      { values: { f_aud: money('100') } },
    );
    expect(result.kind).toBe('failed');
  });
});

describe('sum over money', () => {
  it('sums a projected money column into money', () => {
    expect(
      run(projected('sum', 'f_limit'), {
        f_rows: [{ f_limit: money('100') }, { f_limit: money('250') }],
      }),
    ).toEqual(money('350'));
  });

  it('sums a money list literal into money', () => {
    expect(
      run(
        {
          kind: 'call',
          op: 'sum',
          args: [{ kind: 'list', items: [path('f_aud'), path('f_aud')] }],
        },
        { f_aud: money('100') },
      ),
    ).toEqual(money('200'));
  });

  it('refuses two currencies in one list', () => {
    const result = evaluateExpr(
      expression({
        kind: 'call',
        op: 'sum',
        args: [{ kind: 'list', items: [path('f_aud'), path('f_nzd')] }],
      }),
      { values: { f_aud: money('100'), f_nzd: money('100', 'NZD') } },
    );
    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') return;
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['ENGINE_ERROR']);
  });

  it('keeps an empty money sum undetermined', () => {
    expect(run(projected('sum', 'f_limit'), { f_rows: [] })).toEqual({
      undetermined: 'UNKNOWN',
    });
  });

  it('sums integers into decimal text', () => {
    expect(run(projected('sum', 'f_count'), { f_rows: [{ f_count: 1 }, { f_count: 2 }] })).toBe(
      '3',
    );
  });
});

describe('the money literal and the constructor are one value', () => {
  function document(expr: string): string {
    return JSON.stringify({
      schemaId: 'money_literal_twin',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_budget', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
      ],
      messages: { m_check: { en: 'Check.' } },
      rules: [
        {
          ruleId: 'r_check',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_check',
          expr,
        },
      ],
    });
  }

  function statuses(expr: string, minor: string): readonly string[] {
    const compiled = compile(document(expr));
    if (!compiled.ok) throw new Error(compiled.diagnostics.map((d) => d.detail).join(' | '));
    const report = evaluate(
      compiled.schema,
      { values: { f_budget: { minor, currency: 'AUD', scale: 2 } } },
      {},
    );
    return report.rules.map((rule) => `${rule.status}:${rule.fields?.length ?? 0}`);
  }

  it('denotes the value money_from_minor builds, proved by the language equality', () => {
    const compiled = compile(
      document('money "5000.00" "AUD" == money_from_minor(decimal "500000", "AUD", 2, "half_up")'),
    );
    if (!compiled.ok) throw new Error(compiled.diagnostics.map((d) => d.detail).join(' | '));
    const report = evaluate(compiled.schema, { values: {} }, {});
    expect(report.rules[0]?.status).toBe('PASS');
  });

  it('decides a threshold identically on both sides of the boundary', () => {
    const literal = 'f_budget <= money "5000.00" "AUD"';
    const constructor = 'f_budget <= money_from_minor(decimal "500000", "AUD", 2, "half_up")';
    // The reports are not byte-identical: `ruleHash` binds the expression text, and the two
    // spellings are two expressions with one value. What must agree is the verdict and the
    // projection.
    for (const minor of ['500000', '500001']) {
      expect(statuses(literal, minor)).toEqual(statuses(constructor, minor));
    }
    expect(statuses(literal, '500000')).toEqual(['PASS:1']);
    expect(statuses(literal, '500001')).toEqual(['FAIL:1']);
  });
});

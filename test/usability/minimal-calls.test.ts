import { describe, expect, it } from 'vitest';
import {
  createEngine,
  evaluate,
  evaluateGate,
  evaluateExpr,
  explain,
} from '@azx-pbc/axiom-runtime';
import type { CompiledExpression, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * The calls a host writes first, written the way the guides write them.
 *
 * Every entry defaults the environment and the ports it does not need, so the canonical
 * `evaluate(compiled, { values })` compiles and returns the same report as the explicit call.
 * This case is a typecheck gate as much as a behaviour one: making `env` required again fails
 * `pnpm typecheck` here rather than only in a host's first integration.
 */

const AMOUNT: ExprNode = { kind: 'path', path: 'f_amount' };
const GREATER_THAN_ZERO: ExprNode = {
  kind: 'compare',
  op: '>',
  args: [AMOUNT, { kind: 'literal', domain: 'decimal', value: '0' }],
};

function schemaOf(): CompiledSchema {
  return {
    schemaId: 'test_minimal_calls',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
    rules: [
      {
        ruleId: 'r_amount',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'validate.amount',
        expr: GREATER_THAN_ZERO,
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'gate.submit',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_rule_ok',
              messageKey: 'gate.rule_ok',
              expr: {
                kind: 'call',
                op: 'rule_ok',
                args: [{ kind: 'literal', domain: 'string', value: 'r_amount' }],
              },
            },
          ],
        },
      },
    ],
  };
}

function comparisonOf(): CompiledExpression {
  // Two literals, so the expression decides without a declaration: this case is about the call
  // shape, not about resolution.
  return {
    exprVersion: 1,
    expr: {
      kind: 'compare',
      op: '>',
      args: [
        { kind: 'literal', domain: 'decimal', value: '1' },
        { kind: 'literal', domain: 'decimal', value: '0' },
      ],
    },
    declarations: {},
  };
}

describe('the minimal call a guide shows', () => {
  it('evaluates with no environment stated, and equals the explicit empty environment', () => {
    const compiled = schemaOf();
    const minimal = evaluate(compiled, { values: { f_amount: '1' } });
    const explicit = evaluate(compiled, { values: { f_amount: '1' } }, {});
    expect(JSON.stringify(minimal)).toBe(JSON.stringify(explicit));
    expect(minimal.rules.map((rule) => rule.status)).toEqual(['PASS', 'PASS']);
  });

  it('explains with no environment stated', () => {
    const explanation = explain(schemaOf(), { values: { f_amount: '1' } });
    expect(explanation.schemaId).toBe('test_minimal_calls');
    expect(explanation.rules.map((rule) => rule.ruleId)).toEqual(['r_amount', 'r_gate']);
  });

  it('evaluates the gate with no environment and no overrides stated', () => {
    const gate = evaluateGate(schemaOf(), { values: { f_amount: '1' } });
    expect(gate.report.schemaId).toBe('test_minimal_calls');
    // No overrides were supplied, so nothing may be reported as accepted.
    expect(gate.overrides).toEqual({ accepted: [], refused: [] });
  });

  it('evaluates one expression with no environment stated', () => {
    const evaluation = evaluateExpr(comparisonOf(), { values: {} });
    expect(evaluation.kind).toBe('outcome');
    if (evaluation.kind !== 'outcome') throw new Error('the expression decided nothing');
    expect(evaluation.outcome).toBe('PASS');
  });

  it('opens a session with no ports, because every port is optional', () => {
    const engine = createEngine(schemaOf(), { input: { values: { f_amount: '1' } } });
    expect(engine.report().schemaId).toBe('test_minimal_calls');
    expect(engine.values()).toEqual({ f_amount: '1' });
  });
});

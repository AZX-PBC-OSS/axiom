import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type {
  CompiledRule,
  CompiledSchema,
  EvaluationReport,
  ExprNode,
} from '@azx-pbc/axiom-runtime';

/**
 * The step folds as gate predicates, end to end: `rule_ok_in`, `no_blocking_in` and
 * `required_in` (`RULES-1.1.12`).
 *
 * The folds themselves are exercised by `step-scope.test.ts`; these cases prove the names
 * are wired to the runner's host, so a gate can ask one question about a whole step and the
 * answer follows the rule set the artifact declares.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };
const step = (op: 'rule_ok_in' | 'no_blocking_in' | 'required_in', stepId: string): ExprNode => ({
  kind: 'call',
  op,
  args: [{ kind: 'literal', domain: 'string', value: stepId }],
});

const STEP_ONE = {
  kind: 'step',
  stepId: 's_one',
  titleKey: 'step.one',
  columns: 1,
  children: [
    { kind: 'field', fieldId: 'f_a', colSpan: 1 },
    { kind: 'field', fieldId: 'f_b', colSpan: 1 },
  ],
} as const;

const STEP_TWO = {
  kind: 'step',
  stepId: 's_two',
  titleKey: 'step.two',
  columns: 1,
  children: [{ kind: 'field', fieldId: 'f_a', colSpan: 1 }],
} as const;

function rule(
  ruleId: string,
  kind: 'validate' | 'required',
  fieldId: string,
  expr: ExprNode,
): CompiledRule {
  return {
    ruleId,
    kind,
    scope: 'field',
    fieldId,
    ...(kind === 'validate' ? { severity: 'block' as const } : {}),
    evaluateOn: 'client',
    messageKey: `m.${ruleId}`,
    expr,
  };
}

function schema(): CompiledSchema {
  return {
    schemaId: 'step_folds_gate',
    schemaVersion: 1,
    exprVersion: 1,
    primaryGateId: 'r_gate',
    fields: [
      { fieldId: 'f_a', primitive: 'string', control: 'text' },
      { fieldId: 'f_b', primitive: 'decimal', control: 'decimal' },
    ],
    layout: [{ kind: 'wizard', children: [STEP_ONE, STEP_TWO] }],
    rules: [
      rule('r_pass', 'validate', 'f_a', TRUE),
      rule('r_fail', 'validate', 'f_b', FALSE),
      rule('r_req', 'required', 'f_b', TRUE),
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'gate.blocked',
        expr: TRUE,
        gate: {
          hard: false,
          items: [
            { itemId: 'g_ok', expr: step('rule_ok_in', 's_one'), messageKey: 'g.ok' },
            { itemId: 'g_nb', expr: step('no_blocking_in', 's_one'), messageKey: 'g.nb' },
            { itemId: 'g_req', expr: step('required_in', 's_one'), messageKey: 'g.req' },
            { itemId: 'g_ok_two', expr: step('rule_ok_in', 's_two'), messageKey: 'g.ok2' },
            { itemId: 'g_nb_two', expr: step('no_blocking_in', 's_two'), messageKey: 'g.nb2' },
            { itemId: 'g_req_two', expr: step('required_in', 's_two'), messageKey: 'g.req2' },
            { itemId: 'g_missing', expr: step('rule_ok_in', 's_missing'), messageKey: 'g.miss' },
          ],
        },
      },
    ],
  };
}

function statuses(report: EvaluationReport): Readonly<Record<string, string>> {
  const gate = report.gates?.['r_gate'];
  if (gate === undefined || !('items' in gate)) throw new Error('the gate reported no items');
  return Object.fromEntries(gate.items.map((item) => [item.itemId, item.status]));
}

describe('step folds in a gate', () => {
  const report = evaluate(schema(), { values: {} }, {});

  it('answers rule_ok_in from the rules the step places', () => {
    // `r_fail` is placed in s_one, so the step does not pass; s_two holds only `r_pass`.
    expect(statuses(report)['g_ok']).toBe('FAIL');
    expect(statuses(report)['g_ok_two']).toBe('PASS');
  });

  it('answers no_blocking_in from the blocking rules the step places', () => {
    expect(statuses(report)['g_nb']).toBe('FAIL');
    expect(statuses(report)['g_nb_two']).toBe('PASS');
  });

  it('answers required_in from the fired requirements the step places', () => {
    // `r_req` fires on f_b, and f_b holds no value.
    expect(statuses(report)['g_req']).toBe('FAIL');
    expect(statuses(report)['g_req_two']).toBe('PASS');
  });

  it('refuses an undeclared step rather than passing over nothing', () => {
    expect(statuses(report)['g_missing']).toBe('UNKNOWN');
    expect(report.diagnostics.some((entry) => entry.code === 'ENGINE_ERROR')).toBe(true);
  });
});

describe('a step whose only undetermined inputs are deferred', () => {
  // The reference pages publish the `and` fold for `rule_ok_in` and `required_in`: an
  // undetermined rule does not force `UNKNOWN` when its sentinel is `DEFERRED`.
  const readsA: ExprNode = {
    kind: 'compare',
    op: '==',
    args: [
      { kind: 'path', path: 'f_a' },
      { kind: 'literal', domain: 'string', value: 'x' },
    ],
  };
  const deferredSchema: CompiledSchema = {
    schemaId: 'step_folds_deferred',
    schemaVersion: 1,
    exprVersion: 1,
    primaryGateId: 'r_gate',
    fields: [
      { fieldId: 'f_a', primitive: 'string', control: 'text' },
      { fieldId: 'f_b', primitive: 'decimal', control: 'decimal' },
    ],
    layout: [{ kind: 'wizard', children: [STEP_ONE] }],
    rules: [
      rule('r_read', 'validate', 'f_a', readsA),
      rule('r_req', 'required', 'f_b', TRUE),
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'gate.blocked',
        expr: TRUE,
        gate: {
          hard: false,
          items: [
            { itemId: 'g_ok', expr: step('rule_ok_in', 's_one'), messageKey: 'g.ok' },
            { itemId: 'g_req', expr: step('required_in', 's_one'), messageKey: 'g.req' },
          ],
        },
      },
    ],
  };

  it('folds redacted rules and requirements as DEFERRED, not UNKNOWN', () => {
    const report = evaluate(
      deferredSchema,
      { values: { f_a: 'x', f_b: '1' }, redacted: [{ fieldId: 'f_a' }, { fieldId: 'f_b' }] },
      {},
    );
    expect(statuses(report)).toMatchObject({ g_ok: 'DEFERRED', g_req: 'DEFERRED' });
  });
});

describe('a section is a fold target too', () => {
  const SECTION_SCHEMA: CompiledSchema = {
    schemaId: 'section_folds',
    schemaVersion: 1,
    exprVersion: 1,
    primaryGateId: 'r_gate',
    fields: [
      { fieldId: 'f_a', primitive: 'string', control: 'text' },
      { fieldId: 'f_b', primitive: 'decimal', control: 'decimal' },
    ],
    layout: [
      {
        kind: 'section',
        sectionId: 's_outer',
        titleKey: 'section.outer',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_a', colSpan: 1 },
          {
            kind: 'section',
            sectionId: 's_inner',
            titleKey: 'section.inner',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_b', colSpan: 1 }],
          },
        ],
      },
    ],
    rules: [
      rule('r_a', 'validate', 'f_a', TRUE),
      rule('r_b', 'validate', 'f_b', FALSE),
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'gate.blocked',
        expr: TRUE,
        gate: {
          hard: false,
          items: [
            { itemId: 'g_inner', expr: step('rule_ok_in', 's_inner'), messageKey: 'g.inner' },
            { itemId: 'g_outer', expr: step('rule_ok_in', 's_outer'), messageKey: 'g.outer' },
          ],
        },
      },
    ],
  };

  it('folds a nested section, and an outer section includes the inner one', () => {
    const report = evaluate(SECTION_SCHEMA, { values: {} }, {});
    const gate = report.gates?.['r_gate'];
    if (gate === undefined || !('items' in gate)) throw new Error('the gate reported no items');
    // The inner section holds only the failing rule; the outer holds it and the passing one,
    // so both folds see the failure and the outer's field set proves it reached the inner.
    expect(Object.fromEntries(gate.items.map((item) => [item.itemId, item.status]))).toEqual({
      g_inner: 'FAIL',
      g_outer: 'FAIL',
    });
  });
});

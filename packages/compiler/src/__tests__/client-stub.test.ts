import { describe, expect, it } from 'vitest';
import type { CompiledRule, RuleKind } from '@azx-pbc/axiom-runtime';
import { clientStub } from '../compile/rules.js';

const TRUE = { kind: 'literal', domain: 'boolean', value: true } as const;
const PATH = { kind: 'path', path: 'f_a' } as const;

/**
 * One legal rule of every kind, fully populated so a dropped member is visible.
 *
 * The `Record<RuleKind, …>` annotation is the totality gate: a ninth rule kind fails this
 * file's typecheck until it has a case here, the same way `clientStub`'s `assertNever` arm
 * fails its own.
 */
const CASES: Record<RuleKind, () => CompiledRule> = {
  validate: () => ({
    ruleId: 'r_validate',
    kind: 'validate',
    scope: 'field',
    evaluateOn: 'server',
    severity: 'block',
    fieldId: 'f_a',
    targetFieldId: 'm_a',
    messageKey: 'validate.a',
    params: { p: PATH },
    withheldMessageKey: 'validate.a.withheld',
    expr: TRUE,
    testCases: [{ caseId: 'c' }],
  }),
  visible: () => ({
    ruleId: 'r_visible',
    kind: 'visible',
    scope: 'record',
    evaluateOn: 'server',
    severity: 'warn',
    fieldIds: ['f_a', 'f_b'],
    params: { p: PATH },
    expr: TRUE,
  }),
  enabled: () => ({
    ruleId: 'r_enabled',
    kind: 'enabled',
    scope: 'record',
    evaluateOn: 'server',
    fieldIds: ['f_a'],
    expr: TRUE,
  }),
  required: () => ({
    ruleId: 'r_required',
    kind: 'required',
    scope: 'field',
    evaluateOn: 'server',
    fieldId: 'f_a',
    expr: TRUE,
  }),
  compute: () => ({
    ruleId: 'r_compute',
    kind: 'compute',
    scope: 'field',
    evaluateOn: 'server',
    fieldId: 'f_a',
    targetFieldId: 'm_a',
    expr: TRUE,
  }),
  defaultCompute: () => ({
    ruleId: 'r_default',
    kind: 'defaultCompute',
    scope: 'field',
    evaluateOn: 'server',
    fieldId: 'f_a',
    overrideFieldId: 'f_override',
    expr: TRUE,
  }),
  gate: () => ({
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'server',
    messageKey: 'gate.a',
    expr: TRUE,
    gate: {
      hard: true,
      onReadOnlyError: 'defer',
      items: [
        {
          itemId: 'i_a',
          messageKey: 'gate.item',
          params: { p: PATH },
          withheldMessageKey: 'gate.item.withheld',
          expr: PATH,
        },
        { itemId: 'i_b', messageKey: 'gate.item', expr: TRUE },
      ],
    },
  }),
  screen: () => ({
    ruleId: 'r_screen',
    kind: 'screen',
    scope: 'field',
    evaluateOn: 'server',
    severity: 'block',
    messageKey: 'screen.a',
    params: { p: PATH },
    withheldMessageKey: 'screen.a.withheld',
    expr: TRUE,
    referWhen: PATH,
    reasons: [
      {
        code: 'SCREEN_A',
        messageKey: 'screen.reason',
        params: { p: PATH },
        withheldMessageKey: 'screen.reason.withheld',
        when: PATH,
      },
    ],
  }),
};

describe('the client stub of a server-tier rule', () => {
  it('covers every rule kind the artifact admits', () => {
    expect(Object.keys(CASES).sort()).toEqual([
      'compute',
      'defaultCompute',
      'enabled',
      'gate',
      'required',
      'screen',
      'validate',
      'visible',
    ]);
  });

  it.each(Object.entries(CASES))('keeps a %s rule identity and defers its logic', (_, make) => {
    const rule = make();
    const stub = clientStub(rule);

    expect(stub.kind).toBe(rule.kind);
    expect(stub.ruleId).toBe(rule.ruleId);
    expect(stub.scope).toBe(rule.scope);
    expect(stub.evaluateOn).toBe('server');
    expect(stub.expr).toEqual(TRUE);
  });

  it('drops every member that states logic rather than identity', () => {
    for (const [kind, make] of Object.entries(CASES)) {
      const stub = clientStub(make());
      expect(stub.params, `${kind} kept params`).toBeUndefined();
      expect(stub.withheldMessageKey, `${kind} kept withheldMessageKey`).toBeUndefined();
      expect(stub.referWhen, `${kind} kept referWhen`).toBeUndefined();
      expect(stub.testCases, `${kind} kept testCases`).toBeUndefined();
      expect('reasons' in stub && stub.reasons !== undefined, `${kind} kept reasons`).toBe(false);
    }
  });

  it('keeps the identity members each kind states and no others', () => {
    const validate = clientStub(CASES.validate());
    expect(validate.messageKey).toBe('validate.a');
    expect(validate.targetFieldId).toBe('m_a');

    expect(clientStub(CASES.visible()).fieldIds).toEqual(['f_a', 'f_b']);
    expect(clientStub(CASES.enabled()).fieldIds).toEqual(['f_a']);
    expect(clientStub(CASES.defaultCompute()).overrideFieldId).toBe('f_override');
    expect(clientStub(CASES.screen()).messageKey).toBe('screen.a');
  });

  it('keeps a gate shape with every condition deferred', () => {
    const stub = clientStub(CASES.gate());
    if (stub.kind !== 'gate') throw new Error('the gate stub lost its kind');

    expect(stub.gate.hard).toBe(true);
    expect(stub.gate.onReadOnlyError).toBe('defer');
    expect(stub.gate.items).toHaveLength(2);
    for (const item of stub.gate.items) {
      expect(item.expr).toEqual(TRUE);
      expect(item.params).toBeUndefined();
      expect(item.withheldMessageKey).toBeUndefined();
      expect(item.messageKey).toBe('gate.item');
    }
    expect(stub.gate.items.map((item) => item.itemId)).toEqual(['i_a', 'i_b']);
  });
});

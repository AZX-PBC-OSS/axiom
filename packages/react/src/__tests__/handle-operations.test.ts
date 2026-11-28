import { describe, expect, it } from 'vitest';
import type { AccessOverlay, CompiledRule } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES } from './hooks-fixture.js';

function open(): FormStore {
  return new FormStore(
    {
      compiled: HOOKS_SCHEMA,
      initialValues: HOOKS_VALUES,
      access: HOOKS_ACCESS,
    },
    'test',
  );
}

describe('the handle’s session operations', () => {
  it('applies a write, a null and a removal through the engine’s own operations', () => {
    const store = open();
    const handle = store.handle();

    expect(handle.setValue('f_note', 'typed').outcome).toBe('committed');
    expect(store.getFieldProps('f_note').value).toBe('typed');

    expect(handle.setNull('f_note').outcome).toBe('committed');
    expect(store.getFieldProps('f_note').value).toBeNull();

    expect(handle.removeValue('f_note').outcome).toBe('committed');
    expect(store.getFieldProps('f_note').value).toBeUndefined();
  });

  it('stages one batch atomically', () => {
    const store = open();
    const handle = store.handle();

    const outcome = handle.batch([
      { kind: 'value', ref: { fieldId: 'f_name' }, value: 'Grace', origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'batched', origin: 'user' },
    ]);

    expect(outcome.outcome).toBe('committed');
    expect(store.getFieldProps('f_name').value).toBe('Grace');
    expect(store.getFieldProps('f_note').value).toBe('batched');
  });

  it('reports a refusal instead of throwing', () => {
    const store = open();
    const handle = store.handle();

    expect(handle.setValue('f_hidden', 'x')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_hidden',
    });
    expect(handle.setValue('f_note', 7 as never)).toMatchObject({ code: 'INVALID_VALUE' });
    expect(handle.setContext('undeclared_root', 'x')).toMatchObject({
      code: 'UNKNOWN_CONTEXT_ROOT',
    });
  });

  it('applies an environment change to the session', () => {
    const store = open();

    // The tier decides whether a server-tier rule runs or defers; `imperative-inputs.test.ts`
    // proves the effect and its precedence over the props.
    expect(store.handle().setEnv({ tier: 'server' }).outcome).toBe('committed');
  });

  it('explains one binding and its dependency closure', () => {
    const store = open();
    const handle = store.handle();

    expect(handle.explainField('f_total').fieldId).toBe('f_total');
    expect(handle.inspectFieldDeps('f_total').rules.length).toBeGreaterThan(0);
    expect(handle.getField('f_total').computation).toEqual({ kind: 'value', value: '3' });
  });

  it('leaves the session usable when an imperative overlay is refused', () => {
    const store = new FormStore({ compiled: HOOKS_SCHEMA, initialValues: HOOKS_VALUES }, 'test');
    const handle = store.handle();

    expect(() =>
      handle.setAccess({ accessVersion: 1, defaultAccess: 'sometimes' as never, rules: [] }),
    ).toThrow();
    expect(() => store.configure({})).not.toThrow();
    expect(store.getFieldProps('f_note').access).toBe('read_only');
  });

  it('owns an imperative overlay after the caller mutates its input', () => {
    const store = new FormStore({ compiled: HOOKS_SCHEMA, initialValues: HOOKS_VALUES }, 'test');
    const overlay: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };
    store.handle().setAccess(overlay);

    Reflect.set(overlay, 'defaultAccess', 'hidden');
    store.configure({ env: {} });

    expect(store.getFieldProps('f_note').access).toBe('read_write');
  });

  it('does not touch a hidden failure that does not block the submission', async () => {
    const rules: readonly CompiledRule[] = [
      ...(HOOKS_SCHEMA.rules ?? []),
      {
        ruleId: 'r_name_hidden',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_name',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: false },
      },
      {
        ruleId: 'r_name_hidden_failure',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_name',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.hidden_name',
        expr: { kind: 'literal', domain: 'boolean', value: false },
      },
    ];
    const store = new FormStore(
      {
        compiled: { ...HOOKS_SCHEMA, rules },
        initialValues: HOOKS_VALUES,
        access: HOOKS_ACCESS,
      },
      'test',
    );

    await store.handle().handleSubmit(() => undefined);

    // The missing visible note blocks; the hidden name does not. A later reveal must not show
    // a touch fact for a binding that never stopped this submit.
    expect(store.getFormSummary().touchedFields).toEqual(['f_note']);
  });
});

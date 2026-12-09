import { describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema, EvaluationEnv, WireValue } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';

/**
 * A context-reading client rule and a server-tier rule, so an imperative `setContext`/`setEnv`
 * is observable in a field's messages and the same fields answer identically after the provider
 * re-renders with the props it holds.
 */
const SCHEMA: CompiledSchema = {
  schemaId: 'react_imperative_inputs',
  schemaVersion: 1,
  exprVersion: 1,
  context: { roots: [{ path: 'visit_sequence', primitive: 'integer' }] },
  fields: [{ fieldId: 'f_flag', primitive: 'string', control: 'text' }],
  rules: [
    {
      ruleId: 'r_visit',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_flag',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.visit',
      expr: {
        kind: 'compare',
        op: '>=',
        args: [
          { kind: 'path', path: 'context.visit_sequence' },
          { kind: 'literal', domain: 'integer', value: 2 },
        ],
      },
    },
    {
      ruleId: 'r_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_flag',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.server',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_flag' },
          { kind: 'literal', domain: 'string', value: 'ok' },
        ],
      },
    },
  ],
};

/** One reference, so the store can tell an unchanged input from a rebuilt one. */
const ACCESS: readonly AccessEntry[] = [{ fieldId: 'f_flag', access: 'read_write' }];

const VALUES: Readonly<Record<string, WireValue>> = { f_flag: 'ok' };

function open(): FormStore {
  return new FormStore({ compiled: SCHEMA, initialValues: VALUES, access: ACCESS }, 'test');
}

/** What a provider's render, commit and publish do when its props did not change. */
function rerender(store: FormStore): void {
  store.commit(store.preview({ access: ACCESS }));
  store.publish();
}

function messageKeys(store: FormStore): readonly string[] {
  return store
    .getFieldProps('f_flag')
    .messages.map((message) => `${message.messageKey}:${message.status}`);
}

describe('an input an event handler installed', () => {
  it('keeps an imperative context across a re-render that names none', () => {
    const store = open();
    // The root is absent, so the client rule cannot decide it.
    expect(messageKeys(store)).toEqual(['validate.visit:UNKNOWN', 'validate.server:DEFERRED']);

    expect(store.handle().setContext('visit_sequence', 3).outcome).toBe('committed');
    expect(messageKeys(store)).toEqual(['validate.server:DEFERRED']);

    rerender(store);

    // The context the handler installed is the session's until the host states one.
    expect(messageKeys(store)).toEqual(['validate.server:DEFERRED']);
  });

  it('yields the context to a prop that states one', () => {
    const store = open();
    store.handle().setContext('visit_sequence', 3);

    store.commit(store.preview({ access: ACCESS, context: { visit_sequence: 1 } }));

    expect(messageKeys(store)).toEqual(['validate.visit:FAIL', 'validate.server:DEFERRED']);
  });

  it('normalises a context-prefixed root before carrying it into a re-opened session', () => {
    const store = open();

    expect(store.handle().setContext('context.visit_sequence', 3).outcome).toBe('committed');
    store.configure({ access: [...ACCESS] });

    expect(messageKeys(store)).toEqual(['validate.server:DEFERRED']);
  });

  it('owns an array context value after the caller mutates its input', () => {
    const compiled: CompiledSchema = {
      ...SCHEMA,
      context: {
        roots: [
          ...(SCHEMA.context?.roots ?? []),
          { path: 'payload', primitive: 'array', items: { primitive: 'string' } },
        ],
      },
      rules: [
        {
          ruleId: 'r_payload',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_flag',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.payload',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'call', op: 'len', args: [{ kind: 'path', path: 'context.payload' }] },
              { kind: 'literal', domain: 'integer', value: 1 },
            ],
          },
        },
      ],
    };
    const store = new FormStore({ compiled, initialValues: VALUES, access: ACCESS }, 'test');
    const payload = ['ok'];
    store.handle().setContext('payload', payload);
    expect(messageKeys(store)).toEqual([]);

    payload.push('changed');
    store.configure({ access: [...ACCESS] });

    expect(messageKeys(store)).toEqual([]);
  });

  it('keeps an imperative environment across a re-render that names none', () => {
    const store = open();
    expect(messageKeys(store)).toContain('validate.server:DEFERRED');

    expect(store.handle().setEnv({ tier: 'server' }).outcome).toBe('committed');
    expect(messageKeys(store)).toEqual(['validate.visit:UNKNOWN']);

    rerender(store);

    // The device now evaluates at the tier the host installed, not the default one.
    expect(messageKeys(store)).toEqual(['validate.visit:UNKNOWN']);
  });

  it('yields the environment to a prop that states one', () => {
    const store = open();
    store.handle().setEnv({ tier: 'server' });

    store.commit(store.preview({ access: ACCESS, env: { tier: 'client' } }));

    expect(messageKeys(store)).toContain('validate.server:DEFERRED');
  });

  it('owns an imperative environment after the caller mutates its input', () => {
    const store = open();
    const env: EvaluationEnv = { tier: 'server' };
    store.handle().setEnv(env);
    expect(messageKeys(store)).toEqual(['validate.visit:UNKNOWN']);

    Reflect.set(env, 'tier', 'client');
    store.configure({ access: [...ACCESS] });

    expect(messageKeys(store)).toEqual(['validate.visit:UNKNOWN']);
  });
});

describe('a display-only change', () => {
  it('re-uses the session instead of re-evaluating the record', () => {
    const store = open();
    const pass = store.lastPass();
    const field = store.handle().getField('f_flag');

    const candidate = store.preview(
      { access: ACCESS },
      {
        reveal: 'always',
        maskedDisplay: undefined,
        valueDisplay: undefined,
        onMissingArgument: undefined,
        idPrefix: 'test',
      },
    );
    expect(store.commit(candidate)).toBe(true);

    // How a failure is revealed is not a record change: no pass ran and no binding was rebuilt.
    expect(store.lastPass()).toBe(pass);
    expect(store.handle().getField('f_flag')).toBe(field);
  });

  it('reports no change when a render derives the view already in force', () => {
    const store = open();

    expect(store.commit(store.preview({ access: ACCESS }))).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';

/**
 * Who unlocked a `write_only` value, which the engine's write map cannot say.
 *
 * The engine reports one reference per written binding. A re-open replays those references
 * beside the host's current `sessionWrites`, and subtracting a host claim wholesale re-withholds
 * a value the user typed at that same binding — the control blanks mid-edit. The store records
 * its own writes, so only a claim the user never wrote is retired with the prop.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_session_write_provenance',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_open', primitive: 'string', control: 'text' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
  ],
  rules: [],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_open', access: 'read_write' },
  { fieldId: 'f_secret', access: 'write_only' },
];

const VALUES: Readonly<Record<string, WireValue>> = { f_secret: 'stored-secret' };

const TYPED = 'typed-secret';

describe('a host claim the user then writes at', () => {
  it('keeps the typed value when the host stops declaring the session write', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: VALUES,
        access: ACCESS,
        sessionWrites: [{ fieldId: 'f_secret' }],
      },
      'test',
    );
    expect(store.getFieldProps('f_secret').value).toBe('stored-secret');

    store.setValueFor('f_secret')(TYPED);
    expect(store.getFieldProps('f_secret').value).toBe(TYPED);

    // The host re-renders without the prop, which re-derives the session over the same values.
    // The user's own write is the session's, not the prop's, so the control keeps its text.
    store.configure({ access: ACCESS });
    expect(store.getFieldProps('f_secret').value).toBe(TYPED);
  });

  it('retires a host claim the user never wrote', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: VALUES,
        access: ACCESS,
        sessionWrites: [{ fieldId: 'f_secret' }],
      },
      'test',
    );
    expect(store.getFieldProps('f_secret').value).toBe('stored-secret');

    store.configure({ access: ACCESS });

    // Nothing in this session wrote the value, so the dropped declaration re-withholds it.
    expect(store.getFieldProps('f_secret').value).toBeUndefined();
  });

  it('keeps a value written through an atomic batch', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: VALUES,
        access: ACCESS,
        sessionWrites: [{ fieldId: 'f_secret' }],
      },
      'test',
    );

    const outcome = store
      .handle()
      .batch([{ kind: 'value', ref: { fieldId: 'f_secret' }, value: TYPED, origin: 'user' }]);
    expect(outcome.outcome).toBe('committed');

    store.configure({ access: ACCESS });
    expect(store.getFieldProps('f_secret').value).toBe(TYPED);
  });

  it('retires a user write when the session is reset', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: VALUES,
        access: ACCESS,
        sessionWrites: [{ fieldId: 'f_secret' }],
      },
      'test',
    );
    store.setValueFor('f_secret')(TYPED);
    expect(store.getFieldProps('f_secret').value).toBe(TYPED);

    store.reset();

    // A reset is the one retirement path: the new session never wrote this value.
    expect(store.getFieldProps('f_secret').value).toBeUndefined();
  });
});

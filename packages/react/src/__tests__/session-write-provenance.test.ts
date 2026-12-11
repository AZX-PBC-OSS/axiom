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

/** The same provenance question one level in, where a write's binding can also be renamed. */
const ROW_SCHEMA: CompiledSchema = {
  schemaId: 'react_session_write_provenance_row',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_secret', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [],
};

const ROW_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_secret', access: 'write_only' },
];

const ROW_VALUES: Readonly<Record<string, WireValue>> = {
  f_rows: [{ f_row_key: 'r0', f_row_secret: 'stored-secret' }],
};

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

  it('keeps a user write after the row it belongs to is renamed and the host claim retracted', () => {
    const store = new FormStore(
      {
        compiled: ROW_SCHEMA,
        initialValues: ROW_VALUES,
        access: ROW_ACCESS,
        sessionWrites: [{ fieldId: 'f_row_secret', rowKey: 'r0' }],
      },
      'test',
    );
    expect(store.getFieldProps('f_row_secret', 'r0').value).toBe('stored-secret');

    store.setValueFor('f_row_secret', 'r0')(TYPED);
    store.setValueFor('f_row_key', 'r0')('renamed');
    // The write is the user's, and the row it belongs to moved: the store's record of that
    // write has to move with it, or the re-open below re-withholds a value the user typed.
    expect(store.getFieldProps('f_row_secret', 'renamed').value).toBe(TYPED);

    // The host re-declares its claim at the address the row now holds. `writesFor` weighs the
    // engine's replayed writes against the claims the session held before this render, so the
    // claim has to name the new address before retracting it can drop anything.
    store.configure({
      access: ROW_ACCESS,
      sessionWrites: [{ fieldId: 'f_row_secret', rowKey: 'renamed' }],
    });
    expect(store.getFieldProps('f_row_secret', 'renamed').value).toBe(TYPED);

    // Retracting that claim retires what the host declared, not what the user wrote.
    store.configure({ access: ROW_ACCESS });
    expect(store.getFieldProps('f_row_secret', 'renamed').value).toBe(TYPED);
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

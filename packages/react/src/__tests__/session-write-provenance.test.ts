import { describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';

/**
 * Who unlocked a `write_only` value, which the engine's write map cannot say.
 *
 * The engine reports one reference per written binding. A re-open replays those references
 * beside the host's current `sessionWrites`, and subtracting a host claim wholesale re-withholds
 * a value the user typed at that same binding — the control blanks mid-edit. The store records
 * its own user and system writes, so only a claim the session never wrote is retired with the prop.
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

const ASSIGNED_ROW_SCHEMA: CompiledSchema = {
  schemaId: 'react_session_write_provenance_assigned_row',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_secret', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [],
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

  it('does not turn a host claim into a user write when replaying a snapshot', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: VALUES,
        access: ACCESS,
        sessionWrites: [{ fieldId: 'f_secret' }],
      },
      'test',
    );
    const handle = store.handle();
    const savedValues = handle.getValues();
    const savedWrites = handle.getSessionWrites();

    handle.reset(savedValues, undefined, savedWrites);
    expect(store.getFieldProps('f_secret').value).toBe('stored-secret');
    store.configure({ access: ACCESS });

    // Replaying the visible snapshot does not make its host-only claim a user's own write.
    expect(store.getFieldProps('f_secret').value).toBeUndefined();
  });

  it('retires a host claim retracted before a snapshot replay', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: VALUES,
        access: ACCESS,
        sessionWrites: [{ fieldId: 'f_secret' }],
      },
      'test',
    );
    const handle = store.handle();
    const savedValues = handle.getValues();
    const savedWrites = handle.getSessionWrites();
    store.configure({ access: ACCESS });
    expect(store.getFieldProps('f_secret').value).toBeUndefined();

    handle.reset(savedValues, undefined, savedWrites);
    expect(store.getFieldProps('f_secret').value).toBe('stored-secret');
    store.configure({ access: ACCESS });

    expect(store.getFieldProps('f_secret').value).toBeUndefined();
  });

  it('keeps a system write session-owned when replaying a snapshot', () => {
    const store = new FormStore(
      { compiled: SCHEMA, initialValues: VALUES, access: ACCESS },
      'test',
    );
    const handle = store.handle();
    const outcome = handle.batch([
      { kind: 'value', ref: { fieldId: 'f_secret' }, value: TYPED, origin: 'system' },
    ]);
    expect(outcome.outcome).toBe('committed');
    const savedValues = handle.getValues();
    const savedWrites = handle.getSessionWrites();

    handle.reset(savedValues, undefined, savedWrites);
    store.configure({ access: ACCESS });

    expect(store.getFieldProps('f_secret').value).toBe(TYPED);
  });

  it('keeps a system write when the host claim over the same binding is retracted', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: VALUES,
        access: ACCESS,
        sessionWrites: [{ fieldId: 'f_secret' }],
      },
      'test',
    );
    const handle = store.handle();
    const outcome = handle.batch([
      { kind: 'value', ref: { fieldId: 'f_secret' }, value: TYPED, origin: 'system' },
    ]);
    expect(outcome.outcome).toBe('committed');
    const savedValues = handle.getValues();
    const savedWrites = handle.getSessionWrites();

    store.configure({ access: ACCESS });
    expect(store.getFieldProps('f_secret').value).toBe(TYPED);

    handle.reset(savedValues, undefined, savedWrites);
    store.configure({ access: ACCESS });
    expect(store.getFieldProps('f_secret').value).toBe(TYPED);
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

  it('keeps an atomic row write session-owned when the same batch renames its row', () => {
    const store = new FormStore(
      {
        compiled: ROW_SCHEMA,
        initialValues: ROW_VALUES,
        access: ROW_ACCESS,
        sessionWrites: [{ fieldId: 'f_row_secret', rowKey: 'r0' }],
      },
      'test',
    );
    const handle = store.handle();

    const outcome = handle.batch([
      {
        kind: 'value',
        ref: { fieldId: 'f_row_secret', rowKey: 'r0' },
        value: TYPED,
        origin: 'user',
      },
      {
        kind: 'value',
        ref: { fieldId: 'f_row_key', rowKey: 'r0' },
        value: 'renamed',
        origin: 'user',
      },
    ]);
    expect(outcome.outcome).toBe('committed');
    expect(store.getFieldProps('f_row_secret', 'renamed').value).toBe(TYPED);

    store.configure({ access: ROW_ACCESS });
    expect(store.getFieldProps('f_row_secret', 'renamed').value).toBe(TYPED);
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

    // Re-declare at the renamed address, then retract below. The session's own write must survive
    // both the row move and the host claim's lifecycle.
    store.configure({
      access: ROW_ACCESS,
      sessionWrites: [{ fieldId: 'f_row_secret', rowKey: 'renamed' }],
    });
    expect(store.getFieldProps('f_row_secret', 'renamed').value).toBe(TYPED);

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

  it('retires a row write across whole-array replacement and keeps a reused natural key withheld', () => {
    const store = rowStore();
    const handle = store.handle();

    expect(handle.setValue('f_row_secret', TYPED, 'r0').outcome).toBe('committed');
    expect(handle.setValue('f_rows', []).outcome).toBe('committed');
    store.configure({ access: ROW_ACCESS });

    expect(handle.getSessionWrites()).toEqual([{ fieldId: 'f_rows' }]);

    expect(
      handle.setValue('f_rows', [{ f_row_key: 'r0', f_row_secret: 'fresh-stored' }]).outcome,
    ).toBe('committed');
    expect(handle.getField('f_row_secret', 'r0').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
  });

  it.each(['null', 'remove'] as const)(
    'retires a row write across whole-array %s and keeps a reused natural key withheld',
    (operation) => {
      const store = rowStore();
      const handle = store.handle();

      expect(handle.setValue('f_row_secret', TYPED, 'r0').outcome).toBe('committed');
      const outcome =
        operation === 'null' ? handle.setNull('f_rows') : handle.removeValue('f_rows');
      expect(outcome.outcome).toBe('committed');
      store.configure({ access: ROW_ACCESS });

      expect(handle.getSessionWrites()).toEqual([{ fieldId: 'f_rows' }]);

      expect(
        handle.setValue('f_rows', [{ f_row_key: 'r0', f_row_secret: 'fresh-stored' }]).outcome,
      ).toBe('committed');
      expect(handle.getField('f_row_secret', 'r0').value).toEqual({
        kind: 'withheld',
        reason: 'write_only',
      });
    },
  );

  it('retires a row write when a single-step whole-array write reuses the natural key', () => {
    const store = rowStore();
    const handle = store.handle();

    expect(handle.setValue('f_row_secret', TYPED, 'r0').outcome).toBe('committed');
    expect(
      handle.setValue('f_rows', [{ f_row_key: 'r0', f_row_secret: 'fresh-stored' }]).outcome,
    ).toBe('committed');
    store.configure({ access: ROW_ACCESS });

    expect(handle.getSessionWrites()).toEqual([{ fieldId: 'f_rows' }]);
    expect(handle.getField('f_row_secret', 'r0').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
  });

  it('keeps snapshot writes session-owned when an interim replacement retires them', () => {
    const store = rowStore();
    const handle = store.handle();

    expect(handle.setValue('f_row_secret', TYPED, 'r0').outcome).toBe('committed');
    const savedValues = handle.getValues();
    const savedWrites = handle.getSessionWrites();
    expect(handle.setValue('f_rows', []).outcome).toBe('committed');

    handle.reset(savedValues, undefined, savedWrites);
    expect(handle.getField('f_row_secret', 'r0').value).toEqual({
      kind: 'value',
      value: TYPED,
    });
    store.configure({ access: ROW_ACCESS });

    expect(handle.getField('f_row_secret', 'r0').value).toEqual({
      kind: 'value',
      value: TYPED,
    });
  });

  it('owns the new row when one batch removes and re-appends its natural key', () => {
    const store = rowStore();
    const handle = store.handle();

    const outcome = handle.batch([
      { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r0', origin: 'user' },
      {
        kind: 'append',
        fieldId: 'f_rows',
        value: { f_row_key: 'r0', f_row_secret: TYPED },
        origin: 'user',
      },
    ]);
    expect(outcome.outcome).toBe('committed');
    expect(handle.getField('f_row_secret', 'r0').value).toEqual({ kind: 'value', value: TYPED });

    store.configure({ access: ROW_ACCESS });
    expect(handle.getField('f_row_secret', 'r0').value).toEqual({ kind: 'value', value: TYPED });
  });

  it('owns a new assigned row when one batch removes and re-appends its id', () => {
    const store = new FormStore(
      {
        compiled: ASSIGNED_ROW_SCHEMA,
        initialValues: ROW_VALUES,
        access: ROW_ACCESS,
        rowManifest: { f_rows: ['r0'] },
        idFactory: () => 'r0',
      },
      'test',
    );
    const handle = store.handle();

    const outcome = handle.batch([
      { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r0', origin: 'user' },
      {
        kind: 'append',
        fieldId: 'f_rows',
        value: { f_row_key: 'replacement', f_row_secret: TYPED },
        origin: 'user',
      },
    ]);
    expect(outcome.outcome).toBe('committed');
    expect(handle.getField('f_row_secret', 'r0').value).toEqual({ kind: 'value', value: TYPED });

    const writes = handle.getSessionWrites();
    expect(writes).toEqual([
      { fieldId: 'f_rows', rowKey: 'r0' },
      { fieldId: 'f_row_key', rowKey: 'r0' },
      { fieldId: 'f_row_secret', rowKey: 'r0' },
    ]);
    store.configure({ access: ROW_ACCESS, sessionWrites: writes });
    store.configure({ access: ROW_ACCESS });
    expect(handle.getField('f_row_secret', 'r0').value).toEqual({ kind: 'value', value: TYPED });
  });

  function rowStore(): FormStore {
    return new FormStore(
      {
        compiled: ROW_SCHEMA,
        initialValues: ROW_VALUES,
        access: ROW_ACCESS,
      },
      'test',
    );
  }
});

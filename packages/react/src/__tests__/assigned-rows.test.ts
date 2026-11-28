import { describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import { seededIdFactory } from '../store/ids.js';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES } from './hooks-fixture.js';

const SCHEMA: CompiledSchema = {
  schemaId: 'react_assigned_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_scores',
      primitive: 'array',
      control: 'tags',
      items: { primitive: 'decimal' },
      rowKey: { mode: 'assigned' },
    },
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
  ],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_scores', access: 'read_write' },
  { fieldId: 'f_name', access: 'read_write' },
];

function open(): FormStore {
  return new FormStore(
    {
      compiled: SCHEMA,
      initialValues: { f_name: 'Ada' },
      access: ACCESS,
      idFactory: seededIdFactory('scores'),
    },
    'test',
  );
}

function rowIds(store: FormStore): readonly (string | number)[] {
  return store.handle().getField('f_scores').addressableRows ?? [];
}

describe('an assigned-row array', () => {
  it('mints one identity per row when a container write grows it', () => {
    const store = open();

    store.setValueFor('f_scores')(['1.5', '2']);

    expect(store.getFieldProps('f_scores').value).toEqual(['1.5', '2']);
    expect(rowIds(store)).toHaveLength(2);
    const [first] = rowIds(store);
    expect(store.getFieldProps('f_scores', first).value).toBe('1.5');
  });

  it('keeps every row identity across an access change', () => {
    const store = open();
    store.setValueFor('f_scores')(['1.5', '2']);
    const before = rowIds(store);

    store.configure({
      access: ACCESS.map((entry) =>
        entry.fieldId === 'f_name' ? { ...entry, access: 'read_only' as const } : entry,
      ),
    });

    expect(rowIds(store)).toEqual(before);
    expect(store.getFieldProps('f_scores', before[1]).value).toBe('2');
  });

  it('retires the identities of rows a shrinking write removes', () => {
    const store = open();
    store.setValueFor('f_scores')(['1.5', '2']);
    const before = rowIds(store);

    store.setValueFor('f_scores')(['3']);

    const after = rowIds(store);
    expect(after).toHaveLength(1);
    expect(before).not.toContain(after[0]);
    expect(store.getFieldProps('f_scores', after[0]).value).toBe('3');
  });

  it.each(['setValue', 'setNull', 'removeValue'] as const)(
    'preserves the authored empty state when %s empties a non-empty array',
    (operation) => {
      const store = open();
      store.setValueFor('f_scores')(['1.5', '2']);
      const field = store.getFieldProps('f_scores');

      if (operation === 'setValue') field.setValue(null);
      else if (operation === 'setNull') field.setNull();
      else field.removeValue();

      expect(store.getFieldProps('f_scores').value).toBe(
        operation === 'removeValue' ? undefined : null,
      );
      expect(rowIds(store)).toEqual([]);
    },
  );

  it('reports a container write that breaks natural row identity as a field error', () => {
    const store = new FormStore(
      {
        compiled: HOOKS_SCHEMA,
        initialValues: HOOKS_VALUES,
        access: HOOKS_ACCESS.map((entry) =>
          entry.fieldId === 'f_row_key' ? { ...entry, access: 'read_write' as const } : entry,
        ),
      },
      'test',
    );
    const before = JSON.stringify(store.getFieldProps('f_rows').value);

    // The record never takes the write, so it stays valid; the refused entry is reported on the
    // binding that attempted it instead of throwing out of the caller's handler.
    expect(() => {
      store.setValueFor('f_rows')([
        { f_row_key: 'same', f_row_value: 'a' },
        { f_row_key: 'same', f_row_value: 'b' },
      ]);
    }).not.toThrow();

    const after = store.getFieldProps('f_rows');
    expect(after.errors).toContainEqual(
      expect.objectContaining({ kind: 'row-key', code: 'ROW_KEY_DUPLICATE', rowKey: 'same' }),
    );
    expect(after.a11y.invalid).toBe(true);
    expect(JSON.stringify(store.getFieldProps('f_rows').value)).toBe(before);
  });

  it('keeps every row clean across a reorder', () => {
    // The baselines are captured from the record the session opened with, so a row that was
    // there at mount has one to be compared against.
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: { f_name: 'Ada', f_scores: ['1.5', '2'] },
        access: ACCESS,
        idFactory: seededIdFactory('scores'),
      },
      'test',
    );
    const [first, second] = rowIds(store);
    if (first === undefined || second === undefined) throw new Error('the rows never opened');

    const outcome = store
      .handle()
      .batch([{ kind: 'move', fieldId: 'f_scores', rowKey: first, toIndex: 1, origin: 'user' }]);

    expect(outcome.outcome).toBe('committed');
    expect(rowIds(store)).toEqual([second, first]);
    // A baseline is keyed by row identity, so a move reorders the list without naming any row
    // as edited.
    expect(store.getFieldProps('f_scores', first).dirty).toBe(false);
    expect(store.getFieldProps('f_scores', second).dirty).toBe(false);
  });

  it('writes one row of a record array through its own binding', () => {
    const store = new FormStore(
      {
        compiled: HOOKS_SCHEMA,
        initialValues: HOOKS_VALUES,
        access: HOOKS_ACCESS,
      },
      'test',
    );

    store.setValueFor('f_rows', 'r1')({ f_row_key: 'r1', f_row_value: 'replaced' });

    expect(store.getFieldProps('f_row_value', 'r1').value).toBe('replaced');
    expect(store.getFieldProps('f_row_value', 'r2').value).toBe('value-2');
  });

  it('carries rowName on a duplicate natural key refusal written through the key member', () => {
    const store = new FormStore(
      {
        compiled: HOOKS_SCHEMA,
        initialValues: HOOKS_VALUES,
        access: HOOKS_ACCESS.map((entry) =>
          entry.fieldId === 'f_row_key' ? { ...entry, access: 'read_write' as const } : entry,
        ),
      },
      'test',
    );

    store.setValueFor('f_row_key', 'r2')('r1');

    expect(store.getFieldProps('f_row_key', 'r2').errors).toContainEqual(
      expect.objectContaining({
        kind: 'row-key',
        code: 'ROW_KEY_DUPLICATE',
        rowKey: 'r1',
        rowName: 'r1',
      }),
    );
  });
});

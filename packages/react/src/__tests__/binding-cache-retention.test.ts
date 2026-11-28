import { describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';

/**
 * What a churned list leaves behind.
 *
 * Every per-binding cache is keyed by binding, and a row that left the array is never read
 * again — so nothing but an explicit retirement would ever drop its entry. Two hundred
 * append/render/remove cycles must leave the caches holding the live rows, not two hundred rows
 * worth of `FieldProps` and the values those props carry.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_binding_cache_retention',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
];

const CYCLES = 200;

/** The key one cycle's two rows are written under. */
function keysOf(cycle: number): readonly [string, string] {
  return [`c${String(cycle)}a`, `c${String(cycle)}b`];
}

describe('the per-binding caches after many append/render/remove cycles', () => {
  it('retains no entry for a row the list removed', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: { f_rows: [] } satisfies Readonly<Record<string, WireValue>>,
        access: ACCESS,
      },
      'test',
    );
    const array = store.arrayControls('f_rows');
    // The list itself stays mounted, as `useFieldArray` keeps it mounted across the cycles.
    store.subscribeArray('f_rows', () => undefined);

    for (let cycle = 0; cycle < CYCLES; cycle += 1) {
      const keys = keysOf(cycle);
      for (const key of keys) {
        array.append({ f_row_key: key, f_row_value: `value-${key}` });
      }
      // What a render of the list and its two controls reads: the structure, the row bindings
      // and the controls' writers, which is what fills every cache under test.
      store.getArrayView('f_rows');
      const releases: (() => void)[] = [];
      for (const key of keys) {
        releases.push(store.subscribe('f_rows', key, () => undefined));
        store.getFieldProps('f_rows', key);
        releases.push(store.subscribe('f_row_value', key, () => undefined));
        store.getFieldProps('f_row_value', key);
      }
      // The rows leave, which is the publish that retires their caches; the controls unmount
      // afterwards, releasing the registrations they held.
      for (const key of keys) array.remove(key);
      for (const release of releases) release();
    }

    // Nothing is live at the end of the last cycle, so nothing may remain: a count of the live
    // rows is the bound, and the retained entries are exactly that.
    expect(store.retainedBindings()).toEqual({
      snapshots: 0,
      values: 0,
      writers: 0,
      views: 0,
      rowRefs: 0,
      touched: 0,
      changed: 0,
      written: 0,
    });
    expect(store.getArrayView('f_rows').rows).toEqual([]);
  });

  it('retires the session facts a removed row was the only reason to keep', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: { f_rows: [] } satisfies Readonly<Record<string, WireValue>>,
        access: ACCESS,
      },
      'test',
    );
    const array = store.arrayControls('f_rows');
    store.subscribeArray('f_rows', () => undefined);

    for (let cycle = 0; cycle < 100; cycle += 1) {
      const keys = keysOf(cycle);
      for (const key of keys) array.append({ f_row_key: key, f_row_value: `value-${key}` });
      for (const key of keys) {
        store.subscribe('f_row_value', key, () => undefined);
        // A user write records the binding as changed and as this session's own; a blur that
        // the derived state permits records it as touched. All three are facts about the row.
        store.setValueFor('f_row_value', key)(`edited-${key}`);
        store.blurFor('f_row_value', key)();
        expect(store.getFieldProps('f_row_value', key).touched).toBe(true);
      }
      const during = store.retainedBindings();
      expect(during.touched).toBe(2);
      expect(during.changed).toBe(2);
      expect(during.written).toBe(2);
      for (const key of keys) array.remove(key);
    }

    // Every row is gone, so no touched, changed or written key may outlive it: these sets have
    // no other removal path, and a shift's worth of churn would otherwise keep one string per
    // row the user ever visited.
    expect(store.retainedBindings()).toEqual({
      snapshots: 0,
      values: 0,
      writers: 0,
      views: 0,
      rowRefs: 0,
      touched: 0,
      changed: 0,
      written: 0,
    });
  });
});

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
      attemptWriters: 0,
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
      // Each appended row unlocks its container and both member bindings for this session.
      expect(during.written).toBe(6);
      for (const key of keys) array.remove(key);
    }

    // Every row is gone, so no touched, changed or written key may outlive it: these sets have
    // no other removal path, and a shift's worth of churn would otherwise keep one string per
    // row the user ever visited.
    expect(store.retainedBindings()).toEqual({
      snapshots: 0,
      values: 0,
      writers: 0,
      attemptWriters: 0,
      views: 0,
      rowRefs: 0,
      touched: 0,
      changed: 0,
      written: 0,
    });
  });

  it.each(['replace', 'null', 'remove'] as const)(
    'retires rows dropped by a container %s without an array subscription',
    (kind) => {
      const store = new FormStore(
        {
          compiled: SCHEMA,
          initialValues: {
            f_rows: [
              { f_row_key: 'r0', f_row_value: 'zero' },
              { f_row_key: 'r1', f_row_value: 'one' },
            ],
          },
          access: ACCESS,
        },
        'test',
      );
      store.getArrayView('f_rows');
      store.getFieldProps('f_row_value', 'r0');
      store.getFieldProps('f_row_value', 'r1');
      store.getValueState('f_row_value', 'r0');
      store.getValueState('f_row_value', 'r1');
      expect(store.retainedBindings()).toMatchObject({
        snapshots: 2,
        values: 2,
        writers: 2,
        attemptWriters: 2,
        views: 2,
        rowRefs: 2,
      });

      // No field or array listener runs a publish-time prune. The committed transition itself has
      // to retire both dropped rows, leaving only the container's own session facts behind.
      if (kind === 'replace') store.arrayControls('f_rows').replace([]);
      else if (kind === 'null') store.handle().setNull('f_rows');
      else store.handle().removeValue('f_rows');

      expect(store.retainedBindings()).toEqual({
        snapshots: 0,
        values: 0,
        writers: 0,
        attemptWriters: 0,
        views: 1,
        rowRefs: 0,
        touched: 0,
        changed: 1,
        written: 1,
      });
    },
  );

  it.each([false, true])(
    'lets go of every fact a renamed row collected before removal (array subscribed: %s)',
    (arraySubscribed) => {
      const store = new FormStore(
        {
          compiled: SCHEMA,
          initialValues: { f_rows: [] } satisfies Readonly<Record<string, WireValue>>,
          access: ACCESS,
        },
        'test',
      );
      const array = store.arrayControls('f_rows');
      if (arraySubscribed) store.subscribeArray('f_rows', () => undefined);

      for (let cycle = 0; cycle < 100; cycle += 1) {
        const [key] = keysOf(cycle);
        array.append({ f_row_key: key, f_row_value: `value-${key}` });
        const release = store.subscribe('f_row_value', key, () => undefined);
        store.getFieldProps('f_row_value', key);
        store.setValueFor('f_row_value', key)(`edited-${key}`);
        store.blurFor('f_row_value', key)();

        // The row's own key member is rewritten in place; every fact the session holds under the
        // old address has to travel with it, not be orphaned by it.
        const renamed = `${key}~`;
        store.setValueFor('f_row_key', key)(renamed);
        expect(store.getFieldProps('f_row_value', renamed).touched).toBe(true);

        // Release the field too: the committed transition, not a publish-time subscriber prune,
        // owns this retirement in both arms.
        release();
        array.remove(renamed);
      }

      expect(store.retainedBindings()).toEqual({
        snapshots: 0,
        values: 0,
        writers: 0,
        attemptWriters: 0,
        views: 0,
        rowRefs: 0,
        touched: 0,
        changed: 0,
        written: 0,
      });
    },
  );

  it('drops a retired row write from retained provenance after whole-array replacement', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: {
          f_rows: [{ f_row_key: 'r0', f_row_value: 'stored' }],
        } satisfies Readonly<Record<string, WireValue>>,
        access: ACCESS,
      },
      'test',
    );
    const handle = store.handle();

    expect(handle.setValue('f_row_value', 'typed', 'r0').outcome).toBe('committed');
    expect(store.retainedBindings().written).toBe(1);

    expect(handle.setValue('f_rows', []).outcome).toBe('committed');
    store.configure({ access: ACCESS });

    expect(store.retainedBindings().written).toBe(1);
    expect(handle.getSessionWrites()).toEqual([{ fieldId: 'f_rows' }]);
  });
});

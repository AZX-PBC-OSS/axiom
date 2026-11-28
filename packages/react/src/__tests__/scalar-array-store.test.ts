import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { WriteRefusedError } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';
import { FormStore } from '../form-store.js';
import { seededIdFactory } from '../store/ids.js';

/**
 * The store validates every value it accepts against the declaration the artifact carries, so
 * a control can never commit a value the engine's own boundary would refuse. A scalar array's
 * domain lives in `items`, and its identity in the absence of `rowKey`, so a store that reads
 * only the primitive accepts an element outside the item domain and two rows sharing one
 * identity — values the wire boundary refuses, which turns a refused write into a session
 * holding a payload the submission projection throws on.
 *
 * No rule reads either array here: the write boundary is the only check in play, which is
 * what makes this a test of the store rather than of the evaluator.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_scalar_array_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_levels',
      primitive: 'array',
      control: 'multiselect',
      items: { primitive: 'integer' },
      options: [
        { code: 1, labelKey: 'option.level.one' },
        { code: 2, labelKey: 'option.level.two' },
      ],
    },
    {
      fieldId: 'f_scores',
      primitive: 'array',
      control: 'tags',
      items: { primitive: 'decimal' },
      rowKey: { mode: 'assigned' },
    },
  ],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_levels', access: 'read_write' },
  { fieldId: 'f_scores', access: 'read_write' },
];

function open(initialValues: Readonly<Record<string, WireValue>> = {}): FormStore {
  return new FormStore(
    { compiled: SCHEMA, initialValues, access: ACCESS, idFactory: seededIdFactory('scores') },
    'test',
  );
}

describe('a scalar array at the store write boundary', () => {
  it('refuses two rows sharing one identity', () => {
    const store = open();
    // The item value is the row's identity, so `[1, 1]` names two rows with one identity.
    expect(() => store.setValueFor('f_levels')([1, 1])).toThrow(WriteRefusedError);
    expect(store.getFieldProps('f_levels').value).toBeUndefined();
  });

  it('refuses an element outside the declared item domain', () => {
    const store = open();
    // `f_scores` holds canonical decimals; a JSON float is not one. The boundary parse refuses
    // it, and the store re-states that refusal as the session's own write code so a control and
    // `handle.setValue` answer the same value alike.
    expect(() => store.setValueFor('f_scores')([1.5])).toThrow(WriteRefusedError);
    expect(store.getFieldProps('f_scores').value).toBeUndefined();
  });

  it('refuses the same values arriving as initial values', () => {
    // Every value entering the store is read through the wire contract once, so a host
    // supplying a draft cannot seed a session the boundary would have refused.
    expect(() => open({ f_levels: [1, 1] })).toThrow(/value at most once/);
  });

  it('accepts and keeps a value the declaration admits', () => {
    const store = open();
    store.setValueFor('f_scores')(['1.5', '2']);
    expect(store.getFieldProps('f_scores').value).toEqual(['1.5', '2']);
  });
});

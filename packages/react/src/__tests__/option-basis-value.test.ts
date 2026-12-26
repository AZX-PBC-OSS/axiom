import { describe, expect, it } from 'vitest';
import type { CompiledSchema, OptionPage, WireValue } from '@azx-pbc/axiom-runtime';
import { restrictedCanonicalizations } from '@azx-pbc/axiom-runtime/testing';
import { FormStore } from '../form-store.js';

/**
 * The basis one page list is keyed by, when a dependency is a record.
 *
 * Two records with the same members in another order are one wire value (`sameWireValue`
 * answers so), and the basis has to agree: a signature spelled from `JSON.stringify` would
 * reload every page of the list on a render that changed nothing.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_option_basis_value',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    // An open record: the engine keeps the member order the write carried, which is what makes
    // two equal values spell differently under a non-canonical signature.
    { fieldId: 'f_dep', primitive: 'record' },
    {
      fieldId: 'f_pick',
      primitive: 'string',
      control: 'select',
      optionSource: { kind: 'host', sourceId: 's_pick', dependsOn: ['f_dep'] },
    },
  ],
  rules: [],
};

const VALUES: Readonly<Record<string, WireValue>> = {
  f_dep: { alpha: 'one', beta: 'two' },
};

/** Runs the microtask queue the loader is started on. */
async function settle(): Promise<void> {
  for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
}

const EMPTY_PAGE: OptionPage = { items: [], nextCursor: null };

describe('an option basis keyed by a record dependency', () => {
  it('does not move, and starts no page, when the same record is written in another order', async () => {
    let loads = 0;
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: VALUES,
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
        optionSources: {
          s_pick: () => {
            loads += 1;
            return Promise.resolve(EMPTY_PAGE);
          },
        },
      },
      'test',
    );

    store.ensureOptions('f_pick', undefined, 20);
    await settle();
    expect(loads).toBe(1);
    const before = store.optionBasis('f_pick').signature;

    // A single write the engine judges equal is a no-op, so the record is reordered in one atomic
    // batch through a change and a change back: committed state holds the reordered member keys
    // without publishing an intermediate different dependency value.
    store.handle().batch([
      {
        kind: 'value',
        ref: { fieldId: 'f_dep' },
        value: { alpha: 'nine', beta: 'two' },
        origin: 'user',
      },
      {
        kind: 'value',
        ref: { fieldId: 'f_dep' },
        value: { beta: 'two', alpha: 'one' },
        origin: 'user',
      },
    ]);
    const committed = store.getFieldProps('f_dep').value;
    expect(committed).toEqual({ beta: 'two', alpha: 'one' });
    expect(
      typeof committed === 'object' && committed !== null ? Object.keys(committed) : [],
    ).toEqual(['beta', 'alpha']);

    expect(store.optionBasis('f_pick').signature).toBe(before);
    store.ensureOptions('f_pick', undefined, 20);
    await settle();
    expect(loads).toBe(1);
  });
});

const CONTEXT_SCHEMA: CompiledSchema = {
  schemaId: 'react_option_context_cache',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_pick',
      primitive: 'string',
      control: 'select',
      optionSource: { kind: 'host', sourceId: 's_pick' },
    },
  ],
  context: {
    roots: [
      { path: 'region', primitive: 'string' },
      { path: 'grants', primitive: 'array', items: { primitive: 'string' } },
    ],
  },
  rules: [],
};

describe('an option basis keyed by a session context', () => {
  it('reuses the frozen context and its canonical text across repeated reads on unchanged inputs', () => {
    const context = { region: 'north', grants: ['billing'] };
    const store = new FormStore(
      {
        compiled: CONTEXT_SCHEMA,
        initialValues: {},
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
        context,
      },
      'test',
    );

    const before = restrictedCanonicalizations();
    const first = store.optionBasis('f_pick');
    const afterFirst = restrictedCanonicalizations();
    const second = store.optionBasis('f_pick');
    const third = store.optionBasis('f_pick');

    expect(afterFirst - before).toBe(1);
    expect(restrictedCanonicalizations() - before).toBe(1);
    expect(first.context).toBe(second.context);
    expect(first.context).toBe(third.context);
    expect(first.context).toEqual({ grants: ['billing'], region: 'north' });
    expect(Object.isFrozen(first.context)).toBe(true);
    expect(second.signature).toBe(first.signature);
    expect(third.signature).toBe(first.signature);
  });
});

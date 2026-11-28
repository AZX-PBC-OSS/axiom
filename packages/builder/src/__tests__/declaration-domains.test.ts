import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { DatasetColumn } from '@azx-pbc/axiom-runtime';
import {
  createAuthoringStore,
  createDatasetStore,
  createDatasetTable,
  createEmptySchema,
  serializeDocument,
} from '../index.js';

/**
 * The declaration domains a host fact and a dataset column state.
 *
 * A `money`, `quantity` or `duration` declaration narrows the value it admits, and the metaschema
 * spells that narrowing on a field, on an array's item and on a context root the same way
 * (`MODEL-2.1.21`). These cases read the authored document back through `serializeDocument` and
 * through the compiler, so the members the builder accepts are the members a published artifact
 * carries. Without them the builder could not author a quantity column at all: the metaschema
 * admitted `units` and `scale`, and the command refused the member as unknown.
 */

/**
 * A document with the one field the metaschema requires before a root can be declared.
 *
 * `fields` is a non-empty list, so a root-only document is refused with the same sentence an
 * author sees; the store this helper builds is the smallest document a root command can run
 * against.
 */
function authoredStore(): ReturnType<typeof createAuthoringStore> {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'declaration_domains', defaultLocale: 'en' }),
  );
  expect(
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    }).ok,
  ).toBe(true);
  return store;
}

describe('a context root states its domain', () => {
  it('writes a money domain into the document the save writes', () => {
    const store = authoredStore();
    const result = store.dispatch({
      kind: 'setContextRoot',
      root: { path: 'quoted_amount', primitive: 'money', currency: 'AUD', scale: 2 },
    });

    expect(result.ok).toBe(true);
    const text = serializeDocument(store.getState().document);
    expect(text).toContain('"path":"quoted_amount"');
    expect(text).toContain('"currency":"AUD"');
    expect(text).toContain('"scale":2');
  });

  it('writes a quantity root unit domain, and the compiler reads it as one', () => {
    const store = authoredStore();
    expect(
      store.dispatch({
        kind: 'setContextRoot',
        root: { path: 'loaded_mass', primitive: 'quantity', units: ['kg', 'lb'], scale: 2 },
      }).ok,
    ).toBe(true);

    const compiled = compile(serializeDocument(store.getState().document));
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.schema.context?.roots).toEqual([
      { path: 'loaded_mass', primitive: 'quantity', units: ['kg', 'lb'], scale: 2 },
    ]);
  });

  it('refuses a currency on a root that cannot hold one', () => {
    const store = authoredStore();
    const result = store.dispatch({
      kind: 'setContextRoot',
      root: { path: 'count', primitive: 'integer', currency: 'AUD' } as never,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.path).toBe('#.root.currency');
    expect(result.refusal.detail).toContain('only a `money` declaration states a currency');
  });
});

describe('a dataset column states its domain', () => {
  function table(): ReturnType<typeof createDatasetStore> {
    return createDatasetStore(
      createDatasetTable({
        tableId: 't_stock',
        tableVersion: 1,
        kind: 'lookup',
        binding: 'data',
        effectiveFrom: '2026-01-01',
        effectiveTo: '2027-01-01',
        hitPolicy: 'UNIQUE',
      }),
    );
  }

  it('keeps a quantity column unit domain and scale through the save', () => {
    const store = table();
    const columns: readonly DatasetColumn[] = [
      { columnId: 'item', primitive: 'string', role: 'key' },
      { columnId: 'mass', primitive: 'quantity', role: 'output', units: ['kg'], scale: 2 },
    ];
    const result = store.dispatch({ kind: 'setDatasetColumns', tableId: 't_stock', columns });

    expect(result.ok).toBe(true);
    const text = serializeDocument(store.getState().document);
    expect(text).toContain('"units":["kg"]');
    expect(text).toContain('"scale":2');
  });

  it('refuses a unit domain on a column that cannot hold one', () => {
    const store = table();
    const result = store.dispatch({
      kind: 'setDatasetColumns',
      tableId: 't_stock',
      columns: [{ columnId: 'item', primitive: 'string', role: 'key', units: ['kg'] } as never],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.detail).toContain('only a `quantity` column states its unit domain');
  });

  it('refuses a scale outside the digits a quantity may state', () => {
    const store = table();
    const result = store.dispatch({
      kind: 'setDatasetColumns',
      tableId: 't_stock',
      columns: [
        { columnId: 'item', primitive: 'string', role: 'key' },
        { columnId: 'mass', primitive: 'quantity', role: 'output', scale: 9 },
      ],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.detail).toContain('between 0 and 6 fractional digits');
  });
});

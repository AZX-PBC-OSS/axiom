import { describe, expect, it } from 'vitest';
import {
  HISTORY_LIMIT,
  createAuthoringStore,
  createDatasetStore,
  createDatasetTable,
  createEmptySchema,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringStore, DatasetStore } from '@azx-pbc/axiom-builder';

/**
 * Cross-cutting dispatch contracts shared by the schema and dataset stores.
 *
 * The cases exercise no-edit identity and history, structural sharing, catalogue pruning,
 * subscriber delivery, and retained-history reporting through the public store surfaces.
 */

function schemaDraft(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'dispatch_invariants', defaultLocale: 'en' }),
  );
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_a', label: 'A', primitive: 'string', control: 'text' },
  });
  store.dispatch({ kind: 'setDocumentTitle', text: 'The form' });
  return store;
}

/** Two declared fields, so either one can be removed without emptying the list (`minItems: 1`). */
function twoFieldDraft(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'dispatch_invariants', defaultLocale: 'en' }),
  );
  for (const fieldId of ['f_a', 'f_b']) {
    store.dispatch({
      kind: 'addField',
      field: { fieldId, label: `Label ${fieldId}`, primitive: 'string', control: 'text' },
    });
  }
  return store;
}

function lookupTable(): DatasetStore {
  const store = createDatasetStore(
    createDatasetTable({
      tableId: 't_rates',
      tableVersion: 1,
      kind: 'lookup',
      binding: 'behavior',
      hitPolicy: 'FIRST',
    }),
  );
  const columns = store.dispatch({
    kind: 'setDatasetColumns',
    tableId: 't_rates',
    columns: [
      { columnId: 'c_code', primitive: 'string', role: 'key' },
      { columnId: 'c_rate', primitive: 'integer', role: 'output' },
    ],
  });
  if (!columns.ok) throw new Error(`columns refused: ${columns.refusal.code}`);
  const row = store.dispatch({
    kind: 'addDatasetRow',
    tableId: 't_rates',
    row: {
      rowId: 'r_one',
      key: [{ kind: 'string', value: 'a' }],
      output: { c_rate: { kind: 'integer', value: 1 } },
    },
  });
  if (!row.ok) throw new Error(`row refused: ${row.refusal.code}`);
  return store;
}

describe('a dispatch that states the value already there is not an edit', () => {
  it('commits no undo step when a command restates the title', () => {
    const store = schemaDraft();
    const before = store.getState();
    const steps = store.history().length;

    const outcome = store.dispatch({ kind: 'setDocumentTitle', text: 'The form' });

    expect(outcome.ok).toBe(true);
    expect(serializeDocument(store.getState().document)).toBe(serializeDocument(before.document));
    // The document is byte-identical, so the author's next undo must reach the previous real
    // edit rather than a step that moves between two identical documents.
    expect(store.history()).toHaveLength(steps);
    // The snapshot is the one the host already renders: a subscriber compares it by identity.
    expect(store.getState()).toBe(before);
  });

  it('commits no undo step when a command restates the locale set', () => {
    const store = schemaDraft();
    const document = store.getState().document;
    const before = store.getState();
    const steps = store.history().length;
    const locales = document.locales ?? ['en'];
    const defaultLocale = document.defaultLocale ?? 'en';

    store.dispatch({ kind: 'setLocales', locales, defaultLocale });

    expect(store.history()).toHaveLength(steps);
    expect(store.getState()).toBe(before);
  });
});

describe('an edit retains the subtrees it does not touch', () => {
  it('shares sibling declarations, layout, rules and catalogue entries across command groups', () => {
    const store = twoFieldDraft();
    const rule = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_a',
        expression: { mode: 'advanced', source: 'true' },
      },
    });
    if (!rule.ok) throw new Error(rule.refusal.detail);
    const before = store.getState().document;

    const edited = store.dispatch({
      kind: 'editField',
      fieldId: 'f_a',
      field: { control: 'textarea' },
    });
    if (!edited.ok) throw new Error(edited.refusal.detail);
    const afterEdit = store.getState().document;
    expect(afterEdit.fields[0]).not.toBe(before.fields[0]);
    expect(afterEdit.fields[1]).toBe(before.fields[1]);
    expect(afterEdit.layout).toBe(before.layout);
    expect(afterEdit.rules).toBe(before.rules);
    expect(afterEdit.messages).toBe(before.messages);

    const titled = store.dispatch({ kind: 'setDocumentTitle', text: 'A shared document' });
    if (!titled.ok) throw new Error(titled.refusal.detail);
    const afterTitle = store.getState().document;
    expect(afterTitle.messages).not.toBe(afterEdit.messages);
    expect(afterTitle.messages['field.f_b']).toBe(afterEdit.messages['field.f_b']);
    expect(afterTitle.fields).toBe(afterEdit.fields);
    expect(afterTitle.layout).toBe(afterEdit.layout);
    expect(afterTitle.rules).toBe(afterEdit.rules);
  });
});

describe('the dataset store states the schema store’s no-edit contract', () => {
  it('commits no undo step when a command restates the table', () => {
    const store = lookupTable();
    const before = store.getState();
    const steps = store.history().length;

    const outcome = store.dispatch({
      kind: 'setDatasetHitPolicy',
      tableId: 't_rates',
      policy: { hitPolicy: 'FIRST' },
    });

    expect(outcome.ok).toBe(true);
    expect(store.history()).toHaveLength(steps);
    expect(store.getState()).toBe(before);
  });
});

describe('the dataset store states the schema store’s coalescing contract', () => {
  it('starts a new undo step when the author returns to one cell', () => {
    const store = lookupTable();
    const write = (value: number): void => {
      store.dispatch({
        kind: 'setDatasetCell',
        tableId: 't_rates',
        rowId: 'r_one',
        columnId: 'c_rate',
        input: { kind: 'integer', value },
      });
    };

    write(2);
    write(3);
    const steps = store.history().length;
    // The author leaves the cell and comes back: the schema store's `seal()` is how a host states
    // that, and the dataset store claims the same contract.
    expect(
      store.seal,
      'the dataset store states no `seal()`, so a coalescing run cannot be ended',
    ).toBeTypeOf('function');
    store.seal();
    write(4);

    // One step for the first visit, one for the second: a single undo must not revert both.
    expect(store.history()).toHaveLength(steps + 1);
  });
});

describe('a removal takes the text it leaves unreachable with it', () => {
  it('prunes a removed field’s minted entries so its id can be declared again', () => {
    const store = twoFieldDraft();
    expect(Object.keys(store.getState().document.messages)).toEqual(['field.f_a', 'field.f_b']);

    const removed = store.dispatch({ kind: 'removeField', fieldId: 'f_a' });
    expect(removed.ok).toBe(true);
    // `field.f_a` is named by nothing now, and `setMessageText` refuses a key nothing names, so the
    // entry can neither be read by a renderer nor repaired by an author.
    expect(Object.keys(store.getState().document.messages)).toEqual(['field.f_b']);

    // The value identity the removal freed has to be declarable again; a rule or a recorded value
    // still refers to it by name.
    const readded = store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_a', label: 'A again', primitive: 'string', control: 'text' },
    });
    expect(readded.ok, readded.ok ? '' : `${readded.refusal.code}: ${readded.refusal.detail}`).toBe(
      true,
    );
  });

  it('prunes every minted key of a removed record array and its members', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'dispatch_invariants', defaultLocale: 'en' }),
    );
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_keep', label: 'Keep', primitive: 'string', control: 'text' },
    });
    const added = store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        label: 'Rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_code',
              label: 'Code',
              primitive: 'string',
              control: 'select',
              options: [{ code: 'a', label: 'A' }],
            },
          },
          {
            kind: 'record',
            recordId: 'f_nested',
            members: [
              {
                kind: 'field',
                field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
              },
            ],
          },
        ],
      },
    });
    expect(added.ok, added.ok ? '' : `${added.refusal.code}: ${added.refusal.detail}`).toBe(true);
    expect(Object.keys(store.getState().document.messages).sort()).toEqual([
      'field.f_keep',
      'field.f_rows',
      'field.f_rows.f_code',
      'field.f_rows.f_nested.f_note',
      'option.f_rows.f_code.a',
    ]);

    const removed = store.dispatch({ kind: 'removeField', fieldId: 'f_rows' });
    expect(removed.ok, removed.ok ? '' : `${removed.refusal.code}: ${removed.refusal.detail}`).toBe(
      true,
    );
    // The container, every member and the member's option are gone, so no minted key is left to
    // reserve the tree against a second declaration of the same ids.
    expect(Object.keys(store.getState().document.messages)).toEqual(['field.f_keep']);
    expect(
      store.dispatch({
        kind: 'addRecordArray',
        array: {
          fieldId: 'f_rows',
          label: 'Rows',
          rowKey: { mode: 'assigned' },
          members: [
            {
              kind: 'field',
              field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
            },
          ],
        },
      }).ok,
    ).toBe(true);
  });

  it('prunes a removed layout node’s title entry', () => {
    const store = twoFieldDraft();
    const added = store.dispatch({
      kind: 'addLayoutNode',
      node: { kind: 'section', titleKey: 'layout.sec_one', children: [] },
    });
    expect(added.ok).toBe(true);
    store.dispatch({
      kind: 'setMessageText',
      messageKey: 'layout.sec_one',
      locale: 'en',
      text: 'Section one',
    });
    expect(Object.keys(store.getState().document.messages)).toContain('layout.sec_one');

    const removed = store.dispatch({ kind: 'removeLayoutNode', target: [2] });
    expect(removed.ok, removed.ok ? '' : removed.refusal.code).toBe(true);
    expect(Object.keys(store.getState().document.messages)).not.toContain('layout.sec_one');
  });
});

describe('one subscriber cannot starve the others', () => {
  it('delivers a committed change to every listener when an earlier one throws', () => {
    const store = schemaDraft();
    let delivered = 0;
    store.subscribe(() => {
      throw new Error('the host listener threw');
    });
    store.subscribe(() => {
      delivered += 1;
    });

    let thrown: unknown;
    try {
      store.dispatch({ kind: 'setDocumentTitle', text: 'After the throw' });
    } catch (error) {
      thrown = error;
    }

    // The commit landed either way, so the state a later listener renders must describe it.
    expect(serializeDocument(store.getState().document)).toContain('After the throw');
    expect(delivered, 'the second subscriber was never told the document moved').toBe(1);
    // Delivering to everyone is half the contract; the other half is that the error is not
    // swallowed, so a host still learns its own listener failed.
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toMatchObject({ message: 'the host listener threw' });
  });
});

describe('the history reports every step it retains', () => {
  it('includes the oldest retained step after truncation', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'dispatch_invariants', defaultLocale: 'en' }),
    );
    // A title alone leaves no declarations, which the candidate gate refuses; one field makes the
    // document a draft, and its own step is the first the truncation drops.
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_a', label: 'A', primitive: 'string', control: 'text' },
    });
    const dispatches = HISTORY_LIMIT + 5;
    for (let index = 0; index < dispatches; index += 1) {
      const outcome = store.dispatch(
        { kind: 'setDocumentTitle', text: `Title ${index}` },
        { actor: `actor-${index}` },
      );
      expect(
        outcome.ok,
        outcome.ok ? '' : `${outcome.refusal.code}: ${outcome.refusal.detail}`,
      ).toBe(true);
    }

    const steps = store.history();
    // The chain keeps `HISTORY_LIMIT` undo steps and the state they undo to: after truncation
    // node 0 is itself a committed state, so every retained node up to the cursor states a step.
    expect(steps).toHaveLength(HISTORY_LIMIT + 1);
    const firstRetained = dispatches - HISTORY_LIMIT - 1;
    expect(steps[0]?.actor).toBe(`actor-${firstRetained}`);

    // The node that step belongs to is what a full undo run reaches, so the trail and the cursor
    // describe the same oldest state.
    while (store.canUndo()) store.undo();
    expect(store.getState().document.messages['title']).toEqual({ en: `Title ${firstRetained}` });
  });
});

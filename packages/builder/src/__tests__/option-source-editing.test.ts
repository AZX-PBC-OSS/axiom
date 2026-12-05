import { describe, expect, it } from 'vitest';
import {
  createAuthoringStore,
  createEmptySchema,
  parseCommand,
  referencesOf,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringStore } from '@azx-pbc/axiom-builder';

function dispatchOk(store: AuthoringStore, command: AuthoringCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    throw new Error(
      `${command.kind} refused (${outcome.refusal.code} at ${outcome.refusal.path}): ${outcome.refusal.detail}`,
    );
  }
}

function storeWithRegionAndSite(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'option_source_edit', locales: ['en'], defaultLocale: 'en' }),
  );
  dispatchOk(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_region',
      label: 'Region',
      primitive: 'string',
      control: 'text',
    },
  });
  dispatchOk(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_country',
      label: 'Country',
      primitive: 'string',
      control: 'text',
    },
  });
  dispatchOk(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_tags',
      label: 'Tags',
      primitive: 'array',
      control: 'tags',
      items: 'string',
      rowKey: { mode: 'assigned' },
    },
  });
  dispatchOk(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_site',
      label: 'Site',
      primitive: 'string',
      control: 'select',
      optionSource: { kind: 'host', sourceId: 'sites', dependsOn: ['f_region'] },
    },
  });
  return store;
}

describe('editing optionSource on an unpublished field', () => {
  it('updates dependsOn and sourceId in place without losing identity, layout, or undo history', () => {
    const store = storeWithRegionAndSite();
    const before = serializeDocument(store.getState().document);

    const outcome = store.dispatch({
      kind: 'editField',
      fieldId: 'f_site',
      field: {
        optionSource: {
          kind: 'host',
          sourceId: 'regional_sites',
          dependsOn: ['f_region', 'f_country'],
        },
      },
    });

    expect(outcome).toMatchObject({ ok: true });
    const site = store.getState().document.fields.find((field) => field.fieldId === 'f_site');
    expect(site?.optionSource).toEqual({
      kind: 'host',
      sourceId: 'regional_sites',
      dependsOn: ['f_region', 'f_country'],
    });
    expect(site?.labelKey).toBe('field.f_site');
    expect(store.getState().document.layout.some((node) => node['fieldId'] === 'f_site')).toBe(
      true,
    );
    expect(referencesOf(store.getState().document, 'f_country').references).toContainEqual({
      kind: 'option_source',
      path: '$.fields[3].optionSource.dependsOn[1]',
    });

    expect(store.undo().ok).toBe(true);
    expect(serializeDocument(store.getState().document)).toBe(before);
  });

  it('switches an unpublished field between host and field option sources', () => {
    const store = storeWithRegionAndSite();

    dispatchOk(store, {
      kind: 'editField',
      fieldId: 'f_site',
      field: { optionSource: { kind: 'field', fieldId: 'f_tags' } },
    });
    expect(
      store.getState().document.fields.find((field) => field.fieldId === 'f_site')?.optionSource,
    ).toEqual({ kind: 'field', fieldId: 'f_tags' });

    dispatchOk(store, {
      kind: 'editField',
      fieldId: 'f_site',
      field: { optionSource: { kind: 'host', sourceId: 'all_sites' } },
    });
    expect(
      store.getState().document.fields.find((field) => field.fieldId === 'f_site')?.optionSource,
    ).toEqual({ kind: 'host', sourceId: 'all_sites' });
  });

  it('pairs control and optionSource changes atomically in one editField command', () => {
    const store = storeWithRegionAndSite();

    dispatchOk(store, {
      kind: 'editField',
      fieldId: 'f_country',
      field: {
        control: 'select',
        optionSource: { kind: 'host', sourceId: 'countries' },
      },
    });
    expect(
      store.getState().document.fields.find((field) => field.fieldId === 'f_country'),
    ).toMatchObject({
      control: 'select',
      optionSource: { kind: 'host', sourceId: 'countries' },
    });

    dispatchOk(store, {
      kind: 'editField',
      fieldId: 'f_country',
      field: { control: 'text', optionSource: null },
    });
    const cleared = store.getState().document.fields.find((field) => field.fieldId === 'f_country');
    expect(cleared?.control).toBe('text');
    expect(cleared).not.toHaveProperty('optionSource');
  });

  it('updates optionSource on a field nested inside a container', () => {
    const store = storeWithRegionAndSite();
    dispatchOk(store, {
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_row_site',
              label: 'Row site',
              primitive: 'string',
              control: 'select',
              optionSource: { kind: 'host', sourceId: 'sites' },
            },
          },
        ],
      },
    });

    dispatchOk(store, {
      kind: 'editField',
      fieldId: 'f_row_site',
      field: {
        optionSource: { kind: 'host', sourceId: 'sites', dependsOn: ['f_region'] },
      },
    });

    const rows = store.getState().document.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.fields?.[0]?.optionSource).toEqual({
      kind: 'host',
      sourceId: 'sites',
      dependsOn: ['f_region'],
    });
  });

  it('treats restating an identical optionSource as a no-op without adding an undo step', () => {
    const store = storeWithRegionAndSite();
    const beforeState = store.getState();

    const outcome = store.dispatch({
      kind: 'editField',
      fieldId: 'f_site',
      field: { optionSource: { kind: 'host', sourceId: 'sites', dependsOn: ['f_region'] } },
    });

    expect(outcome).toMatchObject({ ok: true });
    expect(store.getState().document).toBe(beforeState.document);
  });

  it('refuses clearing optionSource on a chooser with no declared options', () => {
    const store = storeWithRegionAndSite();
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'editField',
      fieldId: 'f_site',
      field: { optionSource: null },
    });

    expect(outcome).toMatchObject({
      ok: false,
      refusal: { code: 'MISSING_OPTION_DOMAIN', path: '$.fields' },
    });
    expect(store.getState()).toBe(before);
  });

  it('refuses optionSource edits on a published field while allowing copy edits', () => {
    const draft = storeWithRegionAndSite().getState().document;
    const store = createAuthoringStore(draft, {
      published: { schemaVersion: 1, fields: ['f_site'] },
    });
    const before = store.getState();

    for (const field of [
      { optionSource: { kind: 'host', sourceId: 'sites', dependsOn: ['f_country'] } as const },
      { optionSource: null },
    ]) {
      const refused = store.dispatch({ kind: 'editField', fieldId: 'f_site', field });
      expect(refused).toMatchObject({
        ok: false,
        refusal: { code: 'PUBLISHED_FIELD', path: '$.fields' },
      });
      expect(store.getState()).toBe(before);
    }

    const copyEdit = store.dispatch({
      kind: 'editField',
      fieldId: 'f_site',
      field: { descriptionKey: 'field.f_site.help' },
    });
    expect(copyEdit).toMatchObject({ ok: true });
  });

  it('refuses setting optionSource alongside declared options or on an ineligible primitive', () => {
    const store = storeWithRegionAndSite();
    dispatchOk(store, {
      kind: 'addField',
      field: {
        fieldId: 'f_static',
        label: 'Static',
        primitive: 'string',
        control: 'select',
        options: [{ code: 'a', label: 'A' }],
      },
    });
    dispatchOk(store, {
      kind: 'addField',
      field: {
        fieldId: 'f_amount',
        label: 'Amount',
        primitive: 'decimal',
        control: 'decimal',
      },
    });

    const beforeStatic = store.getState();
    expect(
      store.dispatch({
        kind: 'editField',
        fieldId: 'f_static',
        field: { optionSource: { kind: 'host', sourceId: 'sites' } },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'INVALID_STRUCTURE' } });
    expect(store.getState()).toBe(beforeStatic);

    const beforeAmount = store.getState();
    expect(
      store.dispatch({
        kind: 'editField',
        fieldId: 'f_amount',
        field: { optionSource: { kind: 'host', sourceId: 'sites' } },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'INVALID_STRUCTURE' } });
    expect(store.getState()).toBe(beforeAmount);
  });

  it.each([
    ['unknown optionSource kind', { kind: 'cache', sourceId: 'sites' }],
    ['missing host sourceId', { kind: 'host' }],
    ['empty dependsOn list', { kind: 'host', sourceId: 'sites', dependsOn: [] }],
    ['duplicate dependsOn entry', { kind: 'host', sourceId: 'sites', dependsOn: ['f_a', 'f_a'] }],
    ['invalid dependsOn identifier', { kind: 'host', sourceId: 'sites', dependsOn: ['Bad-Id'] }],
    ['extra host member', { kind: 'host', sourceId: 'sites', extra: true }],
    ['invalid field source fieldId', { kind: 'field', fieldId: 'Bad-Id' }],
    ['non-object optionSource', 'sites'],
  ] as const)('refuses malformed editField optionSource (%s)', (_label, optionSource) => {
    const parsed = parseCommand({
      kind: 'editField',
      fieldId: 'f_site',
      field: { optionSource },
    });
    expect(parsed).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND' },
    });
  });
});

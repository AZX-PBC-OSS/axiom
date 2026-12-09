import { describe, expect, it } from 'vitest';
import {
  buildDocument,
  checkDatasetPin,
  compilePreview,
  createAuthoringStore,
  createDatasetStore,
  createDatasetTable,
  createEmptySchema,
  diffAgainstCompiled,
  diffAgainstPublished,
  fieldCards,
  parseCommand,
  parseDatasetCommand,
  reviewDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoringCommand,
  AuthoringStore,
  DatasetCommand,
  DatasetStore,
} from '@azx-pbc/axiom-builder';
import { applyCommand } from '../store/apply.js';

function dispatchOk(store: AuthoringStore, command: AuthoringCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    throw new Error(
      `${command.kind} refused (${outcome.refusal.code} at ${outcome.refusal.path}): ${outcome.refusal.detail}`,
    );
  }
}

function dispatchDatasetOk(store: DatasetStore, command: DatasetCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    throw new Error(
      `${command.kind} refused (${outcome.refusal.code} at ${outcome.refusal.path}): ${outcome.refusal.detail}`,
    );
  }
}

function assertNoOwnUndefined(value: unknown, path = '$'): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoOwnUndefined(entry, `${path}[${String(index)}]`));
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) {
      throw new Error(`found explicit undefined at ${path}.${key}`);
    }
    assertNoOwnUndefined(entry, `${path}.${key}`);
  }
}

describe('command reader normalization under exactOptionalPropertyTypes', () => {
  it('normalizes addField explicit-undefined optional members identically to omitting them', () => {
    const omitted: AuthoringCommand = {
      kind: 'addField',
      field: {
        fieldId: 'f_site',
        label: 'Site',
        primitive: 'string',
        control: 'select',
        optionSource: { kind: 'host', sourceId: 's_sites' },
      },
    };
    const explicitUndefined: AuthoringCommand = {
      kind: 'addField',
      field: {
        fieldId: 'f_site',
        label: 'Site',
        primitive: 'string',
        control: 'select',
        items: undefined,
        currency: undefined,
        scale: undefined,
        units: undefined,
        unit: undefined,
        step: undefined,
        minimum: undefined,
        maximum: undefined,
        minimumMessage: undefined,
        maximumMessage: undefined,
        members: undefined,
        options: undefined,
        optionSource: { kind: 'host', sourceId: 's_sites', dependsOn: undefined },
        covers: undefined,
        rowKey: undefined,
        placement: undefined,
        colSpan: undefined,
        parent: undefined,
        index: undefined,
        annotations: undefined,
      },
    };

    const parsedOmitted = parseCommand(omitted);
    const parsedExplicit = parseCommand(explicitUndefined);
    expect(parsedOmitted).toEqual(parsedExplicit);
    if (!parsedExplicit.ok) throw new Error(parsedExplicit.refusal.detail);
    assertNoOwnUndefined(parsedExplicit.command);

    const storeA = createAuthoringStore(
      createEmptySchema({ schemaId: 'parity_add', defaultLocale: 'en', locales: ['en'] }),
    );
    const storeB = createAuthoringStore(
      createEmptySchema({ schemaId: 'parity_add', defaultLocale: 'en', locales: ['en'] }),
    );
    dispatchOk(storeA, omitted);
    dispatchOk(storeB, explicitUndefined);
    expect(serializeDocument(storeB.getState().document)).toBe(
      serializeDocument(storeA.getState().document),
    );
    assertNoOwnUndefined(storeB.getState().document);
  });

  it('normalizes addRecordArray with annotations: undefined and other optional members undefined', () => {
    const omitted: AuthoringCommand = {
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_items',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
          },
        ],
      },
    };
    const explicitUndefined: AuthoringCommand = {
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_items',
        label: undefined,
        rowKey: { mode: 'assigned', fieldId: undefined },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_code',
              label: 'Code',
              primitive: 'string',
              control: 'text',
              annotations: undefined,
            },
          },
        ],
        placement: undefined,
        colSpan: undefined,
        parent: undefined,
        annotations: undefined,
      },
    };

    const parsedOmitted = parseCommand(omitted);
    const parsedExplicit = parseCommand(explicitUndefined);
    expect(parsedOmitted).toEqual(parsedExplicit);

    const storeA = createAuthoringStore(
      createEmptySchema({ schemaId: 'parity_array', defaultLocale: 'en', locales: ['en'] }),
    );
    const storeB = createAuthoringStore(
      createEmptySchema({ schemaId: 'parity_array', defaultLocale: 'en', locales: ['en'] }),
    );
    dispatchOk(storeA, omitted);
    dispatchOk(storeB, explicitUndefined);
    expect(serializeDocument(storeB.getState().document)).toBe(
      serializeDocument(storeA.getState().document),
    );
    assertNoOwnUndefined(storeB.getState().document);
  });

  it('preserves null = clear vs undefined = untouched on editField and keeps unchanged() no-ops', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'three_state_field', defaultLocale: 'en', locales: ['en'] }),
    );
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    dispatchOk(store, {
      kind: 'editField',
      fieldId: 'f_note',
      field: {
        descriptionKey: 'field.f_note.help',
        placeholderKey: 'field.f_note.placeholder',
      },
    });

    // Clear descriptionKey with null while explicitly passing undefined on placeholderKey and others.
    dispatchOk(store, {
      kind: 'editField',
      fieldId: 'f_note',
      field: {
        control: undefined,
        descriptionKey: null,
        placeholderKey: undefined,
        onHide: undefined,
        annotations: undefined,
        optionSource: undefined,
      },
    });

    const field = store.getState().document.fields[0];
    expect(field).toBeDefined();
    expect(Object.hasOwn(field ?? {}, 'descriptionKey')).toBe(false);
    expect(field?.placeholderKey).toBe('field.f_note.placeholder');
    assertNoOwnUndefined(store.getState().document);
    expect(() => serializeDocument(store.getState().document)).not.toThrow();

    // Restating the same placeholder with undefined on every other member is a true no-op.
    const beforeNoOp = store.getState();
    const noOp = store.dispatch({
      kind: 'editField',
      fieldId: 'f_note',
      field: {
        placeholderKey: 'field.f_note.placeholder',
        descriptionKey: undefined,
      },
    });
    expect(noOp.ok).toBe(true);
    if (noOp.ok) expect(noOp.state).toBe(beforeNoOp);

    // An edit whose only members are explicit undefined is refused as an empty edit.
    expect(
      parseCommand({
        kind: 'editField',
        fieldId: 'f_note',
        field: { descriptionKey: undefined, placeholderKey: undefined },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });
  });

  it('preserves null = clear vs undefined = untouched on setFieldDeclaration and normalizes TestCaseSpec', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'three_state_decl', defaultLocale: 'en', locales: ['en'] }),
    );
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    dispatchOk(store, {
      kind: 'setFieldDeclaration',
      fieldId: 'f_note',
      declaration: {
        required: true,
        requiredMessageKey: 'field.f_note.required',
        minLength: 2,
        minLengthMessageKey: 'field.f_note.min_length',
        requiredTestCases: [
          {
            caseId: 'c_present',
            expected: 'PASS',
            values: { f_note: 'ok' },
            context: undefined,
            redacted: [{ fieldId: 'f_note', rowKey: undefined }],
            sessionWrites: undefined,
            accessOverlay: {
              accessVersion: 1,
              defaultAccess: undefined,
              allowMaskedRead: undefined,
              rules: [],
            },
            recordDate: undefined,
            capabilities: undefined,
            tier: undefined,
          },
        ],
        maxLength: undefined,
      },
    });

    assertNoOwnUndefined(store.getState().document);
    expect(() => serializeDocument(store.getState().document)).not.toThrow();

    // Clear minLength + message key via null while leaving required untouched via undefined.
    dispatchOk(store, {
      kind: 'setFieldDeclaration',
      fieldId: 'f_note',
      declaration: {
        required: undefined,
        minLength: null,
        minLengthMessageKey: null,
      },
    });

    const field = store.getState().document.fields[0];
    expect(field?.required).toBe(true);
    expect(Object.hasOwn(field ?? {}, 'minLength')).toBe(false);
    expect(Object.hasOwn(field ?? {}, 'minLengthMessageKey')).toBe(false);
    assertNoOwnUndefined(store.getState().document);

    // All-undefined declaration edit is refused.
    expect(
      parseCommand({
        kind: 'setFieldDeclaration',
        fieldId: 'f_note',
        declaration: { required: undefined, minLength: undefined },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });
  });

  it('preserves null = clear vs undefined = untouched in editLayoutNode and mergedLayoutNode', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'layout_three_state', defaultLocale: 'en', locales: ['en'] }),
    );
    dispatchOk(store, {
      kind: 'addField',
      field: {
        fieldId: 'f_note',
        label: 'Note',
        primitive: 'string',
        control: 'text',
        placement: 'none',
      },
    });
    dispatchOk(store, {
      kind: 'addLayoutNode',
      node: {
        kind: 'section',
        titleKey: 'sec.title',
        descriptionKey: 'sec.help',
        children: [],
      },
      parent: undefined,
    });

    // Clear descriptionKey with null while keeping titleKey untouched via explicit undefined.
    dispatchOk(store, {
      kind: 'editLayoutNode',
      target: [0],
      node: {
        kind: 'section',
        descriptionKey: null,
        titleKey: undefined,
        children: undefined,
        columns: undefined,
      },
    });

    const node = store.getState().document.layout[0];
    expect(node).toEqual({ kind: 'section', titleKey: 'sec.title', children: [] });
    assertNoOwnUndefined(store.getState().document);
    expect(() => serializeDocument(store.getState().document)).not.toThrow();

    // Restating titleKey with undefined on other keys is a no-op via unchanged().
    const beforeNoOp = store.getState();
    const noOp = store.dispatch({
      kind: 'editLayoutNode',
      target: [0],
      node: { kind: 'section', titleKey: 'sec.title', descriptionKey: undefined },
    });
    expect(noOp.ok).toBe(true);
    if (noOp.ok) expect(noOp.state).toBe(beforeNoOp);

    // An edit with only kind + explicit undefined is refused as changing nothing.
    expect(
      parseCommand({
        kind: 'editLayoutNode',
        target: [0],
        node: { kind: 'section', descriptionKey: undefined },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });

    // Even when `applyCommand` is called directly without `parseCommand` stripping `undefined`,
    // `mergedLayoutNode` skips both `null` and `undefined` so `titleKey` stays untouched.
    const direct = applyCommand(
      store.getState().document,
      {
        kind: 'editLayoutNode',
        target: [0],
        node: { kind: 'section', titleKey: undefined, descriptionKey: 'sec.new_help' },
      },
      { fields: new Set(), rules: new Set() },
    );
    if (!direct.ok) throw new Error(direct.refusal.detail);
    expect(direct.applied.document.layout[0]).toEqual({
      kind: 'section',
      titleKey: 'sec.title',
      descriptionKey: 'sec.new_help',
      children: [],
    });
    assertNoOwnUndefined(direct.applied.document);
  });

  it('normalizes rules, suggestions, option availability, context roots, and dataset commands with explicit undefined', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'rules_and_ctx', defaultLocale: 'en', locales: ['en'] }),
    );
    dispatchOk(store, {
      kind: 'addField',
      field: {
        fieldId: 'f_choice',
        label: 'Choice',
        primitive: 'string',
        control: 'select',
        options: [{ code: 'a', label: 'A' }],
      },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_check',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_choice',
        message: 'Check failed',
        expression: { mode: 'advanced', source: 'present(f_choice)' },
        note: undefined,
        evaluateOn: undefined,
        severity: undefined,
        fieldIds: undefined,
        targetFieldId: undefined,
        messageKey: undefined,
        params: undefined,
        referWhen: undefined,
        reasons: undefined,
        overrideFieldId: undefined,
        gate: undefined,
        suggests: [
          {
            label: 'Set A',
            operations: [
              { kind: 'value', ref: { fieldId: 'f_choice', rowKey: undefined }, value: '"a"' },
            ],
          },
        ],
        testCases: undefined,
      },
    });
    dispatchOk(store, {
      kind: 'setOptionAvailability',
      fieldId: 'f_choice',
      code: 'a',
      availability: {
        availableWhen: 'true',
        reason: undefined,
        params: undefined,
        suggests: undefined,
      },
    });
    dispatchOk(store, {
      kind: 'setContextRoot',
      root: {
        path: 'tenant.tags',
        primitive: 'array',
        nullability: undefined,
        items: {
          primitive: 'string',
          currency: undefined,
          scale: undefined,
          units: undefined,
          unit: undefined,
        },
        currency: undefined,
        scale: undefined,
        units: undefined,
        unit: undefined,
      },
    });

    assertNoOwnUndefined(store.getState().document);
    expect(() => serializeDocument(store.getState().document)).not.toThrow();

    // Dataset commands with explicit undefined on optional members.
    const table = createDatasetTable({
      tableId: 't_rates',
      tableVersion: 1,
      kind: 'lookup',
      binding: 'behavior',
      hitPolicy: 'FIRST',
    });
    const datasetStore = createDatasetStore(table, { pin: undefined });
    dispatchDatasetOk(datasetStore, {
      kind: 'setDatasetColumns',
      tableId: 't_rates',
      columns: [
        { columnId: 'c_key', primitive: 'string', role: 'key', units: undefined, scale: undefined },
        {
          columnId: 'c_val',
          primitive: 'integer',
          role: 'output',
          units: undefined,
          scale: undefined,
        },
      ],
    });
    dispatchDatasetOk(datasetStore, {
      kind: 'addDatasetRow',
      tableId: 't_rates',
      row: {
        rowId: 'r_one',
        key: [{ kind: 'string', value: 'k1' }],
        outcome: undefined,
        output: { c_val: { kind: 'integer', value: 10 } },
      },
    });
    const parsedPolicy = parseDatasetCommand({
      kind: 'setDatasetHitPolicy',
      tableId: 't_rates',
      policy: { hitPolicy: 'FIRST', collectLimit: undefined },
    });
    expect(parsedPolicy).toEqual({
      ok: true,
      command: { kind: 'setDatasetHitPolicy', tableId: 't_rates', policy: { hitPolicy: 'FIRST' } },
    });
    assertNoOwnUndefined(datasetStore.getState().document);
    expect(() => serializeDocument(datasetStore.getState().document)).not.toThrow();
  });

  it('keeps strict refusal on unknown keys even when their value is undefined', () => {
    expect(
      parseCommand({
        kind: 'addField',
        field: { fieldId: 'f_a', label: 'A', primitive: 'string', control: 'text' },
        bogus: undefined,
      }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND', detail: expect.stringContaining('bogus') },
    });

    expect(
      parseCommand({
        kind: 'addField',
        field: {
          fieldId: 'f_a',
          label: 'A',
          primitive: 'string',
          control: 'text',
          bogus: undefined,
        },
      }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND', detail: expect.stringContaining('bogus') },
    });
  });

  it('keeps strict refusal on AuthoredMessage when both text and key keys are present even with undefined', () => {
    expect(
      parseCommand({
        kind: 'setOptionAvailability',
        fieldId: 'f_choice',
        code: 'a',
        availability: {
          availableWhen: 'true',
          reason: { text: 'Unavailable', key: undefined },
        },
      }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND', detail: expect.stringContaining('never both') },
    });

    expect(
      parseCommand({
        kind: 'setOptionAvailability',
        fieldId: 'f_choice',
        code: 'a',
        availability: {
          availableWhen: 'true',
          reason: { key: 'option.f_choice.a.unavailable', text: undefined },
        },
      }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND', detail: expect.stringContaining('never both') },
    });

    expect(
      parseCommand({
        kind: 'setOptionAvailability',
        fieldId: 'f_choice',
        code: 'a',
        availability: {
          availableWhen: 'true',
          reason: { key: undefined },
        },
      }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND', path: '#.availability.reason.key' },
    });
  });
});

describe('public builder option and context interfaces accept explicit undefined', () => {
  it('accepts explicit undefined on every builder options and context surface', () => {
    const empty = createEmptySchema({
      schemaId: 'builder_options',
      defaultLocale: 'en',
      locales: undefined,
      schemaVersion: undefined,
    });
    const store = createAuthoringStore(empty, {
      published: undefined,
    });
    const withBaseline = createAuthoringStore(empty, {
      published: { schemaVersion: 1, fields: [], rules: undefined },
    });
    expect(withBaseline.getState().document.schemaId).toBe('builder_options');

    const added = store.dispatch(
      {
        kind: 'addField',
        field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
      },
      { actor: undefined, at: undefined },
    );
    if (!added.ok) throw new Error(added.refusal.detail);
    const document = store.getState().document;

    expect(fieldCards(document, { published: undefined, diagnostics: undefined })).toHaveLength(1);

    const built = buildDocument(document, {
      target: undefined,
      producerVersion: undefined,
      tables: undefined,
      datasets: undefined,
    });
    if (!built.ok) throw new Error(built.diagnostics[0]?.detail ?? 'build failed');

    expect(
      diffAgainstPublished(built.schema, document, {
        datasets: undefined,
        tables: undefined,
        catalogue: undefined,
        upcasters: undefined,
        classify: undefined,
      }).kind,
    ).toBe('diff');

    expect(
      diffAgainstCompiled(built.schema, built.schema, {
        catalogue: undefined,
        upcasters: undefined,
        classify: undefined,
      }).kind,
    ).toBe('diff');

    const reviewed = reviewDocument(document, {
      target: undefined,
      producerVersion: undefined,
      tables: undefined,
      datasets: undefined,
      published: undefined,
      diff: undefined,
      suites: undefined,
      verify: undefined,
    });
    expect(reviewed.build.ok).toBe(true);

    const preview = compilePreview(document, {
      input: undefined,
      env: undefined,
      locale: undefined,
      strict: undefined,
      datasets: undefined,
      tables: undefined,
    });
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'preview failed');
    const engine = preview.createPreviewEngine({
      input: undefined,
      env: undefined,
      identity: undefined,
      ports: undefined,
    });
    expect(engine.getFormState().report.schemaId).toBe('builder_options');

    const table = createDatasetTable({
      tableId: 't_pin',
      tableVersion: 1,
      kind: 'set',
      binding: 'behavior',
    });
    const datasetStore = createDatasetStore(table, { pin: undefined });
    expect(datasetStore.getState().pin).toBeUndefined();
    expect(
      checkDatasetPin({ tableId: 't_pin', tableVersion: 1, sha256: undefined }, table),
    ).toMatchObject({
      status: 'match',
    });
  });
});

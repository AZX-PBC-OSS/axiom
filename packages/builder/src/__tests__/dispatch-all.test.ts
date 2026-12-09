import { describe, expect, it } from 'vitest';
import {
  buildDocument,
  compilePreview,
  createAuthoringStore,
  parseCommand,
} from '@azx-pbc/axiom-builder';
import type { AuthoringCommand } from '@azx-pbc/axiom-builder';
import { candidateCompiles } from '../../dist/store/measurement.js';
import { cleanMeasureStore, emptyFourLocale } from './fixtures.js';

describe('AuthoringStore.dispatchAll', () => {
  it('treats an empty batch as a no-op without compiling, notifying, or disturbing history', () => {
    const store = cleanMeasureStore();
    expect(
      store.dispatch({
        kind: 'addField',
        field: { fieldId: 'f_temp', label: 'Temp', primitive: 'string', control: 'text' },
      }).ok,
    ).toBe(true);
    expect(store.undo().ok).toBe(true);

    const beforeState = store.getState();
    const beforeHistory = store.history();
    const compilesBefore = candidateCompiles();
    let notifications = 0;
    store.subscribe(() => {
      notifications += 1;
    });

    const outcome = store.dispatchAll([]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.state).toBe(beforeState);
    expect(outcome.effects).toEqual({ coalesced: false, clamped: [], truncated: false });
    expect(store.getState()).toBe(beforeState);
    expect(store.history()).toEqual(beforeHistory);
    expect(store.canUndo()).toBe(beforeState.canUndo);
    expect(store.canRedo()).toBe(true);
    expect(candidateCompiles() - compilesBefore).toBe(0);
    expect(notifications).toBe(0);
  });

  it('commits a multi-command batch atomically with one compile, one notification, and one undo/redo step', () => {
    const store = cleanMeasureStore();
    const beforeDoc = store.getState().document;
    const historyBefore = store.history().length;
    const compilesBefore = candidateCompiles();
    let notifications = 0;
    store.subscribe(() => {
      notifications += 1;
    });

    const batch: readonly AuthoringCommand[] = [
      {
        kind: 'addField',
        field: { fieldId: 'f_notes', label: 'Notes', primitive: 'string', control: 'text' },
      },
      {
        kind: 'setMessageText',
        messageKey: 'field.f_notes',
        locale: 'es',
        text: 'Notas',
      },
      {
        kind: 'setMessageText',
        messageKey: 'field.f_notes',
        locale: 'pt',
        text: 'Notas',
      },
      {
        kind: 'setMessageText',
        messageKey: 'field.f_notes',
        locale: 'fr',
        text: 'Notes',
      },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_notes',
        declaration: { required: true },
      },
    ];

    const outcome = store.dispatchAll(batch, {
      actor: 'author@example',
      at: '2026-12-08T10:00:00Z',
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    // One candidate compile and one subscriber notification for the entire five-command batch.
    expect(candidateCompiles() - compilesBefore).toBe(1);
    expect(notifications).toBe(1);
    expect(outcome.effects.coalesced).toBe(false);

    const afterDoc = store.getState().document;
    expect(afterDoc.fields.find((field) => field.fieldId === 'f_notes')).toMatchObject({
      fieldId: 'f_notes',
      required: true,
    });
    expect(afterDoc.messages['field.f_notes']).toEqual({
      en: 'Notes',
      es: 'Notas',
      pt: 'Notas',
      fr: 'Notes',
    });
    expect(compilePreview(afterDoc, { locale: 'en' }).ok).toBe(true);

    // One history step records the batch attribution.
    const steps = store.history();
    expect(steps).toHaveLength(historyBefore + 1);
    expect(steps.at(-1)).toMatchObject({
      kind: 'batch',
      actor: 'author@example',
      at: '2026-12-08T10:00:00Z',
    });
    expect(steps.at(-1)?.summary).toContain('f_notes');

    // A single undo reverts every command in the batch; a single redo reapplies all of them.
    const undone = store.undo();
    expect(undone.ok).toBe(true);
    expect(store.getState().document).toBe(beforeDoc);
    expect(store.getState().document.fields.some((f) => f.fieldId === 'f_notes')).toBe(false);

    const redone = store.redo();
    expect(redone.ok).toBe(true);
    expect(store.getState().document).toBe(afterDoc);
  });

  it('rolls back atomically on a mid-batch parse failure without touching document, history, or listeners', () => {
    const store = cleanMeasureStore();
    expect(store.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 }).ok).toBe(true);
    expect(store.undo().ok).toBe(true);

    const beforeState = store.getState();
    const beforeHistory = store.history();
    const compilesBefore = candidateCompiles();
    let notifications = 0;
    store.subscribe(() => {
      notifications += 1;
    });

    const outcome = store.dispatchAll([
      {
        kind: 'addField',
        field: { fieldId: 'f_first', label: 'First', primitive: 'string', control: 'text' },
      },
      {
        kind: 'addField',
        field: { fieldId: 'Not An Identifier', label: 'Bad', primitive: 'string', control: 'text' },
      },
      {
        kind: 'addField',
        field: { fieldId: 'f_third', label: 'Third', primitive: 'string', control: 'text' },
      },
    ]);

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal.code).toBe('MALFORMED_COMMAND');
    expect(outcome.refusal.path).toBe('#.field.fieldId');
    expect(store.getState()).toBe(beforeState);
    expect(store.getState().document.fields.some((f) => f.fieldId === 'f_first')).toBe(false);
    expect(store.history()).toEqual(beforeHistory);
    expect(store.canRedo()).toBe(true);
    expect(candidateCompiles() - compilesBefore).toBe(0);
    expect(notifications).toBe(0);
  });

  it('rolls back atomically on a mid-batch apply refusal with the failing command context', () => {
    const store = createAuthoringStore(emptyFourLocale(), {
      published: { schemaVersion: 1, fields: ['f_locked'] },
    });
    expect(
      store.dispatch({
        kind: 'addField',
        field: { fieldId: 'f_locked', label: 'Locked', primitive: 'string', control: 'text' },
      }).ok,
    ).toBe(true);

    const beforeState = store.getState();
    const beforeHistory = store.history();
    const compilesBefore = candidateCompiles();
    let notifications = 0;
    store.subscribe(() => {
      notifications += 1;
    });

    const outcome = store.dispatchAll([
      {
        kind: 'addField',
        field: { fieldId: 'f_transient', label: 'Transient', primitive: 'string', control: 'text' },
      },
      {
        kind: 'removeField',
        fieldId: 'f_locked',
      },
    ]);

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal.code).toBe('PUBLISHED_FIELD');
    expect(outcome.refusal.detail).toContain('f_locked');
    expect(store.getState()).toBe(beforeState);
    expect(store.getState().document.fields.some((f) => f.fieldId === 'f_transient')).toBe(false);
    expect(store.history()).toEqual(beforeHistory);
    expect(candidateCompiles() - compilesBefore).toBe(0);
    expect(notifications).toBe(0);
  });

  it('rolls back atomically when the final candidate fails structural validation', () => {
    const store = cleanMeasureStore();
    const beforeState = store.getState();
    const beforeHistory = store.history();
    let notifications = 0;
    store.subscribe(() => {
      notifications += 1;
    });

    const outcome = store.dispatchAll([
      {
        kind: 'addField',
        field: { fieldId: 'f_good', label: 'Good', primitive: 'string', control: 'text' },
      },
      {
        kind: 'addLayoutNode',
        node: {
          kind: 'group',
          columns: 2,
          visibleWhen: 'f_measure > 0',
          children: [],
        },
      },
    ]);

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal.code).toBe('C11_VIOLATION');
    expect(store.getState()).toBe(beforeState);
    expect(store.getState().document.fields.some((f) => f.fieldId === 'f_good')).toBe(false);
    expect(store.history()).toEqual(beforeHistory);
    expect(notifications).toBe(0);
  });

  it('commits a batch whose intermediate state is repaired by a later command in the same batch', () => {
    const store = cleanMeasureStore();
    const groupIndex = store.getState().document.layout.length;

    const outcome = store.dispatchAll([
      { kind: 'addLayoutNode', node: { kind: 'group', columns: 1, children: [] } },
      {
        kind: 'addField',
        field: {
          fieldId: 'f_wide',
          label: 'Wide',
          primitive: 'string',
          control: 'text',
          parent: [groupIndex],
          colSpan: 2,
        },
      },
      { kind: 'setGroupColumns', group: [groupIndex], columns: 2 },
    ]);

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.state.document.fields.some((f) => f.fieldId === 'f_wide')).toBe(true);
  });

  it('treats a self-cancelling batch as a no-op without compiling or adding an undo frame', () => {
    const store = cleanMeasureStore();
    const beforeState = store.getState();
    const beforeHistory = store.history();
    const compilesBefore = candidateCompiles();
    let notifications = 0;
    store.subscribe(() => {
      notifications += 1;
    });

    const outcome = store.dispatchAll([
      { kind: 'setMessageText', messageKey: 'field.f_measure', locale: 'en', text: 'Temporary' },
      { kind: 'setMessageText', messageKey: 'field.f_measure', locale: 'en', text: 'Measure' },
    ]);

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.state).toBe(beforeState);
    expect(store.history()).toEqual(beforeHistory);
    expect(candidateCompiles() - compilesBefore).toBe(0);
    expect(notifications).toBe(0);
  });

  it('aggregates clamped fields across commands and does not coalesce multi-command batches into prior keystrokes', () => {
    const store = cleanMeasureStore();
    const firstGroup = store.getState().document.layout.length;
    expect(
      store.dispatchAll([
        { kind: 'addLayoutNode', node: { kind: 'group', columns: 2, children: [] } },
        {
          kind: 'addField',
          field: {
            fieldId: 'f_a',
            label: 'A',
            primitive: 'string',
            control: 'text',
            parent: [firstGroup],
            colSpan: 2,
          },
        },
        { kind: 'addLayoutNode', node: { kind: 'group', columns: 2, children: [] } },
        {
          kind: 'addField',
          field: {
            fieldId: 'f_b',
            label: 'B',
            primitive: 'string',
            control: 'text',
            parent: [firstGroup + 1],
            colSpan: 2,
          },
        },
      ]).ok,
    ).toBe(true);

    // A typing step with a coalesce key.
    expect(
      store.dispatch({
        kind: 'setMessageText',
        messageKey: 'field.f_a',
        locale: 'en',
        text: 'Alpha',
      }).ok,
    ).toBe(true);
    const stepsBefore = store.history().length;

    const clampedOutcome = store.dispatchAll([
      { kind: 'setMessageText', messageKey: 'field.f_a', locale: 'en', text: 'Alpha 2' },
      { kind: 'setGroupColumns', group: [firstGroup], columns: 1 },
      { kind: 'setGroupColumns', group: [firstGroup + 1], columns: 1 },
    ]);

    expect(clampedOutcome.ok).toBe(true);
    if (!clampedOutcome.ok) return;
    expect(clampedOutcome.effects.coalesced).toBe(false);
    expect(clampedOutcome.effects.clamped).toEqual([
      { fieldId: 'f_a', from: 2, to: 1 },
      { fieldId: 'f_b', from: 2, to: 1 },
    ]);
    expect(store.history()).toHaveLength(stepsBefore + 1);
  });
});

describe('AddRecordArraySpec.annotations parity', () => {
  it('parses, persists, and compiles governed annotations on addRecordArray', () => {
    const command: AuthoringCommand = {
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_line_items',
        label: 'Line items',
        rowKey: { mode: 'assigned' },
        annotations: {
          pii: true,
          sectionId: 'sec_billing',
          searchable: false,
          mergeClass: 'APPEND',
          retentionClass: 'SHORT',
          promote: true,
        },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_item_name',
              label: 'Item name',
              primitive: 'string',
              control: 'text',
            },
          },
        ],
      },
    };

    const parsed = parseCommand(command);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.command).toEqual(command);

    const store = createAuthoringStore({
      schemaId: 'record_array_annotations',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [],
      layout: [],
      messages: {},
    });

    const outcome = store.dispatch(command);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const declared = outcome.state.document.fields.find((f) => f.fieldId === 'f_line_items');
    expect(declared?.annotations).toEqual({
      pii: true,
      sectionId: 'sec_billing',
      searchable: false,
      mergeClass: 'APPEND',
      retentionClass: 'SHORT',
      promote: true,
    });
    expect(buildDocument(outcome.state.document).ok).toBe(true);
  });

  it('omits annotations on the declared field when omitted from AddRecordArraySpec', () => {
    const store = cleanMeasureStore();
    const outcome = store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_plain_rows',
        label: 'Plain rows',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_row_note',
              label: 'Row note',
              primitive: 'string',
              control: 'text',
            },
          },
        ],
      },
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const declared = outcome.state.document.fields.find((f) => f.fieldId === 'f_plain_rows');
    expect(declared).toBeDefined();
    expect(declared !== undefined && Object.hasOwn(declared, 'annotations')).toBe(false);
  });

  it('refuses malformed annotation values at parse time and unknown annotation keys at the candidate gate', () => {
    const malformedParse = parseCommand({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_bad_value',
        label: 'Bad value',
        rowKey: { mode: 'assigned' },
        annotations: { pii: 123 },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_col',
              label: 'Col',
              primitive: 'string',
              control: 'text',
            },
          },
        ],
      },
    });
    expect(malformedParse.ok).toBe(false);
    if (!malformedParse.ok) {
      expect(malformedParse.refusal.code).toBe('MALFORMED_COMMAND');
      expect(malformedParse.refusal.path).toBe('#.array.annotations.pii');
    }

    const store = cleanMeasureStore();
    const before = store.getState();
    const unknownKey = store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_unknown_ann',
        label: 'Unknown annotation',
        rowKey: { mode: 'assigned' },
        annotations: { notAGovernedAnnotation: true },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_col',
              label: 'Col',
              primitive: 'string',
              control: 'text',
            },
          },
        ],
      },
    });
    expect(unknownKey.ok).toBe(false);
    if (!unknownKey.ok) {
      expect(unknownKey.refusal.code).toBe('UNKNOWN_PROPERTY');
    }
    expect(store.getState()).toBe(before);
  });
});

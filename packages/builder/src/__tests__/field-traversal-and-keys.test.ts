import { describe, expect, it } from 'vitest';
import {
  authoredField,
  authoredFields,
  createAuthoringStore,
  createEmptySchema,
  fieldMessageKey,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoredField,
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
} from '@azx-pbc/axiom-builder';

function buildNestedDocument(): AuthoringDocument {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'field_traversal', defaultLocale: 'en', locales: ['en'] }),
  );
  const commands: readonly AuthoringCommand[] = [
    {
      kind: 'addField',
      field: { fieldId: 'f_top', label: 'Top', primitive: 'string', control: 'text' },
    },
    {
      kind: 'addField',
      field: {
        fieldId: 'f_panel',
        label: 'Panel',
        primitive: 'record',
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_measure',
              label: 'Measure',
              primitive: 'integer',
              control: 'integer',
            },
          },
          {
            kind: 'record',
            recordId: 'f_nested',
            members: [
              {
                kind: 'field',
                field: { fieldId: 'f_deep', label: 'Deep', primitive: 'string', control: 'text' },
              },
            ],
          },
        ],
      },
    },
    {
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
    },
  ];
  for (const command of commands) {
    const outcome = store.dispatch(command);
    if (!outcome.ok) throw new Error(`${command.kind} refused: ${outcome.refusal.detail}`);
  }
  return store.getState().document;
}

describe('authoredFields and authoredField traversal', () => {
  it('lists every field across top-level, nested record, and record-array declarations in order', () => {
    const empty = createEmptySchema({
      schemaId: 'empty_walk',
      defaultLocale: 'en',
      locales: ['en'],
    });
    expect(authoredFields(empty)).toEqual([]);

    const document = buildNestedDocument();
    const walked: readonly AuthoredField[] = authoredFields(document);
    expect(walked.map((entry) => ({ fieldId: entry.field.fieldId, trail: entry.trail }))).toEqual([
      { fieldId: 'f_top', trail: ['f_top'] },
      { fieldId: 'f_panel', trail: ['f_panel'] },
      { fieldId: 'f_measure', trail: ['f_panel', 'f_measure'] },
      { fieldId: 'f_nested', trail: ['f_panel', 'f_nested'] },
      { fieldId: 'f_deep', trail: ['f_panel', 'f_nested', 'f_deep'] },
      { fieldId: 'f_rows', trail: ['f_rows'] },
      { fieldId: 'f_code', trail: ['f_rows', 'f_code'] },
    ]);
  });

  it('finds top-level and nested declarations by fieldId and returns undefined when absent', () => {
    const document = buildNestedDocument();

    expect(authoredField(document, 'f_top')).toMatchObject({
      field: { fieldId: 'f_top', primitive: 'string' },
      trail: ['f_top'],
    });
    expect(authoredField(document, 'f_deep')).toMatchObject({
      field: { fieldId: 'f_deep', primitive: 'string' },
      trail: ['f_panel', 'f_nested', 'f_deep'],
    });
    expect(authoredField(document, 'f_code')).toMatchObject({
      field: { fieldId: 'f_code', primitive: 'string' },
      trail: ['f_rows', 'f_code'],
    });
    expect(authoredField(document, 'f_missing')).toBeUndefined();
  });

  it('short-circuits immediately on match without scanning subsequent branches', () => {
    const document = buildNestedDocument();
    let laterBranchVisited = false;
    const untouchedContainer: AuthoringField = {
      fieldId: 'f_later',
      primitive: 'record',
      get fields(): readonly AuthoringField[] {
        laterBranchVisited = true;
        return [];
      },
    };
    const synthetic: AuthoringDocument = {
      ...document,
      fields: [...document.fields, untouchedContainer],
    };

    const hit = authoredField(synthetic, 'f_deep');

    expect(hit?.trail).toEqual(['f_panel', 'f_nested', 'f_deep']);
    expect(laterBranchVisited).toBe(false);
  });
});

describe('fieldMessageKey', () => {
  it.each([
    ['label omitted', ['f_note'], undefined, 'field.f_note'],
    ['explicit label', ['f_note'], 'label', 'field.f_note'],
    ['help slot', ['f_note'], 'help', 'field.f_note.help'],
    ['placeholder slot', ['f_note'], 'placeholder', 'field.f_note.placeholder'],
    ['nested label', ['f_panel', 'f_nested', 'f_deep'], undefined, 'field.f_panel.f_nested.f_deep'],
    ['nested help', ['f_panel', 'f_measure'], 'help', 'field.f_panel.f_measure.help'],
    ['nested placeholder', ['f_rows', 'f_code'], 'placeholder', 'field.f_rows.f_code.placeholder'],
  ] as const)('produces canonical key for %s', (_label, trail, member, expected) => {
    expect(member === undefined ? fieldMessageKey(trail) : fieldMessageKey(trail, member)).toBe(
      expected,
    );
  });

  it('matches the labelKey minted by addField and addRecordArray', () => {
    const document = buildNestedDocument();
    for (const { field, trail } of authoredFields(document)) {
      if (field.labelKey !== undefined) {
        expect(field.labelKey).toBe(fieldMessageKey(trail));
        expect(field.labelKey).toBe(fieldMessageKey(trail, 'label'));
      }
    }
  });
});

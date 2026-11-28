import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import {
  FIELD_PALETTE,
  compilePreview,
  createAuthoringStore,
  createEmptySchema,
} from '@azx-pbc/axiom-builder';
import type { AuthoringStore } from '@azx-pbc/axiom-builder';
import { commitTranslations } from './fixtures.js';

/**
 * Repeating structures end to end.
 *
 * The runtime already renders a record array, its row key and its nested members; the builder
 * could not author one, so a measure or grade list stopped at a flat field. These cases author
 * one, compile it, preview it, reach a publishable verdict, and prove that two documents reached
 * by different command sequences are one behaviour — the same artifact hash — with a document
 * that round-trips through JSON byte for byte.
 */

function listStore(): AuthoringStore {
  return createAuthoringStore(
    createEmptySchema({ schemaId: 'measure_list', defaultLocale: 'en', locales: ['en'] }),
  );
}

/** A `grade` record array: one measure member, identified by the member's own code. */
function authorGradeList(store: AuthoringStore): void {
  const outcome = store.dispatch({
    kind: 'addRecordArray',
    array: {
      fieldId: 'f_grades',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      members: [
        {
          kind: 'field',
          field: {
            fieldId: 'f_code',
            label: 'Code',
            primitive: 'string',
            control: 'text',
          },
        },
      ],
    },
  });
  if (!outcome.ok) throw new Error(outcome.refusal.detail);
}

describe('a measure list', () => {
  it('offers a container row in the palette rather than a control on a record', () => {
    expect(FIELD_PALETTE).toContainEqual(
      expect.objectContaining({ kind: 'container', container: 'record_array' }),
    );
    expect(FIELD_PALETTE.filter((entry) => entry.kind === 'control')).not.toContainEqual(
      expect.objectContaining({ primitive: 'record' }),
    );
  });

  it('names the table itself, so a renderer has a title rather than the field id', () => {
    const store = listStore();
    const outcome = store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_lines',
        label: 'Line items',
        rowKey: { mode: 'assigned' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_label', label: 'Label', primitive: 'string', control: 'text' },
          },
        ],
      },
    });
    if (!outcome.ok) throw new Error(outcome.refusal.detail);

    const array = store.getState().document.fields[0];
    expect(array?.labelKey).toBe('field.f_lines');
    expect(store.getState().document.messages['field.f_lines']).toEqual({ en: 'Line items' });
  });

  it('authors the container and its first member as one undo entry', () => {
    const store = listStore();

    authorGradeList(store);

    const array = store.getState().document.fields[0];
    expect(array).toMatchObject({
      fieldId: 'f_grades',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [{ fieldId: 'f_code', primitive: 'string', control: 'text' }],
    });
    expect(store.getState().document.messages).toEqual({
      'field.f_grades.f_code': { en: 'Code' },
    });

    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.getState().document.fields).toEqual([]);
  });

  it('adds a row member and a nested record, each as its own undo step', () => {
    const store = listStore();
    authorGradeList(store);

    const measure = store.dispatch({
      kind: 'addRowMember',
      arrayFieldId: 'f_grades',
      member: {
        kind: 'field',
        field: {
          fieldId: 'f_score',
          label: 'Score',
          primitive: 'decimal',
          control: 'decimal',
        },
      },
    });
    expect(measure).toMatchObject({ ok: true });

    const nested = store.dispatch({
      kind: 'addRowMember',
      arrayFieldId: 'f_grades',
      member: {
        kind: 'record',
        recordId: 'f_rating',
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_value',
              label: 'Value',
              primitive: 'integer',
              control: 'integer',
            },
          },
        ],
      },
    });
    expect(nested).toMatchObject({ ok: true });

    expect(store.getState().document.fields[0]?.fields?.map((field) => field.fieldId)).toEqual([
      'f_code',
      'f_score',
      'f_rating',
    ]);
    expect(store.getState().document.fields[0]?.fields?.[2]?.fields?.[0]?.fieldId).toBe('f_value');
    expect(Object.keys(store.getState().document.messages)).toEqual([
      'field.f_grades.f_code',
      'field.f_grades.f_score',
      'field.f_grades.f_rating.f_value',
    ]);

    const deeper = store.dispatch({
      kind: 'addRecordMember',
      parentFieldId: 'f_rating',
      member: {
        kind: 'field',
        field: {
          fieldId: 'f_weight',
          label: 'Weight',
          primitive: 'integer',
          control: 'integer',
        },
      },
    });
    expect(deeper).toMatchObject({ ok: true });
    expect(store.getState().document.fields[0]?.fields?.[2]?.fields?.map((f) => f.fieldId)).toEqual(
      ['f_value', 'f_weight'],
    );
  });

  it('compiles, previews and publishes the authored list', () => {
    const store = listStore();
    authorGradeList(store);
    store.dispatch({
      kind: 'addRowMember',
      arrayFieldId: 'f_grades',
      member: {
        kind: 'field',
        field: {
          fieldId: 'f_score',
          label: 'Score',
          primitive: 'decimal',
          control: 'decimal',
        },
      },
    });
    commitTranslations(store);

    expect(store.getState().diagnostics).toEqual([]);
    const compiled = compile(JSON.stringify(store.getState().document));
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    expect(compiled.schema.fields[0]?.rowKey).toEqual({ mode: 'natural', fieldId: 'f_code' });
    // A document with no rules declares no evidence to be missing, and a compile states the gaps
    // its vectors leave rather than a readiness verdict nothing executed.
    expect(compiled.declaredEvidence.gaps).toEqual([]);

    const preview = compilePreview(store.getState().document);
    if (!preview.ok) throw new Error(JSON.stringify(preview.diagnostics));
    const array = preview.state.fields.find((field) => field.fieldId === 'f_grades');
    expect(array?.primitive).toBe('array');
    expect(array?.members).toEqual(['f_code', 'f_score']);
    // The array's row members are derived states of their own, addressed inside the container.
    expect(preview.state.fields.map((field) => field.fieldId)).toEqual([
      'f_grades',
      'f_code',
      'f_score',
    ]);
    // A row member's value lives once per row, so its declaration path stops at the container
    // that addresses it; the member is named by the container's `members`, not by a path of its
    // own.
    expect(preview.state.fields.find((field) => field.fieldId === 'f_score')?.path).toEqual([
      'f_grades',
    ]);
  });

  it('round-trips through JSON byte for byte', () => {
    const store = listStore();
    authorGradeList(store);
    commitTranslations(store);

    const text = JSON.stringify(store.getState().document);
    expect(JSON.stringify(JSON.parse(text) as unknown)).toBe(text);
    expect(JSON.parse(text) as unknown).toEqual(store.getState().document);
  });

  it('gives two documents reached differently one behaviour hash', () => {
    const together = listStore();
    authorGradeList(together);
    together.dispatch({
      kind: 'addRowMember',
      arrayFieldId: 'f_grades',
      member: {
        kind: 'field',
        field: {
          fieldId: 'f_score',
          label: 'Score',
          primitive: 'decimal',
          control: 'decimal',
        },
      },
    });
    commitTranslations(together);

    const stepwise = listStore();
    stepwise.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_grades',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_code', label: 'Code', primitive: 'string', control: 'text' },
          },
          {
            kind: 'field',
            field: {
              fieldId: 'f_score',
              label: 'Score',
              primitive: 'decimal',
              control: 'decimal',
            },
          },
        ],
      },
    });
    commitTranslations(stepwise);

    const first = compile(JSON.stringify(together.getState().document));
    const second = compile(JSON.stringify(stepwise.getState().document));

    if (!first.ok || !second.ok) throw new Error('a document did not compile');
    // The behaviour commitment a report states is one hash for both: the same declarations,
    // reached by a one-shot array command and by an array plus a member command.
    expect(describeFormState(first.schema, { values: {} }).report.behaviorHash).toBe(
      describeFormState(second.schema, { values: {} }).report.behaviorHash,
    );
    expect(JSON.stringify(together.getState().document)).toBe(
      JSON.stringify(stepwise.getState().document),
    );
  });

  it('authors a scalar array with a closed option domain, and no row key', () => {
    const store = listStore();

    const outcome = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_areas',
        label: 'Areas',
        primitive: 'array',
        items: 'string',
        control: 'multiselect',
        options: [
          { code: 'a', label: 'Alpha' },
          { code: 'b', label: 'Beta' },
        ],
      },
    });
    expect(outcome).toMatchObject({ ok: true });
    commitTranslations(store);

    const array = store.getState().document.fields[0];
    expect(array?.rowKey).toBeUndefined();
    expect(array?.options).toEqual([
      { code: 'a', labelKey: 'option.f_areas.a' },
      { code: 'b', labelKey: 'option.f_areas.b' },
    ]);
    expect(Object.keys(store.getState().document.messages).sort()).toEqual([
      'field.f_areas',
      'option.f_areas.a',
      'option.f_areas.b',
    ]);
    expect(compile(JSON.stringify(store.getState().document)).ok).toBe(true);
  });

  it('authors a freeform attachment array identified by an assigned row key', () => {
    const store = listStore();

    const outcome = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_photos',
        label: 'Photos',
        primitive: 'array',
        items: 'media_ref',
        control: 'multiselect',
        rowKey: { mode: 'assigned' },
      },
    });
    expect(outcome).toMatchObject({ ok: true });
    commitTranslations(store);

    const array = store.getState().document.fields[0];
    expect(array?.rowKey).toEqual({ mode: 'assigned' });
    expect(compile(JSON.stringify(store.getState().document)).ok).toBe(true);
  });

  it('authors a rating with its point scale as one declaration', () => {
    const store = listStore();

    const outcome = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_stars',
        label: 'Stars',
        primitive: 'integer',
        control: 'rating',
        options: [1, 2, 3, 4, 5].map((point) => ({ code: point, label: String(point) })),
      },
    });
    expect(outcome).toMatchObject({ ok: true });
    commitTranslations(store);

    expect(store.getState().document.fields[0]?.options?.map((option) => option.code)).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(store.getState().diagnostics).toEqual([]);
    expect(compile(JSON.stringify(store.getState().document)).ok).toBe(true);
  });

  it('refuses an option domain on a primitive that cannot hold one', () => {
    const store = listStore();

    const outcome = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_measure',
        label: 'Measure',
        primitive: 'decimal',
        control: 'decimal',
        options: [{ code: 'a', label: 'Alpha' }],
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('MALFORMED_COMMAND');
  });

  it('authors a money-item array with the domain on its item declaration', () => {
    const store = listStore();

    const outcome = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_costs',
        label: 'Costs',
        primitive: 'array',
        items: 'money',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        currency: 'USD',
        scale: 2,
      },
    });
    expect(outcome).toMatchObject({ ok: true });
    commitTranslations(store);

    const item = store.getState().document.fields[0]?.items;
    expect(item).toEqual({ primitive: 'money', currency: 'USD', scale: 2 });
    expect(store.getState().document.fields[0]?.currency).toBeUndefined();
    expect(compile(JSON.stringify(store.getState().document)).ok).toBe(true);
  });

  it('refuses an array that states both a row key and an option domain, or neither', () => {
    const store = listStore();

    expect(
      store.dispatch({
        kind: 'addField',
        field: {
          fieldId: 'f_both',
          label: 'Both',
          primitive: 'array',
          items: 'string',
          control: 'multiselect',
          rowKey: { mode: 'assigned' },
          options: [{ code: 'a', label: 'Alpha' }],
        },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });
    expect(
      store.dispatch({
        kind: 'addField',
        field: {
          fieldId: 'f_neither',
          label: 'Neither',
          primitive: 'array',
          items: 'string',
          control: 'multiselect',
        },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });
  });

  it('refuses a row key that names a decimal member, at the store and not only at build', () => {
    const store = listStore();

    const outcome = store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_grades',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        members: [
          {
            kind: 'field',
            field: {
              fieldId: 'f_code',
              label: 'Code',
              primitive: 'decimal',
              control: 'decimal',
            },
          },
        ],
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal).toMatchObject({
      code: 'INVALID_STRUCTURE',
      path: '$.fields[0].rowKey.fieldId',
      detail: expect.stringContaining('natural rowKey'),
    });
  });
});

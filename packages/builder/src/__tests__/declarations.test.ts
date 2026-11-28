import { describe, expect, it } from 'vitest';
import {
  createAuthoringStore,
  createEmptySchema,
  parseCommand,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringStore } from '@azx-pbc/axiom-builder';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * The declaration members a field may state that compile into a rule.
 *
 * They are authored through `setFieldDeclaration`, because a declaration is a policy an author
 * writes after the field exists and can change without touching the field's value domain. The
 * cases read the document back, compile it, and prove the artifact carries the rule and not the
 * declaration that named it.
 */

function withFields(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'declarations_form', defaultLocale: 'en' }),
  );
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
  });
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_count', label: 'Count', primitive: 'integer', control: 'integer' },
  });
  store.dispatch({
    kind: 'addField',
    field: {
      fieldId: 'f_seats',
      label: 'Seats',
      primitive: 'array',
      control: 'multiselect',
      items: 'integer',
      rowKey: { mode: 'assigned' },
    },
  });
  return store;
}

/** Writes the sentence each declaration message key names, so a compile can resolve it. */
function writeDeclarationMessages(
  store: AuthoringStore,
  entries: readonly (readonly [string, string])[],
): void {
  for (const [messageKey, text] of entries) {
    expect(
      store.dispatch({ kind: 'setMessageText', messageKey, locale: 'en', text }),
    ).toMatchObject({ ok: true });
  }
}

function fieldOf(document: AuthoringDocument, fieldId: string) {
  return document.fields.find((field) => field.fieldId === fieldId);
}

describe('authored declaration members', () => {
  it('states every member the metaschema declares and compiles each into its rule', () => {
    const store = withFields();

    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_note',
        declaration: {
          required: true,
          requiredMessageKey: 'field.f_note.required',
          visibleWhen: 'true',
          minLength: 1,
          minLengthMessageKey: 'field.f_note.min_length',
          maxLength: 10,
          maxLengthMessageKey: 'field.f_note.max_length',
        },
      }),
    ).toMatchObject({ ok: true });
    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_count',
        declaration: {
          minimum: 0,
          minimumMessageKey: 'field.f_count.minimum',
          maximum: 100,
          maximumMessageKey: 'field.f_count.maximum',
        },
      }),
    ).toMatchObject({ ok: true });
    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_seats',
        declaration: { minItems: 1, maxItems: 5 },
      }),
    ).toMatchObject({ ok: true });
    writeDeclarationMessages(store, [
      ['field.f_note.required', 'A note is required'],
      ['field.f_note.min_length', 'The note is too short'],
      ['field.f_note.max_length', 'The note is too long'],
      ['field.f_count.minimum', 'The count is too small'],
      ['field.f_count.maximum', 'The count is too large'],
    ]);

    const document = store.getState().document;
    expect(fieldOf(document, 'f_note')).toMatchObject({
      required: true,
      requiredMessageKey: 'field.f_note.required',
      visibleWhen: 'true',
      minLength: 1,
      maxLength: 10,
    });
    expect(fieldOf(document, 'f_count')).toMatchObject({ minimum: 0, maximum: 100 });
    expect(fieldOf(document, 'f_seats')).toMatchObject({ minItems: 1, maxItems: 5 });

    const compiled = compile(serializeDocument(document));
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const note = compiled.schema.fields.find((field) => field.fieldId === 'f_note');
    expect(note).not.toHaveProperty('required');
    expect(note).not.toHaveProperty('visibleWhen');
    expect(note).not.toHaveProperty('minLength');
    expect(compiled.schema.rules?.map((rule) => rule.ruleId)).toEqual(
      expect.arrayContaining([
        'r_f_note_required',
        'r_f_note_visible',
        'r_f_note_min_length',
        'r_f_note_max_length',
        'r_f_count_minimum',
        'r_f_count_maximum',
      ]),
    );
  });

  it('reads a declared field back with every declaration member intact', () => {
    const store = withFields();
    store.dispatch({
      kind: 'setFieldDeclaration',
      fieldId: 'f_note',
      declaration: {
        requiredWhen: 'present(f_note)',
        minLength: 1,
        minLengthMessageKey: 'field.f_note.min_length',
      },
    });
    const serialized: unknown = JSON.parse(serializeDocument(store.getState().document));
    const read = readDocument(serialized);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(fieldOf(read.document, 'f_note')).toMatchObject({
      requiredWhen: 'present(f_note)',
      minLength: 1,
      minLengthMessageKey: 'field.f_note.min_length',
    });
  });

  it('clears a member and its message key together with `null`', () => {
    const store = withFields();
    store.dispatch({
      kind: 'setFieldDeclaration',
      fieldId: 'f_note',
      declaration: { minLength: 1, minLengthMessageKey: 'field.f_note.min_length' },
    });
    expect(fieldOf(store.getState().document, 'f_note')).toMatchObject({ minLength: 1 });

    const cleared = store.dispatch({
      kind: 'setFieldDeclaration',
      fieldId: 'f_note',
      declaration: { minLength: null, minLengthMessageKey: null },
    });
    expect(cleared).toMatchObject({ ok: true });
    expect(fieldOf(store.getState().document, 'f_note')).not.toHaveProperty('minLength');
    expect(fieldOf(store.getState().document, 'f_note')).not.toHaveProperty('minLengthMessageKey');
  });

  it('refuses a declaration change to a published field', () => {
    const document = withFields().getState().document;
    const store = createAuthoringStore(document, {
      published: { schemaVersion: 1, fields: ['f_note'] },
    });
    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_note',
        declaration: { required: true },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'PUBLISHED_FIELD' } });
  });

  it('narrows an untrusted declaration edit at the command boundary', () => {
    expect(
      parseCommand({
        kind: 'setFieldDeclaration',
        fieldId: 'f_note',
        declaration: { minLength: -1, minLengthMessageKey: 'field.f_note.min_length' },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });
    expect(
      parseCommand({ kind: 'setFieldDeclaration', fieldId: 'f_note', declaration: {} }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });
  });
});

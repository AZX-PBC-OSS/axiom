import { describe, expect, it } from 'vitest';
import {
  buildDocument,
  createAuthoringStore,
  createEmptySchema,
  layoutIndex,
  optionAvailabilityMessageKey,
} from '@azx-pbc/axiom-builder';
import type {
  AddFieldSpec,
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoringOption,
  AuthoringStore,
} from '@azx-pbc/axiom-builder';
import { documentNames } from '../copy.js';
import { canDuplicate, duplicateField } from '../editor/duplicate.js';

/**
 * A duplicated question carries the facts that make it the same question, lands beside its
 * source, and reports the id the canvas must select.
 *
 * The copy used to drop `required`, the bounds and the help text, which silently weakened a form
 * that looked complete. This is the contract the duplicate menu entry reads.
 */

/** An empty single-language document, as every fixture here starts. */
function blank(): AuthoringStore {
  return createAuthoringStore(
    createEmptySchema({ schemaId: 'duplicate', defaultLocale: 'en', locales: ['en'] }),
  );
}

/** Every command of one fixture step, applied or the failure thrown. */
function dispatchAll(authoring: AuthoringStore, commands: readonly AuthoringCommand[]): void {
  for (const command of commands) {
    const outcome = authoring.dispatch(command);
    if (!outcome.ok) throw new Error(`fixture step refused: ${outcome.refusal.detail}`);
  }
}

/** Duplicates one question into the store and returns the copy's id. */
function dispatchDuplicate(authoring: AuthoringStore, fieldId: string): string {
  const duplicate = duplicateField(authoring.getState().document, fieldId);
  if (duplicate === undefined) throw new Error(`\`${fieldId}\` cannot be duplicated`);
  dispatchAll(authoring, duplicate.commands);
  return duplicate.fieldId;
}

/** One choice by field and code, or `undefined` when the field declares no such code. */
function optionOf(
  fields: readonly AuthoringField[],
  fieldId: string,
  code: string,
): AuthoringOption | undefined {
  return fields
    .find((field) => field.fieldId === fieldId)
    ?.options?.find((option) => String(option.code) === code);
}

/** The text one message key holds, in the document's default language. */
function textOf(document: AuthoringDocument, key: string | undefined): string | undefined {
  return key === undefined ? undefined : document.messages[key]?.['en'];
}

/**
 * A chooser whose second choice is available only while the first is held, with a reason that
 * names an argument and an alternative that writes the first choice back.
 */
function choice(): AuthoringStore {
  const authoring = blank();
  dispatchAll(authoring, [
    {
      kind: 'addField',
      field: {
        fieldId: 'f_choice',
        label: 'Choice',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'alpha', label: 'Alpha' },
          { code: 'beta', label: 'Beta' },
        ],
      },
    },
    {
      kind: 'setOptionAvailability',
      fieldId: 'f_choice',
      code: 'beta',
      availability: {
        availableWhen: 'f_choice == "alpha"',
        reason: { text: 'Beta opens with Alpha.' },
        params: { answer: 'f_choice' },
        withheldMessageKey: 'option.f_choice.beta.withheld',
        suggests: [
          {
            label: { text: 'Choose Alpha instead' },
            operations: [{ kind: 'value', ref: { fieldId: 'f_choice' }, value: '"alpha"' }],
          },
        ],
      },
    },
    {
      kind: 'setMessageText',
      messageKey: 'option.f_choice.beta.withheld',
      locale: 'en',
      text: 'Your answer is withheld.',
    },
  ]);
  return authoring;
}

function fixture(): AuthoringStore {
  const authoring = blank();
  const steps = [
    {
      kind: 'addField' as const,
      field: {
        fieldId: 'f_q',
        label: 'Question',
        primitive: 'string' as const,
        control: 'text' as const,
      },
    },
    {
      kind: 'setFieldDeclaration' as const,
      fieldId: 'f_q',
      declaration: {
        required: true,
        requiredMessageKey: 'q.required',
        minLength: 2,
        maxLength: 10,
        minLengthMessageKey: 'q.min',
        maxLengthMessageKey: 'q.max',
      },
    },
    { kind: 'setMessageText' as const, messageKey: 'q.required', locale: 'en', text: 'Required.' },
    { kind: 'setMessageText' as const, messageKey: 'q.min', locale: 'en', text: 'Too short.' },
    { kind: 'setMessageText' as const, messageKey: 'q.max', locale: 'en', text: 'Too long.' },
    { kind: 'editField' as const, fieldId: 'f_q', field: { descriptionKey: 'q.help' } },
    {
      kind: 'setMessageText' as const,
      messageKey: 'q.help',
      locale: 'en',
      text: 'Write carefully.',
    },
  ];
  dispatchAll(authoring, steps);
  return authoring;
}

describe('duplicating a question', () => {
  it('applies to a question but not to a record, whose members are its declaration', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Question', primitive: 'string', control: 'text' },
      },
      {
        kind: 'addField',
        field: {
          fieldId: 'f_r',
          label: 'Record',
          primitive: 'record',
          members: [
            {
              kind: 'field',
              field: { fieldId: 'f_a', label: 'A', primitive: 'string', control: 'text' },
            },
          ],
        },
      },
    ]);

    const document = authoring.getState().document;
    expect(canDuplicate(document, 'f_q')).toBe(true);
    expect(canDuplicate(document, 'f_r')).toBe(false);
    expect(canDuplicate(document, 'f_missing')).toBe(false);
  });

  it('keeps required, the bounds and the help text under the copy’s own keys', () => {
    const authoring = fixture();
    const duplicate = duplicateField(authoring.getState().document, 'f_q');
    expect(duplicate).toBeDefined();
    if (duplicate === undefined) return;
    for (const command of duplicate.commands) {
      const outcome = authoring.dispatch(command);
      if (!outcome.ok) {
        throw new Error(
          `${outcome.refusal.code} ${outcome.refusal.path}: ${outcome.refusal.detail}`,
        );
      }
    }
    const document = authoring.getState().document;
    const copy = document.fields.find((field) => field.fieldId === duplicate.fieldId);
    expect(copy).toMatchObject({
      primitive: 'string',
      required: true,
      minLength: 2,
      maxLength: 10,
    });
    expect(copy?.descriptionKey).toBe(`${duplicate.fieldId}.description`);
    expect(document.messages[`${duplicate.fieldId}.description`]?.['en']).toBe('Write carefully.');
    expect(document.messages[`${duplicate.fieldId}.required`]?.['en']).toBe('Required.');
    expect(document.messages[`${duplicate.fieldId}.minlength`]?.['en']).toBe('Too short.');

    // Immediately after its source, not at the end of the parent.
    const placed = document.layout
      .filter((node) => node['kind'] === 'field')
      .map((node) => node['fieldId']);
    expect(placed).toEqual(['f_q', duplicate.fieldId]);
  });

  it('rewrites a condition that names the source to name the copy', () => {
    const authoring = fixture();
    authoring.dispatch({
      kind: 'setFieldDeclaration',
      fieldId: 'f_q',
      declaration: { visibleWhen: 'f_q != "no"' },
    });
    const duplicate = duplicateField(authoring.getState().document, 'f_q');
    if (duplicate === undefined) return;
    for (const command of duplicate.commands) authoring.dispatch(command);
    const copy = authoring
      .getState()
      .document.fields.find((field) => field.fieldId === duplicate.fieldId);
    expect(copy?.visibleWhen).toBe(`${duplicate.fieldId} != "no"`);
  });

  it('rewrites a self-reference without changing a quoted field id', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Question', primitive: 'string', control: 'text' },
      },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_q',
        declaration: { visibleWhen: 'f_q == "f_q"' },
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const copy = authoring.getState().document.fields.find((field) => field.fieldId === copyId);
    expect(copy?.visibleWhen).toBe(`${copyId} == "f_q"`);
  });

  it('rewrites a reference inside a call and leaves the id spelled in a literal alone', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Question', primitive: 'string', control: 'text' },
      },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_q',
        declaration: { visibleWhen: 'lower(f_q) == "f_q"' },
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const copy = authoring.getState().document.fields.find((field) => field.fieldId === copyId);
    expect(copy?.visibleWhen).toBe(`lower(${copyId}) == "f_q"`);
  });

  it('keeps a binder that carries the copied id bound to its own elements', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Question', primitive: 'string', control: 'text' },
      },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_q',
        declaration: { visibleWhen: 'sum(f_q in f_rows: f_q.amount) > 0 and f_q == "f_q"' },
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const copy = authoring.getState().document.fields.find((field) => field.fieldId === copyId);
    // The comprehension's own `f_q` reads the element, so only the read after it is the question.
    expect(copy?.visibleWhen).toBe(`sum(f_q in f_rows: f_q.amount) > 0 and ${copyId} == "f_q"`);
  });

  it('does not let an existing binder capture the copy’s field reference', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Question', primitive: 'integer', control: 'integer' },
      },
      {
        kind: 'addField',
        field: {
          fieldId: 'f_rows',
          label: 'Rows',
          primitive: 'array',
          items: 'integer',
          control: 'tags',
          rowKey: { mode: 'assigned' },
        },
      },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_q',
        declaration: { visibleWhen: 'sum(f_question_copy in f_rows: f_q) > 0' },
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const copy = authoring.getState().document.fields.find((field) => field.fieldId === copyId);
    expect(copyId).not.toBe('f_question_copy');
    expect(copy?.visibleWhen).toBe(`sum(f_question_copy in f_rows: ${copyId}) > 0`);
    expect(buildDocument(authoring.getState().document).ok).toBe(true);
  });

  it('leaves a dataset named with the copied id out of the rewrite', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Question', primitive: 'string', control: 'text' },
      },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_q',
        // The first operand names a table, which lives in its own namespace and may share an id.
        declaration: { visibleWhen: 'in_set(f_q, f_q)' },
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const copy = authoring.getState().document.fields.find((field) => field.fieldId === copyId);
    expect(copy?.visibleWhen).toBe(`in_set(f_q, ${copyId})`);
  });

  it('keeps a choice’s availability, its reason and its alternatives on the copy alone', () => {
    const authoring = choice();
    const copyId = dispatchDuplicate(authoring, 'f_choice');
    const document = authoring.getState().document;
    const source = optionOf(document.fields, 'f_choice', 'beta');
    const copy = optionOf(document.fields, copyId, 'beta');

    // The source is what it was: a duplicate never writes to the question it copies.
    expect(source).toMatchObject({
      availableWhen: 'f_choice == "alpha"',
      unavailableParams: { answer: 'f_choice' },
    });
    expect(textOf(document, source?.unavailableMessageKey)).toBe('Beta opens with Alpha.');

    expect(copy?.availableWhen).toBe(`${copyId} == "alpha"`);
    expect(copy?.unavailableParams).toEqual({ answer: copyId });
    expect(textOf(document, copy?.unavailableMessageKey)).toBe('Beta opens with Alpha.');
    expect(textOf(document, source?.unavailableWithheldMessageKey)).toBe(
      'Your answer is withheld.',
    );
    expect(copy?.unavailableWithheldMessageKey).toBeDefined();
    expect(copy?.unavailableWithheldMessageKey).not.toBe(source?.unavailableWithheldMessageKey);
    expect(textOf(document, copy?.unavailableWithheldMessageKey)).toBe('Your answer is withheld.');
    const alternative = copy?.suggests?.[0];
    expect(textOf(document, alternative?.labelKey)).toBe('Choose Alpha instead');
    expect(alternative?.operations).toEqual([
      { kind: 'value', ref: { fieldId: copyId }, value: '"alpha"' },
    ]);
    expect(buildDocument(document).ok).toBe(true);
  });

  it('keeps an unavailable reason slot and its arguments when the source has no text yet', () => {
    const sourceStore = choice();
    const sourceDocument = sourceStore.getState().document;
    const source = optionOf(sourceDocument.fields, 'f_choice', 'beta');
    const reasonKey = source?.unavailableMessageKey;
    if (reasonKey === undefined) throw new Error('the source has no unavailable reason slot');
    const authoring = createAuthoringStore({
      ...sourceDocument,
      messages: Object.fromEntries(
        Object.entries(sourceDocument.messages).filter(([key]) => key !== reasonKey),
      ),
    });

    const copyId = dispatchDuplicate(authoring, 'f_choice');
    const document = authoring.getState().document;
    const copy = optionOf(document.fields, copyId, 'beta');
    const copyReasonKey = optionAvailabilityMessageKey([copyId], 'beta');
    expect(copy?.unavailableMessageKey).toBe(copyReasonKey);
    expect(copy?.unavailableParams).toEqual({ answer: copyId });
    expect(document.messages[copyReasonKey]).toBeUndefined();
  });

  it('does not turn an alternative’s unwritten label key into catalogue prose', () => {
    const sourceStore = choice();
    const sourceDocument = sourceStore.getState().document;
    const source = optionOf(sourceDocument.fields, 'f_choice', 'beta');
    const labelKey = source?.suggests?.[0]?.labelKey;
    if (labelKey === undefined) throw new Error('the source has no alternative label slot');
    const authoring = createAuthoringStore({
      ...sourceDocument,
      messages: Object.fromEntries(
        Object.entries(sourceDocument.messages).filter(([key]) => key !== labelKey),
      ),
    });

    const copyId = dispatchDuplicate(authoring, 'f_choice');
    const document = authoring.getState().document;
    const alternative = optionOf(document.fields, copyId, 'beta')?.suggests?.[0];
    expect(alternative).toBeDefined();
    expect(alternative?.labelKey).not.toBe(labelKey);
    expect(textOf(document, alternative?.labelKey)).toBeUndefined();
  });

  it('carries every language the source states onto the copy', () => {
    const authoring = choice();
    dispatchAll(authoring, [
      { kind: 'setLocales', locales: ['en', 'es'], defaultLocale: 'en' },
      {
        kind: 'setMessageText',
        messageKey: 'option.f_choice.beta.unavailable',
        locale: 'es',
        text: 'Beta se abre con Alfa.',
      },
      {
        kind: 'setMessageText',
        messageKey: 'option.f_choice.beta.withheld',
        locale: 'es',
        text: 'Tu respuesta está oculta.',
      },
      {
        kind: 'setMessageText',
        messageKey: 'option.f_choice.beta.suggestion.choose_alpha_instead',
        locale: 'es',
        text: 'Elige Alfa.',
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_choice');
    const document = authoring.getState().document;
    const copy = optionOf(document.fields, copyId, 'beta');
    // A translator's sentence belongs to the question's meaning, so the copy inherits every
    // language: only the label, a new sentence this host words, begins as a gap.
    expect(document.messages[String(copy?.unavailableMessageKey)]).toEqual({
      en: 'Beta opens with Alpha.',
      es: 'Beta se abre con Alfa.',
    });
    // The alternate inherits every language the source states too, so a translated replacement
    // sentence reaches the copy beside the reason it belongs with.
    expect(document.messages[String(copy?.unavailableWithheldMessageKey)]).toEqual({
      en: 'Your answer is withheld.',
      es: 'Tu respuesta está oculta.',
    });
    const alternativeKey = String(copy?.suggests?.[0]?.labelKey);
    expect(alternativeKey).toBe(`option.${copyId}.beta.suggestion.choose_alpha_instead`);
    expect(document.messages[alternativeKey]).toEqual({
      en: 'Choose Alpha instead',
      es: 'Elige Alfa.',
    });
    // The source keeps every sentence it stated.
    expect(document.messages['option.f_choice.beta.unavailable']).toEqual({
      en: 'Beta opens with Alpha.',
      es: 'Beta se abre con Alfa.',
    });
  });

  it('keeps a decimal scale limit and the field’s hiding policy on the copy', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_amount', label: 'Amount', primitive: 'decimal', control: 'decimal' },
      },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_amount',
        declaration: { maxScale: 2, maxScaleMessageKey: 'amount.scale' },
      },
      {
        kind: 'setMessageText',
        messageKey: 'amount.scale',
        locale: 'en',
        text: 'Use at most two decimal places.',
      },
      { kind: 'editField', fieldId: 'f_amount', field: { onHide: 'exclude' } },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_amount');
    const document = authoring.getState().document;
    const copy = document.fields.find((field) => field.fieldId === copyId);
    expect(copy).toMatchObject({ maxScale: 2, onHide: 'exclude' });
    expect(copy?.maxScaleMessageKey).toBe(`${copyId}.maxscale`);
    expect(document.messages[`${copyId}.maxscale`]?.['en']).toBe('Use at most two decimal places.');
  });

  it('does not offer to duplicate a record array as a field with no members', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addRecordArray',
        array: {
          fieldId: 'f_rows',
          label: 'Rows',
          rowKey: { mode: 'assigned' },
          members: [
            {
              kind: 'field',
              field: { fieldId: 'f_name', label: 'Name', primitive: 'string', control: 'text' },
            },
          ],
        },
      },
    ]);

    const document = authoring.getState().document;
    expect(canDuplicate(document, 'f_rows')).toBe(false);
    expect(duplicateField(document, 'f_rows')).toBeUndefined();
  });

  it('writes the duplicate suffix in the document’s own language', () => {
    const authoring = createAuthoringStore(
      createEmptySchema({ schemaId: 'duplicate_es', defaultLocale: 'es', locales: ['es'] }),
    );
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Pregunta', primitive: 'string', control: 'text' },
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const document = authoring.getState().document;
    const copy = document.fields.find((field) => field.fieldId === copyId);
    expect(document.messages[String(copy?.labelKey)]?.['es']).toBe(
      documentNames(document).copyOf('Pregunta'),
    );
  });

  it('uses the source id rather than filing an unresolved label key as prose', () => {
    const source = blank();
    dispatchAll(source, [
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Question', primitive: 'string', control: 'text' },
      },
    ]);
    const sourceDocument = source.getState().document;
    const authoring = createAuthoringStore({
      ...sourceDocument,
      messages: Object.fromEntries(
        Object.entries(sourceDocument.messages).filter(([key]) => key !== 'field.f_q'),
      ),
    });

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const document = authoring.getState().document;
    const copy = document.fields.find((field) => field.fieldId === copyId);
    expect(copyId).not.toBe('f_q');
    expect(document.messages[String(copy?.labelKey)]?.['en']).toBe('f_q copy');
  });

  it('keeps distinct custom alternative keys distinct when their slugs coincide', () => {
    const source = choice();
    const sourceDocument = source.getState().document;
    const authoring = createAuthoringStore({
      ...sourceDocument,
      fields: sourceDocument.fields.map((field) =>
        field.fieldId !== 'f_choice'
          ? field
          : {
              ...field,
              options: (field.options ?? []).map((option) =>
                option.code !== 'beta'
                  ? option
                  : {
                      ...option,
                      suggests: [
                        {
                          labelKey: 'shared.foo_bar',
                          operations: [
                            {
                              kind: 'value' as const,
                              ref: { fieldId: 'f_choice' },
                              value: '"alpha"',
                            },
                          ],
                        },
                        {
                          labelKey: 'shared.foo.bar',
                          operations: [
                            {
                              kind: 'value' as const,
                              ref: { fieldId: 'f_choice' },
                              value: '"beta"',
                            },
                          ],
                        },
                      ],
                    },
              ),
            },
      ),
      messages: {
        ...sourceDocument.messages,
        'shared.foo_bar': { en: 'Use Alpha' },
        'shared.foo.bar': { en: 'Use Beta' },
      },
    });

    const copyId = dispatchDuplicate(authoring, 'f_choice');
    const document = authoring.getState().document;
    const suggestions = optionOf(document.fields, copyId, 'beta')?.suggests;
    expect(suggestions).toHaveLength(2);
    expect(suggestions?.[0]?.labelKey).not.toBe(suggestions?.[1]?.labelKey);
    expect(textOf(document, suggestions?.[0]?.labelKey)).toBe('Use Alpha');
    expect(textOf(document, suggestions?.[1]?.labelKey)).toBe('Use Beta');
  });

  it('splits alternatives that shared one label slot on the source', () => {
    const source = choice();
    const sourceDocument = source.getState().document;
    const shared = sourceDocument.fields[0]?.options?.[1]?.suggests?.[0];
    if (shared === undefined) throw new Error('the source has no alternative');
    const authoring = createAuthoringStore({
      ...sourceDocument,
      fields: sourceDocument.fields.map((field) =>
        field.fieldId !== 'f_choice'
          ? field
          : {
              ...field,
              options: (field.options ?? []).map((option) =>
                option.code !== 'beta'
                  ? option
                  : {
                      ...option,
                      suggests: [
                        shared,
                        {
                          ...shared,
                          operations: [
                            {
                              kind: 'value' as const,
                              ref: { fieldId: 'f_choice' },
                              value: '"beta"',
                            },
                          ],
                        },
                      ],
                    },
              ),
            },
      ),
    });

    const copyId = dispatchDuplicate(authoring, 'f_choice');
    const document = authoring.getState().document;
    const suggestions = optionOf(document.fields, copyId, 'beta')?.suggests;
    expect(suggestions).toHaveLength(2);
    expect(suggestions?.[0]?.labelKey).not.toBe(suggestions?.[1]?.labelKey);
    expect(textOf(document, suggestions?.[0]?.labelKey)).toBe('Choose Alpha instead');
    expect(textOf(document, suggestions?.[1]?.labelKey)).toBe('Choose Alpha instead');
    expect(buildDocument(document).ok).toBe(true);
  });

  it('keeps the source row’s column span on the adjacent copy', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Question', primitive: 'string', control: 'text' },
      },
      {
        kind: 'addLayoutNode',
        node: { kind: 'group', columns: 2, children: [] },
      },
      { kind: 'moveLayoutNode', target: [0], parent: [1] },
      { kind: 'editLayoutNode', target: [0, 0], node: { colSpan: 2 } },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const document = authoring.getState().document;
    expect(layoutIndex(document).placementOf('f_q')?.colSpan).toBe(2);
    expect(layoutIndex(document).placementOf(copyId)?.colSpan).toBe(2);
    expect(layoutIndex(document).placementOf(copyId)?.node.index).toBe(1);
  });

  it('keeps retired choices retired on the copy', () => {
    const authoring = choice();
    dispatchAll(authoring, [{ kind: 'deprecateOption', fieldId: 'f_choice', code: 'alpha' }]);

    const copyId = dispatchDuplicate(authoring, 'f_choice');
    const document = authoring.getState().document;
    expect(optionOf(document.fields, 'f_choice', 'alpha')?.deprecated).toBe(true);
    expect(optionOf(document.fields, copyId, 'alpha')?.deprecated).toBe(true);
  });

  it('carries declaration evidence with its answers rebound to the copy', () => {
    const authoring = fixture();
    dispatchAll(authoring, [
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_q',
        declaration: {
          requiredTestCases: [
            {
              caseId: 'c_missing',
              values: { f_q: null },
              expected: 'PASS',
              redacted: [{ fieldId: 'f_q' }],
              accessOverlay: {
                accessVersion: 1,
                allowMaskedRead: ['f_q'],
                rules: [{ kind: 'exact', match: 'f_q', access: 'read_write' }],
              },
            },
          ],
        },
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const copy = authoring.getState().document.fields.find((field) => field.fieldId === copyId);
    expect(copy?.requiredTestCases).toEqual([
      {
        caseId: 'c_missing',
        values: { [copyId]: null },
        expected: 'PASS',
        redacted: [{ fieldId: copyId }],
        accessOverlay: {
          accessVersion: 1,
          allowMaskedRead: [copyId],
          rules: [{ kind: 'exact', match: copyId, access: 'read_write' }],
        },
      },
    ]);
  });

  it.each([
    {
      label: 'money',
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
      items: { primitive: 'money', currency: 'USD', scale: 2 },
    },
    {
      label: 'quantity',
      field: {
        fieldId: 'f_weights',
        label: 'Weights',
        primitive: 'array',
        items: 'quantity',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        units: ['kg'],
      },
      items: { primitive: 'quantity', units: ['kg'] },
    },
    {
      label: 'duration',
      field: {
        fieldId: 'f_delays',
        label: 'Delays',
        primitive: 'array',
        items: 'duration',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        unit: 'hours',
      },
      items: { primitive: 'duration', unit: 'hours' },
    },
  ] satisfies readonly {
    readonly label: string;
    readonly field: AddFieldSpec;
    readonly items: unknown;
  }[])('keeps a $label array’s item domain on the copy', ({ field, items }) => {
    const authoring = blank();
    dispatchAll(authoring, [{ kind: 'addField', field }]);

    const copyId = dispatchDuplicate(authoring, field.fieldId);
    const copy = authoring.getState().document.fields.find((entry) => entry.fieldId === copyId);
    expect(copy?.items).toEqual(items);
    expect(buildDocument(authoring.getState().document).ok).toBe(true);
  });

  it('keeps a capture’s accepted media and byte limits on the copy', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: {
          fieldId: 'f_photo',
          label: 'Photo',
          primitive: 'media_ref',
          control: 'media_capture',
        },
      },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_photo',
        declaration: { accept: ['image/png'], minBytes: 128, maxBytes: 4096 },
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_photo');
    const copy = authoring.getState().document.fields.find((field) => field.fieldId === copyId);
    expect(copy).toMatchObject({ accept: ['image/png'], minBytes: 128, maxBytes: 4096 });
    expect(buildDocument(authoring.getState().document).ok).toBe(true);
  });

  it('keeps the expression that determines an array’s row count on the copy', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: {
          fieldId: 'f_count',
          label: 'Count',
          primitive: 'integer',
          control: 'integer',
        },
      },
      {
        kind: 'addField',
        field: {
          fieldId: 'f_rows',
          label: 'Rows',
          primitive: 'array',
          items: 'string',
          control: 'tags',
          rowKey: { mode: 'assigned' },
        },
      },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_rows',
        declaration: { rowsFrom: 'f_count' },
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_rows');
    const copy = authoring.getState().document.fields.find((field) => field.fieldId === copyId);
    expect(copy?.rowsFrom).toBe('f_count');
    expect(buildDocument(authoring.getState().document).ok).toBe(true);
  });

  it('keeps a required question required when the source states no message key', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Question', primitive: 'string', control: 'text' },
      },
      { kind: 'setFieldDeclaration', fieldId: 'f_q', declaration: { required: true } },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const copy = authoring.getState().document.fields.find((field) => field.fieldId === copyId);
    expect(copy?.required).toBe(true);
    expect(copy?.requiredMessageKey).toBeUndefined();
  });

  it('keeps a required question’s key without filing the key itself as its sentence', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Question', primitive: 'string', control: 'text' },
      },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_q',
        declaration: { required: true, requiredMessageKey: 'q.required' },
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const document = authoring.getState().document;
    const copy = document.fields.find((field) => field.fieldId === copyId);
    expect(copy?.required).toBe(true);
    expect(copy?.requiredMessageKey).toBe(`${copyId}.required`);
    // A source with no text states no text; its key is not a sentence the copy may inherit.
    expect(document.messages[`${copyId}.required`]).toBeUndefined();
  });

  it('keeps a conditional requirement’s sentence on the copy without disturbing unrelated keys', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_gate', label: 'Gate', primitive: 'boolean', control: 'checkbox' },
      },
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Licence', primitive: 'string', control: 'text' },
      },
      { kind: 'setLocales', locales: ['en', 'es'], defaultLocale: 'en' },
      { kind: 'setMessageText', messageKey: 'field.f_gate', locale: 'es', text: 'Puerta' },
      { kind: 'setMessageText', messageKey: 'field.f_q', locale: 'es', text: 'Licencia' },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_q',
        declaration: { requiredWhen: 'f_gate == true', requiredMessageKey: 'q.conditional' },
      },
      {
        kind: 'setMessageText',
        messageKey: 'q.conditional',
        locale: 'en',
        text: 'Licence needed.',
      },
      {
        kind: 'setMessageText',
        messageKey: 'q.conditional',
        locale: 'es',
        text: 'Se necesita licencia.',
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const document = authoring.getState().document;
    const copy = document.fields.find((field) => field.fieldId === copyId);

    expect(copy?.required).toBeUndefined();
    expect(copy?.requiredWhen).toBe('f_gate == true');
    expect(copy?.requiredMessageKey).toBe(`${copyId}.required`);
    expect(document.messages[`${copyId}.required`]).toEqual({
      en: 'Licence needed.',
      es: 'Se necesita licencia.',
    });
    // Source and unrelated message keys stay intact and are not duplicated.
    expect(document.messages['q.conditional']).toEqual({
      en: 'Licence needed.',
      es: 'Se necesita licencia.',
    });
    expect(document.messages['field.f_gate']).toEqual({ en: 'Gate', es: 'Puerta' });
    expect(Object.keys(document.messages).sort()).toEqual(
      [
        'field.f_gate',
        'field.f_q',
        `field.${copyId}`,
        'q.conditional',
        `${copyId}.required`,
      ].sort(),
    );
    // Only the newly minted copy label begins as a translation gap in `es`; the inherited
    // conditional-required message already carries both locales.
    expect(authoring.getState().diagnostics).toEqual([
      expect.objectContaining({ code: 'MESSAGE_LOCALE', messageKey: `field.${copyId}` }),
    ]);
    dispatchAll(authoring, [
      { kind: 'setMessageText', messageKey: `field.${copyId}`, locale: 'es', text: 'Licencia 2' },
    ]);
    expect(authoring.getState().diagnostics).toEqual([]);
    expect(buildDocument(authoring.getState().document).ok).toBe(true);
  });

  it('keeps a conditional requirement without a message key free of an invented key', () => {
    const authoring = blank();
    dispatchAll(authoring, [
      {
        kind: 'addField',
        field: { fieldId: 'f_gate', label: 'Gate', primitive: 'boolean', control: 'checkbox' },
      },
      {
        kind: 'addField',
        field: { fieldId: 'f_q', label: 'Licence', primitive: 'string', control: 'text' },
      },
      {
        kind: 'setFieldDeclaration',
        fieldId: 'f_q',
        declaration: { requiredWhen: 'f_gate == true' },
      },
    ]);

    const copyId = dispatchDuplicate(authoring, 'f_q');
    const copy = authoring.getState().document.fields.find((field) => field.fieldId === copyId);
    expect(copy?.required).toBeUndefined();
    expect(copy?.requiredWhen).toBe('f_gate == true');
    expect(copy?.requiredMessageKey).toBeUndefined();
    expect(buildDocument(authoring.getState().document).ok).toBe(true);
  });
});

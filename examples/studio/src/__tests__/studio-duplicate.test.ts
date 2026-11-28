import { describe, expect, it } from 'vitest';
import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';
import type { AuthoringStore } from '@azx-pbc/axiom-builder';
import { duplicateField } from '../editor/commands.js';

/**
 * A duplicated question carries the facts that make it the same question, lands beside its
 * source, and reports the id the canvas must select.
 *
 * The copy used to drop `required`, the bounds and the help text, which silently weakened a form
 * that looked complete. This is the contract the duplicate menu entry reads.
 */
function fixture(): AuthoringStore {
  const authoring = createAuthoringStore(
    createEmptySchema({ schemaId: 'duplicate', defaultLocale: 'en', locales: ['en'] }),
  );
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
  for (const command of steps) {
    const outcome = authoring.dispatch(command);
    if (!outcome.ok) throw new Error(`fixture step refused: ${outcome.refusal.detail}`);
  }
  return authoring;
}

describe('duplicating a question', () => {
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
});

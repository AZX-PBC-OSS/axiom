import { describe, expect, it } from 'vitest';
import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringStore } from '@azx-pbc/axiom-builder';
import { commandsForInspectorChange } from '../studio/inspector-commands.js';

/**
 * A choice is renamed in the language the author is reading.
 *
 * A label is a catalogue entry, and a code belongs to the option rather than to one language. The
 * choices row therefore compares the line against the page locale's text and writes the new text
 * under that locale; reading the document's default language instead would overwrite English while
 * the Spanish list the author edited reverted before their eyes.
 */

const EN = { repair: 'Repair', install: 'Installation' };
const ES = { repair: 'Reparación', install: 'Instalación' };

/** A two-language chooser whose option labels are written in both languages. */
function bilingualChooser(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({
      schemaId: 'bilingual_choices',
      defaultLocale: 'en',
      locales: ['en', 'es'],
    }),
  );
  const added = store.dispatch({
    kind: 'addField',
    field: {
      fieldId: 'f_choice',
      label: 'Choice',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'repair', label: EN.repair },
        { code: 'install', label: EN.install },
      ],
    },
  });
  if (!added.ok) throw new Error(added.refusal.detail);
  const document = store.getState().document;
  for (const [code, text] of Object.entries(ES)) {
    const key = optionKey(document, code);
    const outcome = store.dispatch({ kind: 'setMessageText', messageKey: key, locale: 'es', text });
    if (!outcome.ok) throw new Error(outcome.refusal.detail);
  }
  return store;
}

/** The label key a declared option files its text under. */
function optionKey(document: AuthoringDocument, code: string): string {
  const option = document.fields
    .flatMap((field) => field.options ?? [])
    .find((entry) => String(entry.code) === code);
  if (option === undefined) throw new Error(`the chooser declares no option \`${code}\``);
  return option.labelKey;
}

/** The text one option holds in one language. */
function labelIn(document: AuthoringDocument, code: string, locale: string): string | undefined {
  return document.messages[optionKey(document, code)]?.[locale];
}

describe('editing a choice while the page reads another language', () => {
  it('writes the Spanish label and leaves the English one untouched', () => {
    const store = bilingualChooser();
    const before = store.getState().document;

    const outcome = commandsForInspectorChange(
      before,
      {
        kind: 'options',
        fieldId: 'f_choice',
        options: [
          { code: 'repair', label: 'Reparación urgente' },
          { code: 'install', label: ES.install },
        ],
      },
      'es',
    );

    expect(outcome.note).toBeUndefined();
    expect(outcome.commands).toHaveLength(1);
    expect(outcome.commands[0]).toMatchObject({
      kind: 'setMessageText',
      messageKey: optionKey(before, 'repair'),
      locale: 'es',
      text: 'Reparación urgente',
    });
    for (const command of outcome.commands) {
      expect(store.dispatch(command)).toMatchObject({ ok: true });
    }

    const after = store.getState().document;
    expect(labelIn(after, 'repair', 'es')).toBe('Reparación urgente');
    expect(labelIn(after, 'repair', 'en')).toBe(EN.repair);
    expect(labelIn(after, 'install', 'es')).toBe(ES.install);
    expect(labelIn(after, 'install', 'en')).toBe(EN.install);
  });

  it('writes nothing when a language with no text keeps the label it was shown', () => {
    const store = createAuthoringStore(
      createEmptySchema({
        schemaId: 'english_only_choices',
        defaultLocale: 'en',
        locales: ['en', 'es'],
      }),
    );
    const added = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_choice',
        label: 'Choice',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'repair', label: EN.repair },
          { code: 'install', label: EN.install },
        ],
      },
    });
    if (!added.ok) throw new Error(added.refusal.detail);
    const before = store.getState().document;

    // The row shows the English fallback while the page reads Spanish. Blurring it unchanged is
    // not an edit, so the fallback must not be copied into the Spanish catalogue.
    const outcome = commandsForInspectorChange(
      before,
      {
        kind: 'options',
        fieldId: 'f_choice',
        options: [
          { code: 'repair', label: EN.repair },
          { code: 'install', label: EN.install },
        ],
      },
      'es',
    );

    expect(outcome.commands).toEqual([]);
    expect(outcome.note).toBe('Nothing in this list changed.');
    expect(labelIn(store.getState().document, 'repair', 'es')).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';
import type { AuthoringStore } from '@azx-pbc/axiom-builder';
import { commandsForInspectorChange } from '../studio/inspector-commands.js';

/**
 * A choice's code is its identity and its label is a catalogue entry. Renaming a line in the
 * Choices list writes the message under the same code; moving a choice reorders the domain without
 * touching any code a record or a rule names. The old note ("to change a choice, add a new one")
 * left the typed text on screen while the document kept the old label.
 */
function choiceStore(): AuthoringStore {
  const authoring = createAuthoringStore(
    createEmptySchema({ schemaId: 'choices', defaultLocale: 'en', locales: ['en'] }),
  );
  const outcome = authoring.dispatch({
    kind: 'addField',
    field: {
      fieldId: 'f_choice',
      label: 'Choice',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'repair', label: 'Repair' },
        { code: 'install', label: 'Installation' },
      ],
    },
  });
  if (!outcome.ok) throw new Error(outcome.refusal.detail);
  return authoring;
}

describe('editing a choice', () => {
  it('renames the label under the same code', () => {
    const authoring = choiceStore();
    const before = authoring.getState().document;
    const outcome = commandsForInspectorChange(
      before,
      {
        kind: 'options',
        fieldId: 'f_choice',
        options: [
          { code: 'repair', label: 'Fix' },
          { code: 'install', label: 'Installation' },
        ],
      },
      'en',
    );
    expect(outcome.commands).toHaveLength(1);
    expect(outcome.commands[0]).toMatchObject({
      kind: 'setMessageText',
      locale: 'en',
      text: 'Fix',
    });
    expect(authoring.dispatch(outcome.commands[0]!)).toMatchObject({ ok: true });
    const after = authoring.getState().document;
    const option = after.fields[0]?.options?.find((entry) => entry.code === 'repair');
    expect(
      option?.labelKey === undefined ? undefined : after.messages[option.labelKey]?.['en'],
    ).toBe('Fix');
  });

  it('reorders the domain, keeping every code', () => {
    const authoring = choiceStore();
    const before = authoring.getState().document;
    const outcome = commandsForInspectorChange(
      before,
      { kind: 'optionMove', fieldId: 'f_choice', code: 'install', direction: 'up' },
      'en',
    );
    const command = outcome.commands[0];
    expect(command).toMatchObject({ kind: 'moveOption', index: 0 });
    if (command !== undefined) expect(authoring.dispatch(command)).toMatchObject({ ok: true });
    expect(authoring.getState().document.fields[0]?.options?.map((option) => option.code)).toEqual([
      'install',
      'repair',
    ]);
  });
});

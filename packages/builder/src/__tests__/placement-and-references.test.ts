import { describe, expect, it } from 'vitest';
import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringStore } from '@azx-pbc/axiom-builder';

/**
 * The three authoring facts the Studio's five portfolio defects rest on:
 *
 *  - a declaration can be added at a position, because "duplicate" and "insert after the selected
 *    row" are the same placement contract;
 *  - removing a field that a declaration condition reads is refused, exactly as a rule read is,
 *    so a remove cannot leave `UNKNOWN_IDENTIFIER` behind;
 *  - an option domain can be reordered without changing any option's code.
 */
function store(): AuthoringStore {
  return createAuthoringStore(
    createEmptySchema({ schemaId: 'placement', defaultLocale: 'en', locales: ['en'] }),
  );
}

function field(fieldId: string, label: string): AuthoringCommand {
  return {
    kind: 'addField',
    field: { fieldId, label, primitive: 'string', control: 'text' },
  };
}

describe('placing a declaration at a position', () => {
  it('inserts at the index rather than appending', () => {
    const authoring = store();
    authoring.dispatch(field('f_a', 'A'));
    authoring.dispatch(field('f_b', 'B'));
    const outcome = authoring.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_after',
        label: 'After A',
        primitive: 'string',
        control: 'text',
        index: 1,
      },
    });
    expect(outcome.ok).toBe(true);
    expect(
      authoring
        .getState()
        .document.layout.map((node) => (node['kind'] === 'field' ? node['fieldId'] : node['kind'])),
    ).toEqual(['f_a', 'f_after', 'f_b']);
  });
});

describe('removing a field a condition reads', () => {
  it('refuses and names the declaration that reads it', () => {
    const authoring = store();
    authoring.dispatch(field('f_a', 'A'));
    authoring.dispatch(field('f_b', 'B'));
    const declared = authoring.dispatch({
      kind: 'setFieldDeclaration',
      fieldId: 'f_b',
      declaration: { visibleWhen: 'f_a == "yes"' },
    });
    expect(declared.ok).toBe(true);

    const removed = authoring.dispatch({ kind: 'removeField', fieldId: 'f_a' });
    expect(removed.ok).toBe(false);
    if (removed.ok) return;
    expect(removed.refusal.code).toBe('INVALID_STRUCTURE');
    expect(removed.refusal.detail).toContain('f_b');
    expect(removed.refusal.detail).toContain('visibleWhen');
    // Nothing moved, so no dangling identifier can exist after the refusal.
    expect(authoring.getState().document.fields.map((entry) => entry.fieldId)).toEqual([
      'f_a',
      'f_b',
    ]);
    expect(
      authoring.getState().diagnostics.filter((entry) => entry.code === 'UNKNOWN_IDENTIFIER'),
    ).toEqual([]);
  });
});

describe('reordering an option domain', () => {
  it('moves one code to a new position and leaves the codes untouched', () => {
    const authoring = store();
    const added = authoring.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_choice',
        label: 'Choice',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'a', label: 'Alpha' },
          { code: 'b', label: 'Bravo' },
          { code: 'c', label: 'Charlie' },
        ],
      },
    });
    expect(added.ok).toBe(true);

    const moved = authoring.dispatch({
      kind: 'moveOption',
      fieldId: 'f_choice',
      code: 'c',
      index: 0,
    });
    expect(moved.ok).toBe(true);
    const declared = authoring
      .getState()
      .document.fields.find((entry) => entry.fieldId === 'f_choice');
    expect(declared?.options?.map((option) => option.code)).toEqual(['c', 'a', 'b']);
  });
});

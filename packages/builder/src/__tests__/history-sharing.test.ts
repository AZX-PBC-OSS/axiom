import { describe, expect, it } from 'vitest';
import { createAuthoringStore } from '@azx-pbc/axiom-builder';
import type { AuthoringState, AuthoringStore } from '@azx-pbc/axiom-builder';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { cleanMeasureStore, emptyFourLocale } from './fixtures.js';

/**
 * What one undo step retains.
 *
 * A step holds a document and the diagnostics a compile of it reports, and the chain retains
 * `HISTORY_LIMIT` steps. A two-locale draft reports a gap for every catalogue key, so a step that
 * stored its own copy of every reason cost a megabyte of objects for a keystroke that changed one
 * message's text: 200 steps of a 500-field form held 200 copies of 1,200 diagnostics. The reasons
 * are immutable, so a step shares the objects (and the list) a command did not move, and the
 * assertions below count exactly which objects are fresh.
 */

/** A store whose fields are labelled only in the default locale, so each states one gap. */
function gappedStore(fieldIds: readonly string[]): AuthoringStore {
  const store = createAuthoringStore(emptyFourLocale());
  for (const fieldId of fieldIds) {
    store.dispatch({
      kind: 'addField',
      field: {
        fieldId,
        label: fieldId,
        primitive: 'decimal',
        control: 'decimal',
      },
    });
  }
  return store;
}

/** The diagnostics of `after` that the previous step did not already hold, as objects. */
function freshDiagnostics(
  before: readonly SchemaDiagnostic[],
  after: AuthoringState,
): readonly SchemaDiagnostic[] {
  const known: ReadonlySet<SchemaDiagnostic> = new Set(before);
  return after.diagnostics.filter((diagnostic) => !known.has(diagnostic));
}

describe('an undo step retains only the diagnostics its command changed', () => {
  it('shares every diagnostic an edit leaves in place, and the list itself', () => {
    const store = gappedStore(['f_measure']);
    const before = store.getState();
    expect(before.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['MESSAGE_LOCALE']);
    expect(before.diagnostics[0]?.path).toBe('$.messages["field.f_measure"]');

    // Renaming a field's default text does not move the gap its other locales still state.
    const edited = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'field.f_measure',
      locale: 'en',
      text: 'The measured amount',
    });
    if (!edited.ok) throw new Error(edited.refusal.detail);

    expect(freshDiagnostics(before.diagnostics, edited.state)).toHaveLength(0);
    expect(edited.state.diagnostics).toBe(before.diagnostics);
  });

  it('shares the reason of a declaration a command did not touch', () => {
    const store = gappedStore(['f_measure', 'f_note']);
    const before = store.getState();
    expect(before.diagnostics).toHaveLength(2);

    // Filling the last locale of one declaration resolves its gap; the other declaration's gap
    // is the object the previous step still holds.
    for (const locale of ['es', 'pt', 'fr']) {
      const filled = store.dispatch({
        kind: 'setMessageText',
        messageKey: 'field.f_measure',
        locale,
        text: `translated ${locale}`,
      });
      if (!filled.ok) throw new Error(filled.refusal.detail);
    }

    const after = store.getState();
    expect(after.diagnostics).toHaveLength(1);
    expect(after.diagnostics[0]?.path).toBe('$.messages["field.f_note"]');
    expect(freshDiagnostics(before.diagnostics, after)).toHaveLength(0);
  });

  it('allocates a new reason only for the declaration that stated one', () => {
    const store = gappedStore(['f_measure']);
    const before = store.getState();

    const second = store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    if (!second.ok) throw new Error(second.refusal.detail);

    expect(second.state.diagnostics).toHaveLength(2);
    // Exactly the one reason the new declaration introduced is fresh.
    expect(freshDiagnostics(before.diagnostics, second.state)).toHaveLength(1);
    expect(freshDiagnostics(before.diagnostics, second.state)[0]?.path).toBe(
      '$.messages["field.f_note"]',
    );
    expect(second.state.diagnostics[0]).toBe(before.diagnostics[0]);
  });

  it('shares an empty verdict, so a translated draft adds no list per step', () => {
    const store = cleanMeasureStore();
    const before = store.getState();
    expect(before.diagnostics).toEqual([]);

    const edited = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'field.f_measure',
      locale: 'en',
      text: 'A measured amount',
    });
    if (!edited.ok) throw new Error(edited.refusal.detail);

    expect(edited.state.diagnostics).toBe(before.diagnostics);
  });

  it('keeps the previous verdict after undo, because the step holds the same objects', () => {
    const store = gappedStore(['f_measure']);
    const before = store.getState();
    const added = store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    if (!added.ok) throw new Error(added.refusal.detail);

    const undone = store.undo();
    if (!undone.ok) throw new Error(undone.reason);
    // The document and its verdict are the objects the first step held; only the position moved,
    // which is why the snapshot itself is a new object at the same content.
    expect(undone.state.document).toBe(before.document);
    expect(undone.state.diagnostics).toBe(before.diagnostics);
    expect(undone.state.canRedo).toBe(true);
  });
});

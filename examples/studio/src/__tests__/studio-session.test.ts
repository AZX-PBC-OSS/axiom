import { describe, expect, it } from 'vitest';
import { AUTHORING_REFUSAL_REPAIRS, authoringRefusal } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { openDraft } from '../studio/authoring.js';

/**
 * The session's refusal memory.
 *
 * A refused dispatch or replacement records its refusal for a banner read through `refusal()`,
 * and notifies subscribers so the banner appears without a host copy. A successful dispatch, a
 * successful replacement, and an undo or redo that moves the cursor clear it, so the banner
 * never names a refusal for a state the author already left. A cursor move that goes nowhere
 * leaves it standing: the draft it names is still the draft at the cursor.
 */

/** A small complete draft at edition two, the edition the host published. */
function editionTwo(): AuthoringDocument {
  return {
    schemaId: 'session_demo',
    schemaVersion: 2,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_note',
        primitive: 'string',
        control: 'text',
        labelKey: 'field.f_note',
      },
    ],
    layout: [{ kind: 'field', fieldId: 'f_note' }],
    messages: { 'field.f_note': { en: 'Note' } },
  };
}

/** The same draft one edition older, which the published revision no longer admits. */
function editionOne(): AuthoringDocument {
  return { ...editionTwo(), schemaId: 'session_demo_old', schemaVersion: 1 };
}

/** A refused edit: an option on a field the draft does not declare. */
const REFUSED_EDIT = {
  kind: 'addOption',
  fieldId: 'f_absent',
  code: 'a',
  label: 'A',
} as const;

describe('the session refusal', () => {
  it('starts with no refusal standing against the draft', () => {
    const session = openDraft(editionTwo());
    expect(session.refusal()).toBeUndefined();
  });

  it('records a refused dispatch and notifies subscribers', () => {
    const session = openDraft(editionTwo());
    let notices = 0;
    session.subscribe(() => {
      notices += 1;
    });
    const outcome = session.dispatch(REFUSED_EDIT);
    expect(outcome.ok).toBe(false);
    expect(session.refusal()).toMatchObject({ code: 'UNKNOWN_FIELD' });
    expect(notices).toBeGreaterThan(0);
  });

  it('clears the recorded refusal on a successful dispatch', () => {
    const session = openDraft(editionTwo());
    expect(session.dispatch(REFUSED_EDIT).ok).toBe(false);
    expect(session.refusal()).toBeDefined();
    const outcome = session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 3 });
    expect(outcome.ok).toBe(true);
    expect(session.refusal()).toBeUndefined();
  });

  it('clears the recorded refusal on an undo that moves the cursor', () => {
    const session = openDraft(editionTwo());
    expect(session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 3 }).ok).toBe(true);
    expect(session.dispatch(REFUSED_EDIT).ok).toBe(false);
    expect(session.refusal()).toBeDefined();
    expect(session.undo()).toMatchObject({ ok: true });
    expect(session.refusal()).toBeUndefined();
    expect(session.getState().document.schemaVersion).toBe(2);
  });

  it('clears the recorded refusal on a redo that moves the cursor', () => {
    const session = openDraft(editionTwo());
    expect(session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 3 }).ok).toBe(true);
    expect(session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 4 }).ok).toBe(true);
    expect(session.undo()).toMatchObject({ ok: true });
    // A refused dispatch commits nothing, so the redo tail survives it.
    expect(session.dispatch(REFUSED_EDIT).ok).toBe(false);
    expect(session.canRedo()).toBe(true);
    expect(session.redo()).toMatchObject({ ok: true });
    expect(session.refusal()).toBeUndefined();
    expect(session.getState().document.schemaVersion).toBe(4);
  });

  it('keeps the recorded refusal when undo moves nothing', () => {
    const session = openDraft(editionTwo());
    expect(session.dispatch(REFUSED_EDIT).ok).toBe(false);
    expect(session.undo()).toMatchObject({ ok: false, reason: 'nothing_to_undo' });
    expect(session.refusal()).toMatchObject({ code: 'UNKNOWN_FIELD' });
  });

  it('refuses a paste behind the published edition as stale, and records it', () => {
    const session = openDraft(editionTwo(), { published: { schemaVersion: 2, fields: [] } });
    const before = session.getState().document;
    const outcome = session.replace(editionOne());
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal.code).toBe('STALE_EDITION');
    expect(outcome.refusal.path).toBe('$.schemaVersion');
    expect(outcome.refusal.repair).toMatch(/published edition/u);
    expect(outcome.refusal.repair).toBe(AUTHORING_REFUSAL_REPAIRS.STALE_EDITION);
    expect(outcome.refusal).toEqual(
      authoringRefusal('STALE_EDITION', '$.schemaVersion', outcome.refusal.detail),
    );
    expect(session.refusal()).toMatchObject({ code: 'STALE_EDITION' });
    expect(session.getState().document).toBe(before);
  });

  it('constructs STALE_EDITION through the builder refusal door on a stale baseline dispatch', () => {
    const session = openDraft(editionOne());
    session.setPublished({ schemaVersion: 2, fields: [] });
    const outcome = session.dispatch({
      kind: 'setMessageText',
      messageKey: 'field.f_note',
      locale: 'en',
      text: 'Updated',
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal).toEqual(
      authoringRefusal('STALE_EDITION', '$.schemaVersion', outcome.refusal.detail),
    );
    expect(outcome.refusal.repair).toBe(AUTHORING_REFUSAL_REPAIRS.STALE_EDITION);
  });

  it('clears the recorded refusal on a successful replacement', () => {
    const session = openDraft(editionTwo(), { published: { schemaVersion: 2, fields: [] } });
    expect(session.dispatch(REFUSED_EDIT).ok).toBe(false);
    const outcome = session.replace({ ...editionTwo(), schemaId: 'session_replaced' });
    expect(outcome.ok).toBe(true);
    expect(session.refusal()).toBeUndefined();
  });

  it('keeps a source replacement redoable when a command changes nothing', () => {
    const initial = editionTwo();
    const withChoice: AuthoringDocument = {
      ...initial,
      fields: [
        {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          labelKey: 'field.f_choice',
          options: [{ code: 'a', labelKey: 'option.f_choice.a' }],
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_choice' }],
      messages: {
        'field.f_choice': { en: 'Choice' },
        'option.f_choice.a': { en: 'A' },
      },
    };
    const session = openDraft(withChoice);
    expect(session.replace({ ...withChoice, schemaId: 'session_replaced' }).ok).toBe(true);
    expect(session.undo()).toMatchObject({ ok: true });
    const before = session.getState();

    const outcome = session.dispatch({
      kind: 'setOptionAvailability',
      fieldId: 'f_choice',
      code: 'a',
      availability: null,
    });

    expect(outcome.ok).toBe(true);
    expect(session.getState()).toBe(before);
    expect(session.canRedo()).toBe(true);
    expect(session.redo()).toMatchObject({ ok: true });
    expect(session.getState().document.schemaId).toBe('session_replaced');
  });

  it('keeps the recorded refusal when the replacement changes nothing', () => {
    const session = openDraft(editionTwo());
    expect(session.dispatch(REFUSED_EDIT).ok).toBe(false);
    const outcome = session.replace(editionTwo());
    expect(outcome.ok).toBe(true);
    expect(session.refusal()).toMatchObject({ code: 'UNKNOWN_FIELD' });
  });

  it('switches published baseline without losing edits, undo/redo, or history', () => {
    const session = openDraft(editionTwo());
    expect(
      session.dispatch({
        kind: 'setMessageText',
        messageKey: 'field.f_note',
        locale: 'en',
        text: 'Renamed note',
      }).ok,
    ).toBe(true);
    session.seal();

    // Turning on published protection keeps the edited document and its undo step.
    session.setPublished({ schemaVersion: 2, fields: ['f_note'] });
    expect(session.getState().document.messages['field.f_note']?.['en']).toBe('Renamed note');
    expect(session.canUndo()).toBe(true);

    // Deleting a published field is now refused without disturbing the draft or history.
    const refused = session.dispatch({ kind: 'removeField', fieldId: 'f_note' });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.refusal.code).toBe('PUBLISHED_FIELD');

    // A permitted edit succeeds across the seam and joins the continuous undo/redo trail.
    expect(session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 3 }).ok).toBe(true);
    expect(session.getState().document.schemaVersion).toBe(3);
    expect(session.history()).toHaveLength(2);

    // Undoing twice steps cleanly across the seam without stopping on a duplicate state.
    expect(session.undo()).toMatchObject({ ok: true });
    expect(session.getState().document.schemaVersion).toBe(2);
    expect(session.getState().document.messages['field.f_note']?.['en']).toBe('Renamed note');

    expect(session.undo()).toMatchObject({ ok: true });
    expect(session.getState().document.messages['field.f_note']?.['en']).toBe('Note');
    expect(session.canUndo()).toBe(false);

    // Redoing twice returns cleanly through the seam to the latest edit.
    expect(session.redo()).toMatchObject({ ok: true });
    expect(session.getState().document.messages['field.f_note']?.['en']).toBe('Renamed note');
    expect(session.redo()).toMatchObject({ ok: true });
    expect(session.getState().document.schemaVersion).toBe(3);
    expect(session.canRedo()).toBe(false);
  });

  it('dispatches multi-command batches atomically as one undo step and rolls back mid-batch refusals', () => {
    const session = openDraft(editionTwo());
    expect(session.dispatch(REFUSED_EDIT).ok).toBe(false);
    expect(session.refusal()).toMatchObject({ code: 'UNKNOWN_FIELD' });

    // Empty batch is a no-op and preserves standing refusal and listener count.
    let notices = 0;
    session.subscribe(() => {
      notices += 1;
    });
    const beforeState = session.getState();
    const empty = session.dispatchAll([]);
    expect(empty.ok).toBe(true);
    expect(session.getState()).toBe(beforeState);
    expect(session.refusal()).toMatchObject({ code: 'UNKNOWN_FIELD' });
    expect(notices).toBe(0);

    // Multi-command success clears the refusal, commits one history entry, and reverts in one undo.
    const committed = session.dispatchAll([
      {
        kind: 'addField',
        field: { fieldId: 'f_extra', label: 'Extra', primitive: 'string', control: 'text' },
      },
      { kind: 'setSchemaVersion', schemaVersion: 3 },
    ]);
    expect(committed.ok).toBe(true);
    expect(session.refusal()).toBeUndefined();
    expect(session.history()).toHaveLength(1);
    expect(session.getState().document.schemaVersion).toBe(3);
    expect(session.getState().document.fields.some((f) => f.fieldId === 'f_extra')).toBe(true);

    // Mid-batch refusal leaves the document untouched and records the refusal for the banner.
    const snapshotAfterCommit = session.getState();
    const refused = session.dispatchAll([
      {
        kind: 'addField',
        field: { fieldId: 'f_rolled_back', label: 'Rolled', primitive: 'string', control: 'text' },
      },
      REFUSED_EDIT,
    ]);
    expect(refused.ok).toBe(false);
    expect(session.refusal()).toMatchObject({ code: 'UNKNOWN_FIELD' });
    expect(session.getState()).toBe(snapshotAfterCommit);
    expect(session.getState().document.fields.some((f) => f.fieldId === 'f_rolled_back')).toBe(
      false,
    );

    // One undo reverts the whole committed batch and clears the refusal.
    expect(session.undo()).toMatchObject({ ok: true });
    expect(session.refusal()).toBeUndefined();
    expect(session.getState().document.schemaVersion).toBe(2);
    expect(session.getState().document.fields.some((f) => f.fieldId === 'f_extra')).toBe(false);
    expect(session.canUndo()).toBe(false);

    // One redo reapplies the whole batch.
    expect(session.redo()).toMatchObject({ ok: true });
    expect(session.getState().document.schemaVersion).toBe(3);
    expect(session.getState().document.fields.some((f) => f.fieldId === 'f_extra')).toBe(true);
  });

  it('commits a batch atomically across a published baseline switch seam', () => {
    const session = openDraft(editionTwo());
    expect(session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 3 }).ok).toBe(true);
    session.setPublished({ schemaVersion: 3, fields: ['f_note'] });

    const refused = session.dispatchAll([
      {
        kind: 'addField',
        field: { fieldId: 'f_temp', label: 'Temp', primitive: 'string', control: 'text' },
      },
      { kind: 'removeField', fieldId: 'f_note' },
    ]);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.refusal.code).toBe('PUBLISHED_FIELD');
    expect(session.getState().document.fields.some((f) => f.fieldId === 'f_temp')).toBe(false);

    const committed = session.dispatchAll([
      {
        kind: 'addField',
        field: { fieldId: 'f_added', label: 'Added', primitive: 'string', control: 'text' },
      },
      { kind: 'setSchemaVersion', schemaVersion: 4 },
    ]);
    expect(committed.ok).toBe(true);
    expect(session.history()).toHaveLength(2);
    expect(session.getState().document.schemaVersion).toBe(4);
    expect(session.getState().document.fields.some((f) => f.fieldId === 'f_added')).toBe(true);

    expect(session.undo()).toMatchObject({ ok: true });
    expect(session.getState().document.schemaVersion).toBe(3);
    expect(session.getState().document.fields.some((f) => f.fieldId === 'f_added')).toBe(false);
    expect(session.undo()).toMatchObject({ ok: true });
    expect(session.getState().document.schemaVersion).toBe(2);
  });
});

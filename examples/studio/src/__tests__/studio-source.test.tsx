// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { ReactElement } from 'react';
import { SourcePanel } from '../source-panel.js';
import { openDraft, useDraft } from '../studio/authoring.js';
import type { DraftSession } from '../studio/session.js';
import { readSource } from '../studio/source.js';

/**
 * The source door, in both directions.
 *
 * A document the compiler accepts replaces the draft in one history boundary; a document it
 * refuses leaves the draft byte for byte identical, with every reason's code, path and repair
 * painted. The byte comparison is `serializeDocument` on both sides, so "unchanged" means the
 * document the store would publish, not merely a field count.
 */

afterEach(cleanup);

/** A small complete document: one field, one layout placement, one complete catalogue. */
const VALID: AuthoringDocument = {
  schemaId: 'source_demo',
  schemaVersion: 1,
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

/** The same document written as YAML, in the JSON-safe core subset the compiler reads. */
const VALID_YAML = `schemaId: source_yaml
schemaVersion: 1
exprVersion: 1
locales:
  - en
defaultLocale: en
fields:
  - fieldId: f_note
    primitive: string
    control: text
    labelKey: field.f_note
layout:
  - kind: field
    fieldId: f_note
messages:
  field.f_note:
    en: Note
`;

/** A document the closed metaschema refuses: the required members are missing. */
const INVALID = '{"schemaId":"broken"}';

/** The panel's parent: one subscription, so a reload reads the draft the store holds now. */
function Harness(props: { readonly session: DraftSession }): ReactElement {
  const state = useDraft(props.session);
  return <SourcePanel document={state.document} session={props.session} />;
}

/** The draft as the bytes the store holds. */
function bytes(document: AuthoringDocument): string {
  return serializeDocument(document);
}

describe('reading source', () => {
  it('reads the JSON spelling through the compiler and the builder', () => {
    const read = readSource(JSON.stringify(VALID), 'json');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.document.schemaId).toBe('source_demo');
    expect(read.document.fields[0]?.fieldId).toBe('f_note');
  });

  it('reads the YAML spelling through the compiler’s own front door', () => {
    const read = readSource(VALID_YAML, 'yaml');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.document.schemaId).toBe('source_yaml');
    expect(read.document.defaultLocale).toBe('en');
  });

  it('states a refusal with the path and the repair it implies', () => {
    const read = readSource(INVALID, 'json');
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.problems.length).toBeGreaterThan(0);
    expect(read.problems[0]?.path).toBe('$');
    expect(read.problems[0]?.code).toBe('SCHEMA_INVALID');
    expect(read.problems[0]?.repair).toContain('closed metaschema');
  });
});

describe('applying source', () => {
  it('replaces the draft with valid text, and one undo returns to the previous draft', () => {
    const session = openDraft(VALID);
    // One edit before the paste, so "one undo" can only reach the state the paste left, not the
    // document the session opened.
    session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 });
    const before = bytes(session.getState().document);

    // The component is the only source of the text; its Apply is the one action.
    render(<Harness session={session} />);
    // Both source fields keep the ids the editor and the browser lane reach for, and each is
    // named by its own label rather than by a neighbouring paragraph.
    expect(screen.getByLabelText('Read the text as')).toBe(
      document.querySelector('#source-format'),
    );
    expect(screen.getByLabelText('Form text')).toBe(document.querySelector('#source-text'));
    fireEvent.change(screen.getByLabelText('Form text'), {
      target: { value: serializeDocument({ ...VALID, schemaId: 'replaced', schemaVersion: 2 }) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));

    expect(session.getState().document.schemaId).toBe('replaced');
    expect(screen.getByRole('status').getAttribute('data-source-status')).toBe('applied');

    expect(session.undo()).toMatchObject({ ok: true });
    expect(bytes(session.getState().document)).toBe(before);
    // The paste is one boundary: the edit before it is still one undo away.
    expect(session.undo()).toMatchObject({ ok: true });
    expect(session.getState().document.schemaId).toBe('source_demo');
    expect(session.getState().document.schemaVersion).toBe(1);

    expect(session.redo()).toMatchObject({ ok: true });
    expect(session.redo()).toMatchObject({ ok: true });
    expect(session.getState().document.schemaId).toBe('replaced');
  });

  it('leaves the draft byte-identical when the text is refused, and types no history', () => {
    const session = openDraft(VALID);
    const before = bytes(session.getState().document);
    const { container } = render(<Harness session={session} />);

    // Typing is not a dispatch: the draft cannot have moved after any number of keystrokes.
    fireEvent.change(screen.getByLabelText('Form text'), { target: { value: INVALID } });
    fireEvent.change(screen.getByLabelText('Form text'), {
      target: { value: '{"schemaId":"broken","schemaVersion":1}' },
    });
    expect(bytes(session.getState().document)).toBe(before);
    expect(session.canUndo()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));

    expect(bytes(session.getState().document)).toBe(before);
    expect(session.canUndo()).toBe(false);
    expect(container.querySelector('[data-source-problems]')?.textContent).toContain(
      'Nothing was applied.',
    );
    expect(container.querySelector('[data-source-problems]')?.textContent).toContain(
      'SCHEMA_INVALID',
    );
    expect(container.querySelector('[data-source-problems]')?.textContent).toContain(
      'closed metaschema',
    );
  });

  it('refuses a document older than the edition the host published, without opening it', () => {
    const session = openDraft(
      { ...VALID, schemaVersion: 2 },
      { published: { schemaVersion: 2, fields: ['f_note'] } },
    );
    // The draft must continue the published edition, so it advances past it.
    session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 3 });
    const before = bytes(session.getState().document);

    render(<Harness session={session} />);
    fireEvent.change(screen.getByLabelText('Form text'), {
      target: { value: serializeDocument(VALID) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));

    expect(bytes(session.getState().document)).toBe(before);
    expect(screen.getByRole('alert').textContent).toContain('STALE_EDITION');
    expect(screen.getByRole('alert').textContent).toContain('$.schemaVersion');
    expect(screen.getByRole('alert').textContent).toContain('published edition');
  });

  it('reloads the editor from the draft after a visual edit', () => {
    const session = openDraft(VALID);
    render(<Harness session={session} />);
    fireEvent.change(screen.getByLabelText('Form text'), { target: { value: 'stale' } });

    act(() => {
      session.dispatch({ kind: 'setDocumentTitle', text: 'Renamed' });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Discard my edits' }));

    expect(screen.getByLabelText('Form text')).toHaveProperty(
      'value',
      serializeDocument(session.getState().document),
    );
  });
});

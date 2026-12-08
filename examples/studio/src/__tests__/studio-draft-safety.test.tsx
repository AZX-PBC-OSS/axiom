// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';
import { DRAFT_QUARANTINE_PREFIX, DRAFT_STORAGE_KEY } from '../studio/draft-storage.js';
import { replaceSourceEditorText, sourceEditorText } from './support/source-editor.js';

/**
 * A saved document the studio cannot read, and a second document opened over the first.
 *
 * The first release that changes the stored shape must not delete hours of authoring, and one
 * browser key must not make opening document B destroy document A. These cases open real
 * documents through the real page: the storage is the observable, and the editor is where the
 * recovered bytes must appear.
 */

beforeEach(() => {
  globalThis.localStorage.clear();
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  cleanup();
});

function openTemplate(id: string): void {
  const card = document.querySelector(`[data-template="${id}"]`);
  if (card === null) throw new Error(`the gallery does not offer ${id}`);
  fireEvent.click(card);
}

function openTab(name: string): void {
  fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 });
}

/** Applies one edit through the source door, as the persistence suite does. */
async function editSourceText(replacement: string): Promise<void> {
  openTab('Source');
  const parsed: unknown = JSON.parse(sourceEditorText());
  if (typeof parsed !== 'object' || parsed === null) throw new Error('the draft is not an object');
  const document_ = parsed as { messages?: Record<string, Record<string, string>> };
  const messages = document_.messages;
  if (messages === undefined) throw new Error('the draft declares no messages');
  const key = Object.keys(messages)[0];
  if (key === undefined) throw new Error('the draft declares no message key');
  messages[key] = { ...messages[key], en: replacement };
  await replaceSourceEditorText(JSON.stringify(parsed, null, 2));
  fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
}

/** Leaves the editor through the settings menu, confirming the leave dialog. */
function backToTemplates(): void {
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Settings' }), {
    pointerType: 'mouse',
    button: 0,
  });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Back to templates' }));
  const leave = screen.queryByRole('button', { name: 'Go to the templates' });
  if (leave !== null) fireEvent.click(leave);
}

/** The key one surface's saved work lives under. */
function draftKeyFor(fragment: string): string {
  const key = Object.keys(globalThis.localStorage).find(
    (candidate) => candidate.startsWith('axiom.studio.draft') && candidate.includes(fragment),
  );
  if (key === undefined) throw new Error(`no stored draft names ${fragment}`);
  return key;
}

function sourceText(): string {
  return sourceEditorText();
}

describe('the studio draft store', () => {
  it('keys each document separately, so opening B does not destroy A', async () => {
    render(<App />);
    openTemplate('time_window_booking');
    await editSourceText('A reviewer note');
    let aKey = '';
    await waitFor(() => {
      aKey = draftKeyFor('time_window_booking');
      expect(globalThis.localStorage.getItem(aKey)).toContain('A reviewer note');
    });

    backToTemplates();
    openTemplate('feedback_survey');
    await editSourceText('A different note');
    await waitFor(() => {
      const bKey = draftKeyFor('feedback_survey');
      expect(globalThis.localStorage.getItem(bKey)).toContain('A different note');
    });
    // B's write did not reach A's key.
    await waitFor(() => {
      expect(globalThis.localStorage.getItem(aKey)).toContain('A reviewer note');
      expect(globalThis.localStorage.getItem(aKey)).not.toContain('A different note');
    });

    backToTemplates();
    openTemplate('time_window_booking');

    await waitFor(() => {
      expect(sourceText()).toContain('A reviewer note');
    });
    expect(sourceText()).not.toContain('A different note');
  }, 15_000);

  it('quarantines an unversioned payload and offers to start from the saved work', async () => {
    const first = render(<App />);
    openTemplate('time_window_booking');
    await editSourceText('A reviewer note');
    let stored: string | null = null;
    await waitFor(() => {
      stored = globalThis.localStorage.getItem(draftKeyFor('time_window_booking'));
      expect(stored).toContain('A reviewer note');
    });
    first.unmount();
    cleanup();
    if (stored === null) throw new Error('the first session stored nothing');

    const parsed = JSON.parse(stored) as Record<string, unknown>;
    globalThis.localStorage.clear();
    // A payload from a build this one does not know, under the legacy single key.
    globalThis.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ ...parsed, version: 99 }));

    render(<App />);

    // The old value is kept, not deleted, and the page offers a way back into it.
    expect(globalThis.localStorage.getItem(DRAFT_STORAGE_KEY)).not.toBeNull();
    expect(
      Object.keys(globalThis.localStorage).some((key) => key.startsWith(DRAFT_QUARANTINE_PREFIX)),
    ).toBe(true);
    const recover = screen.getByRole('button', { name: 'Start from my saved work' });
    expect(document.querySelectorAll('[data-restored-draft]')).toHaveLength(0);

    fireEvent.click(recover);
    openTab('Source');

    await waitFor(() => {
      expect(sourceText()).toContain('A reviewer note');
    });
    // Recovery is also the author's choice to continue this draft in the current format. It must
    // reach the current entry, rather than reopening the same recovery offer on every reload.
    await waitFor(() => {
      expect(globalThis.localStorage.getItem(draftKeyFor('time_window_booking'))).toContain(
        'A reviewer note',
      );
    });
    cleanup();
    render(<App />);
    expect(screen.queryByRole('button', { name: 'Start from my saved work' })).toBeNull();
    expect(sourceText()).toContain('A reviewer note');
  }, 15_000);
});

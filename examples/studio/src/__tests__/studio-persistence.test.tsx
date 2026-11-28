// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.js';
import {
  DRAFT_QUARANTINE_PREFIX,
  DRAFT_STORAGE_KEY,
  DRAFT_STORAGE_PREFIX,
  LAST_OPENED_KEY,
} from '../studio/draft-storage.js';

/**
 * The working document survives a reload.
 *
 * The Studio has no server, so `localStorage` is the only durability it can offer without asking
 * an author to sign in. These cases mount the real page over the real storage: an edit is written
 * by the debounce, a reload is a fresh mount, and everything the author can see — the document,
 * the open template, the editor tab and the publish badge — must come back exactly. The one
 * failure mode the browser can impose (a full quota) is simulated by refusing the write, because
 * a jsdom storage has no quota to fill.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** Opens one gallery card, which is how every session begins. */
function openTemplate(id = 'time_window_booking'): void {
  const card = document.querySelector(`[data-template="${id}"]`);
  if (card === null) throw new Error(`the gallery does not offer ${id}`);
  fireEvent.click(card);
}

/** Activates one page tab. The tab trigger listens for the press, not the synthetic click. */
function openTab(name: string): void {
  fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 });
}

/**
 * Makes one real document edit through the source door.
 *
 * The visual inspector is being reskinned in a parallel lane, so its labels are not a stable
 * contract for this suite; the source editor's textarea and its apply action are what the session
 * itself hands the store, and the fact under test is that the store's document survives a reload.
 */
function editSourceText(replacement: string): void {
  openTab('Source');
  const textarea = document.querySelector<HTMLTextAreaElement>('#source-text');
  if (textarea === null) throw new Error('the source editor is not mounted');
  const parsed: unknown = JSON.parse(textarea.value);
  if (typeof parsed !== 'object' || parsed === null) throw new Error('the draft is not an object');
  const document_ = parsed as { messages?: Record<string, Record<string, string>> };
  const messages = document_.messages;
  if (messages === undefined) throw new Error('the draft declares no messages');
  const key = Object.keys(messages)[0];
  if (key === undefined) throw new Error('the draft declares no message key');
  messages[key] = { ...messages[key], en: replacement };
  fireEvent.change(textarea, { target: { value: JSON.stringify(parsed, null, 2) } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
  expect(document.querySelector('[data-source-status]')?.getAttribute('data-source-status')).toBe(
    'applied',
  );
}

/** Every per-document entry this build owns, newest key first. */
function draftKeys(): readonly string[] {
  return Object.keys(globalThis.localStorage).filter(
    (key) =>
      key.startsWith(`${DRAFT_STORAGE_PREFIX}.`) &&
      key !== LAST_OPENED_KEY &&
      !key.startsWith(DRAFT_QUARANTINE_PREFIX),
  );
}

/** Whether this device holds any document's working copy. */
function hasDraft(): boolean {
  return draftKeys().length > 0;
}

/** The stored entry as JSON, or `undefined` before the first write. */
function storedDraft(): Readonly<Record<string, unknown>> | undefined {
  const key = draftKeys()[0];
  if (key === undefined) return undefined;
  const raw = globalThis.localStorage.getItem(key);
  if (raw === null) return undefined;
  const parsed: unknown = JSON.parse(raw);
  return typeof parsed === 'object' && parsed !== null
    ? (parsed as Readonly<Record<string, unknown>>)
    : undefined;
}

describe('the unsaved draft', () => {
  it('restores the document, the template and the editor tab after a reload', async () => {
    const first = render(<App />);
    openTemplate();
    editSourceText('Reviewer note');

    await waitFor(() => {
      expect(hasDraft()).toBe(true);
    });
    first.unmount();
    cleanup();

    render(<App />);

    // The restored session says so in one line, with the time it was written.
    const notice = document.querySelector('[data-restored-draft]');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toMatch(/Restored your unsaved work from \d{2}:\d{2}/u);
    // The open surface came back: the editor is showing the template, not the gallery.
    expect(document.querySelector('[data-gallery]')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Time-window booking' })).not.toBeNull();
    // The tab is the one the author left, and the source text is the edited draft.
    const sourceTab = screen.getByRole('tab', { name: 'Source' });
    expect(sourceTab.getAttribute('aria-selected')).toBe('true');
    const source = document.querySelector<HTMLTextAreaElement>('#source-text');
    expect(source?.value ?? '').toContain('Reviewer note');
  });

  it('discards a restored draft, returns to the gallery and writes nothing back', async () => {
    const first = render(<App />);
    openTemplate();
    editSourceText('Reviewer note');
    await waitFor(() => {
      expect(hasDraft()).toBe(true);
    });
    first.unmount();
    cleanup();

    render(<App />);
    expect(document.querySelector('[data-restored-draft]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Discard and start from templates/u }));

    expect(document.querySelector('[data-gallery]')).not.toBeNull();
    expect(hasDraft()).toBe(false);
    expect(globalThis.localStorage.getItem(LAST_OPENED_KEY)).toBeNull();

    // A later load is the first open again: the discard was not quietly rewritten on unmount.
    cleanup();
    render(<App />);
    expect(document.querySelector('[data-gallery]')).not.toBeNull();
    expect(document.querySelector('[data-restored-draft]')).toBeNull();
  });

  it('asks before leaving a dirty editor, and keeps the draft when the author goes', async () => {
    render(<App />);
    openTemplate();
    editSourceText('Reviewer note');
    await waitFor(() => {
      expect(hasDraft()).toBe(true);
    });

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Settings' }), {
      pointerType: 'mouse',
      button: 0,
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Back to templates' }));
    expect(screen.getByText(/Your unsaved work stays in this browser/u)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByText(/Your unsaved work stays in this browser/u)).toBeNull();
    expect(document.querySelector('[data-gallery]')).toBeNull();

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Settings' }), {
      pointerType: 'mouse',
      button: 0,
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Back to templates' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go to the templates' }));
    expect(document.querySelector('[data-gallery]')).not.toBeNull();
    // Leaving is not discarding: the entry the author confirmed over is still on disk.
    expect(hasDraft()).toBe(true);
  });

  it('keeps working in memory, and says so, when the browser refuses the write', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('the quota is full', 'QuotaExceededError');
    });

    render(<App />);
    openTemplate();
    editSourceText('Reviewer note');

    await waitFor(() => {
      expect(screen.queryByText(/Your browser could not save this draft/u)).not.toBeNull();
    });
    expect(screen.getByText(/Your browser could not save this draft/u)).not.toBeNull();
    // The page still edits: the failed write is a note, not a dead session.
    editSourceText('Second note');
    expect(document.querySelector<HTMLTextAreaElement>('#source-text')?.value ?? '').toContain(
      'Second note',
    );
    expect(hasDraft()).toBe(false);
  });

  it('clears the unsaved badge on publish and restores it clean after a reload', async () => {
    const first = render(<App />);
    openTemplate('feedback_survey');
    openTab('Publish');
    // The template's checks ship without embedded cases; the publish panel's own repair action
    // writes the cases the gate names, which is the shortest honest route to a ready gate.
    for (let guard = 0; guard < 20; guard += 1) {
      const add = document.querySelector('[data-add-cases]');
      if (add === null) break;
      fireEvent.click(add);
    }

    await waitFor(() => {
      expect(document.querySelector('[data-publish-action]')).toHaveProperty('disabled', false);
    });
    fireEvent.click(document.querySelector('[data-publish-action]') as Element);
    await waitFor(() => {
      expect(document.querySelector('[data-published-edition]')).not.toBeNull();
    });
    expect(document.querySelector('[data-dirty]')?.getAttribute('data-dirty')).toBe('false');

    // The published baseline is written with the clean state, not only the document.
    await waitFor(() => {
      const stored = storedDraft();
      expect(stored?.['dirty']).toBe(false);
      expect(stored?.['published']).toBeDefined();
    });
    // The badge, the stored bytes and the published identity are one fact: the hash the badge is
    // measured against is the stored document's own hash, and the stored publish state repeats
    // it. A second copy kept anywhere would be free to disagree here.
    const stored = storedDraft();
    const storedDocument = stored?.['document'] as AuthoringDocument;
    const published = stored?.['published'] as
      | {
          readonly baseline: { readonly schemaVersion: number };
          readonly state: { readonly draftHash: string; readonly edition: number };
        }
      | undefined;
    const documentHash = canonicalHash(storedDocument);
    expect(published?.state.draftHash).toBe(documentHash);
    expect(published?.state.edition).toBe(storedDocument.schemaVersion);
    expect(published?.baseline.schemaVersion).toBe(storedDocument.schemaVersion);
    first.unmount();
    cleanup();

    render(<App />);
    expect(document.querySelector('[data-dirty]')?.getAttribute('data-dirty')).toBe('false');
    expect(document.querySelector('[data-published-edition]')).not.toBeNull();
    // The reloaded page recomputes the same clean baseline from the stored document; nothing
    // about "which bytes are clean" is read from the old session's memory.
    expect(document.querySelector('[data-dirty]')?.getAttribute('data-dirty')).toBe('false');
  });

  it('keeps the edited bytes, the badge and the published hash in one story after a reload', async () => {
    const first = render(<App />);
    openTemplate('feedback_survey');
    openTab('Publish');
    for (let guard = 0; guard < 20; guard += 1) {
      const add = document.querySelector('[data-add-cases]');
      if (add === null) break;
      fireEvent.click(add);
    }
    await waitFor(() => {
      expect(document.querySelector('[data-publish-action]')).toHaveProperty('disabled', false);
    });
    fireEvent.click(document.querySelector('[data-publish-action]') as Element);
    await waitFor(() => {
      expect(document.querySelector('[data-published-edition]')).not.toBeNull();
    });

    // An edit after the publish is the only thing that makes the badge dirty, and it moves the
    // document hash away from the stored published hash by the same amount.
    editSourceText('A later correction');
    await waitFor(() => {
      expect(document.querySelector('[data-dirty]')?.getAttribute('data-dirty')).toBe('true');
    });
    // The debounce is the durability: wait for the write that carries the edit and the dirty bit.
    await waitFor(() => {
      const stored = storedDraft();
      expect(stored?.['dirty']).toBe(true);
      expect(JSON.stringify(stored?.['document'])).toContain('A later correction');
    });
    first.unmount();
    cleanup();

    render(<App />);
    expect(document.querySelector('[data-dirty]')?.getAttribute('data-dirty')).toBe('true');
    const restored = storedDraft();
    const restoredDocument = restored?.['document'] as AuthoringDocument;
    const restoredPublished = restored?.['published'] as
      | { readonly state: { readonly draftHash: string } }
      | undefined;
    expect(restored?.['dirty']).toBe(true);
    expect(restoredPublished?.state.draftHash).not.toBe(canonicalHash(restoredDocument));
    expect(restoredDocument.messages).toBeDefined();
    expect(JSON.stringify(restoredDocument)).toContain('A later correction');
  });

  it('keeps an entry it cannot read, quarantines it, and offers to recover it', () => {
    const unreadable = '{"version":1,"document":"not a document"}';
    globalThis.localStorage.setItem(DRAFT_STORAGE_KEY, unreadable);

    render(<App />);

    // The gallery is still the first screen, but the author's bytes are neither deleted nor
    // silently forgotten: they are copied aside and the page offers the way back.
    expect(document.querySelector('[data-gallery]')).not.toBeNull();
    expect(globalThis.localStorage.getItem(DRAFT_STORAGE_KEY)).toBe(unreadable);
    expect(
      Object.keys(globalThis.localStorage).some((key) => key.startsWith(DRAFT_QUARANTINE_PREFIX)),
    ).toBe(true);
    expect(screen.getByRole('button', { name: 'Start from my saved work' })).not.toBeNull();
  });
});

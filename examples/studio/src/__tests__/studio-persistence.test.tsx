// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.js';
import {
  DRAFT_AUTOSAVE_DELAY_MS,
  DRAFT_QUARANTINE_PREFIX,
  DRAFT_STORAGE_KEY,
  DRAFT_STORAGE_PREFIX,
  LAST_OPENED_KEY,
  clearDraft,
  discardRecovery,
  draftKeyFor,
  draftIdentity,
  loadDraft,
  loadDraftFor,
  rememberSurface,
  replaceDraft,
  saveDraft,
  useDraftAutosave,
} from '../studio/draft-storage.js';
import type { AutosaveSnapshot, DraftLoad, DraftSnapshot } from '../studio/draft-storage.js';
import type { MachineTextRecord } from '../studio/machine-text.js';
import { replaceSourceEditorText, sourceEditorText } from './support/source-editor.js';

/**
 * The working document survives a reload, and only one session owns it at a time.
 *
 * The Studio has no server, so `localStorage` is the only durability it can offer without asking
 * an author to sign in. These cases mount the real page over the real storage: an edit is written
 * by the debounce, a reload is a fresh mount, and everything the author can see (the document,
 * the copied-text ledger, the open template, the editor tab and the publish badge) must come
 * back exactly. The one failure mode the browser can impose (a full quota) is simulated by
 * refusing the write, because a jsdom storage has no quota to fill.
 */

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
 * contract for this suite; the source editor and its apply action are what the session itself
 * hands the store, and the fact under test is that the store's document survives a reload.
 */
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

/**
 * Waits for the write that carries an edit, not merely for an entry.
 *
 * The mount autosave writes the freshly opened template 400 ms after the page appears, so on a
 * loaded host that write can land before the author's first edit is applied. Waiting only for "a
 * draft exists" is then satisfied by the pre-edit entry, and the reload asserts against a draft
 * the edit never reached. Waiting for the edit's own bytes and dirty bit is the durability the
 * reload cases actually need.
 */
async function waitForDurableEdit(text: string): Promise<void> {
  await waitFor(() => {
    const stored = storedDraft();
    expect(stored?.['dirty']).toBe(true);
    expect(JSON.stringify(stored?.['document'])).toContain(text);
  });
}

describe('the unsaved draft', () => {
  it('restores the document, the template and the editor tab after a reload', async () => {
    const first = render(<App />);
    openTemplate();
    await editSourceText('Reviewer note');

    await waitForDurableEdit('Reviewer note');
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
    expect(sourceEditorText()).toContain('Reviewer note');
  });

  it('discards a restored draft, returns to the gallery and writes nothing back', async () => {
    const first = render(<App />);
    openTemplate();
    await editSourceText('Reviewer note');
    await waitForDurableEdit('Reviewer note');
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

  it('discards the open surface rather than the one another tab opened last', async () => {
    const first = render(<App />);
    openTemplate();
    await editSourceText('My work');
    await waitForDurableEdit('My work');
    first.unmount();
    cleanup();

    expect(saveDraft(draftWrite('other_tab'), undefined).ok).toBe(true);
    rememberSurface({ kind: 'template', id: 'time_window_booking' });
    render(<App />);
    expect(document.querySelector('[data-restored-draft]')).not.toBeNull();

    // Another tab's open changes only the shared pointer. Discard still belongs to this page's
    // restored session, not to the draft that happens to have been opened most recently.
    rememberSurface({ kind: 'blank' });
    fireEvent.click(screen.getByRole('button', { name: /Discard and start from templates/u }));

    expect(loadDraftFor({ kind: 'template', id: 'time_window_booking' }).kind).toBe('empty');
    expect(loadedSchemaId(loadDraftFor({ kind: 'blank' }))).toBe('other_tab');
  });

  it('asks before leaving a dirty editor, and keeps the draft when the author goes', async () => {
    render(<App />);
    openTemplate();
    await editSourceText('Reviewer note');
    await waitForDurableEdit('Reviewer note');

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
    await editSourceText('Reviewer note');

    await waitFor(() => {
      expect(screen.queryByText(/Your browser could not save this draft/u)).not.toBeNull();
    });
    expect(screen.getByText(/Your browser could not save this draft/u)).not.toBeNull();
    // The page still edits: the failed write is a note, not a dead session.
    await editSourceText('Second note');
    expect(sourceEditorText()).toContain('Second note');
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
    await editSourceText('A later correction');
    await waitFor(() => {
      expect(document.querySelector('[data-dirty]')?.getAttribute('data-dirty')).toBe('true');
    });
    // The debounce is the durability: wait for the write that carries the edit and the dirty bit.
    await waitForDurableEdit('A later correction');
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

/** The copied-text rows the translation panel and the publish gate both count. */
function copiedCount(): number {
  const panel = document.querySelector('[data-missing-translations]');
  if (panel === null) throw new Error('the translation panel is not mounted');
  return Number(panel.getAttribute('data-copied-count'));
}

/** Whether the publish checklist's copied-text row passes, fails or is not painted. */
function machineRow(): string | null {
  return document.querySelector('[data-check="machine"]')?.getAttribute('data-state') ?? null;
}

/** Writes the default locale's text under a new language tag, the debt the ledger records. */
function copyEnglishInto(tag: string): number {
  openTab('Translations');
  fireEvent.change(screen.getByLabelText('Add a language'), { target: { value: tag } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  fireEvent.click(document.querySelector('[data-copy-default]') as Element);
  return copiedCount();
}

describe('the copied-text ledger', () => {
  it('keeps copied English a translation debt after a reload', async () => {
    const first = render(<App />);
    openTemplate();
    const copied = copyEnglishInto('es');
    expect(copied).toBeGreaterThan(0);
    openTab('Publish');
    expect(machineRow()).toBe('fail');

    // The ledger is the durability, not the render: wait for the write that carries it.
    await waitFor(() => {
      const stored = storedDraft();
      expect((stored?.['machineRecords'] as unknown[] | undefined) ?? []).toHaveLength(copied);
    });
    first.unmount();
    cleanup();

    render(<App />);
    openTab('Translations');
    expect(copiedCount()).toBe(copied);
    openTab('Publish');
    // Neither a translator nor the host acted, so the gate must still refuse the copied text.
    expect(machineRow()).toBe('fail');
  }, 20_000);

  it('opens a snapshot written before the ledger existed with no recorded debt', () => {
    const document_ = blankDocument('older_snapshot');
    globalThis.localStorage.setItem(
      draftKeyFor({ kind: 'blank' }),
      JSON.stringify({
        version: 2,
        savedAt: '2025-01-01T00:00:00.000Z',
        surface: { kind: 'blank' },
        document: document_,
        locale: 'en',
        tab: 'fields',
        dirty: true,
      }),
    );

    render(<App />);

    expect(document.querySelector('[data-restored-draft]')).not.toBeNull();
    openTab('Translations');
    expect(copiedCount()).toBe(0);
  });

  it('sets an entry aside rather than settle a ledger it cannot read', () => {
    const entry = JSON.parse(
      storedEntry({ schemaId: 'debt', savedAt: '2025-06-01T00:00:00.000Z', version: 2 }),
    ) as Record<string, unknown>;
    const document_ = blankDocument('debt');
    entry['document'] = {
      ...document_,
      locales: ['en', 'es'],
      messages: { 'field.f_note': { en: 'Note', es: 'Note' } },
    };
    entry['machineRecords'] = [
      {
        messageKey: 'field.f_note',
        locale: 'es',
        text: 'Note',
        recordedBy: 'studio@demo',
        recordedAt: '2025-06-01T00:00:00.000Z',
        source: 'copied-from-default',
      },
      // A record shape from a release this build does not know must not erase the valid row.
      { messageKey: 'field.f_note', locale: 'fr' },
    ];
    globalThis.localStorage.setItem(draftKeyFor({ kind: 'blank' }), JSON.stringify(entry));

    render(<App />);

    // Opening it would state the copied-text debt as settled, so the page keeps the bytes and
    // offers them instead of painting a gate nobody proved.
    expect(document.querySelector('[data-gallery]')).not.toBeNull();
    expect(document.querySelector('[data-restored-draft]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start from my saved work' }));
    // The author asked for the document, and gets it without settling the readable copied row.
    expect(document.querySelector('[data-gallery]')).toBeNull();
    openTab('Translations');
    expect(copiedCount()).toBe(1);
    openTab('Publish');
    expect(machineRow()).toBe('fail');
  });
});

/** One document per case, small enough to read and real enough for `readDocument`. */
function blankDocument(schemaId: string): AuthoringDocument {
  return {
    schemaId,
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' }],
    layout: [{ kind: 'field', fieldId: 'f_note' }],
    messages: { 'field.f_note': { en: 'Note' } },
  };
}

/** One stored entry as a release wrote it, under one key and one version. */
function storedEntry(input: {
  readonly schemaId: string;
  readonly savedAt: string;
  readonly version: number;
}): string {
  return JSON.stringify({
    version: input.version,
    savedAt: input.savedAt,
    surface: { kind: 'blank' },
    document: blankDocument(input.schemaId),
    locale: 'en',
    tab: 'fields',
    dirty: true,
    ...(input.version === 1 ? {} : { machineRecords: [] }),
  });
}

/** The document a load restored, or the arm it took instead. */
function loadedSchemaId(loaded: DraftLoad): string {
  return loaded.kind === 'restored' ? loaded.draft.document.schemaId : loaded.kind;
}

/** The exact bytes one surface's entry holds now. */
function storedText(key: string): string | null {
  return globalThis.localStorage.getItem(key);
}

describe('the legacy draft entry', () => {
  const blankKey = draftKeyFor({ kind: 'blank' });

  it('does not shadow a newer entry', () => {
    globalThis.localStorage.setItem(
      DRAFT_STORAGE_KEY,
      storedEntry({ schemaId: 'legacy_old', savedAt: '2025-01-01T00:00:00.000Z', version: 1 }),
    );
    globalThis.localStorage.setItem(
      blankKey,
      storedEntry({ schemaId: 'newer_work', savedAt: '2025-06-01T00:00:00.000Z', version: 2 }),
    );

    expect(loadedSchemaId(loadDraft())).toBe('newer_work');
  });

  it('migrates onto its surface key on the first read and does not come back', () => {
    const legacy = storedEntry({
      schemaId: 'legacy_old',
      savedAt: '2025-01-01T00:00:00.000Z',
      version: 1,
    });
    globalThis.localStorage.setItem(DRAFT_STORAGE_KEY, legacy);

    const loaded = loadDraft();
    expect(loadedSchemaId(loaded)).toBe('legacy_old');
    // The promoted entry keeps the instant the work was written, so the banner still states it.
    const promoted = storedText(blankKey);
    expect(promoted).not.toBeNull();
    expect(JSON.parse(promoted ?? '{}')).toMatchObject({
      version: 2,
      savedAt: '2025-01-01T00:00:00.000Z',
    });
    expect(storedText(DRAFT_STORAGE_KEY)).toBeNull();
    // A second boot reads the promoted entry, not a copy left behind.
    expect(loadedSchemaId(loadDraft())).toBe('legacy_old');
  });

  it('is removed with both keys and the pointer when the author discards', () => {
    globalThis.localStorage.setItem(
      DRAFT_STORAGE_KEY,
      storedEntry({ schemaId: 'legacy_old', savedAt: '2025-01-01T00:00:00.000Z', version: 1 }),
    );
    globalThis.localStorage.setItem(
      blankKey,
      storedEntry({ schemaId: 'current_work', savedAt: '2025-06-01T00:00:00.000Z', version: 2 }),
    );
    globalThis.localStorage.setItem(
      LAST_OPENED_KEY,
      JSON.stringify({ surface: { kind: 'blank' } }),
    );

    clearDraft();

    expect(loadedSchemaId(loadDraft())).toBe('empty');
    expect(storedText(DRAFT_STORAGE_KEY)).toBeNull();
    expect(storedText(LAST_OPENED_KEY)).toBeNull();
    expect(Object.keys(globalThis.localStorage)).toEqual([]);
  });

  it('keeps a legacy draft that belongs to another surface', () => {
    const legacy = JSON.parse(
      storedEntry({ schemaId: 'legacy_other', savedAt: '2025-01-01T00:00:00.000Z', version: 1 }),
    ) as Record<string, unknown>;
    legacy['surface'] = { kind: 'fixture', id: 'other_fixture' };
    globalThis.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(legacy));
    globalThis.localStorage.setItem(
      blankKey,
      storedEntry({ schemaId: 'current_work', savedAt: '2025-06-01T00:00:00.000Z', version: 2 }),
    );
    globalThis.localStorage.setItem(
      LAST_OPENED_KEY,
      JSON.stringify({ surface: { kind: 'blank' } }),
    );

    clearDraft();

    expect(storedText(blankKey)).toBeNull();
    expect(storedText(DRAFT_STORAGE_KEY)).not.toBeNull();
    expect(loadedSchemaId(loadDraft())).toBe('legacy_other');
  });

  it('discards the newest entry when the pointer names a missing surface', () => {
    const missingKey = draftKeyFor({ kind: 'fixture', id: 'removed_fixture' });
    const missingQuarantine = `${DRAFT_QUARANTINE_PREFIX}${missingKey}`;
    globalThis.localStorage.setItem(
      blankKey,
      storedEntry({ schemaId: 'current_work', savedAt: '2025-06-01T00:00:00.000Z', version: 2 }),
    );
    globalThis.localStorage.setItem(missingQuarantine, 'kept corrupt bytes');
    globalThis.localStorage.setItem(
      LAST_OPENED_KEY,
      JSON.stringify({ surface: { kind: 'fixture', id: 'removed_fixture' } }),
    );

    clearDraft();

    expect(storedText(blankKey)).toBeNull();
    expect(storedText(missingQuarantine)).toBeNull();
    expect(loadedSchemaId(loadDraft())).toBe('empty');
  });

  it('states a refused legacy promotion as unsaved, not a foreign conflict', async () => {
    const legacy = storedEntry({
      schemaId: 'legacy_old',
      savedAt: '2025-01-01T00:00:00.000Z',
      version: 1,
    });
    globalThis.localStorage.setItem(DRAFT_STORAGE_KEY, legacy);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('the quota is full', 'QuotaExceededError');
    });

    render(<App />);

    await waitFor(() => {
      expect(
        screen.queryByText('Changes not saved') !== null ||
          document.querySelector('[data-adopt-foreign]') !== null,
      ).toBe(true);
    });
    expect(screen.getByText('Changes not saved')).not.toBeNull();
    expect(document.querySelector('[data-adopt-foreign]')).toBeNull();
    expect(storedText(DRAFT_STORAGE_KEY)).toBe(legacy);
    expect(storedText(blankKey)).toBeNull();
  });

  it('never replaces the newer entry with the legacy document on the mount write', async () => {
    const original = storedEntry({
      schemaId: 'current_work',
      savedAt: '2025-06-01T00:00:00.000Z',
      version: 2,
    });
    globalThis.localStorage.setItem(
      DRAFT_STORAGE_KEY,
      storedEntry({ schemaId: 'legacy_old', savedAt: '2025-01-01T00:00:00.000Z', version: 1 }),
    );
    globalThis.localStorage.setItem(blankKey, original);

    render(<App />);

    // The restore opens the newer document, and its own autosave is the write under test.
    await waitFor(() => {
      const written = JSON.parse(storedText(blankKey) ?? '{}') as { readonly savedAt?: string };
      expect(written.savedAt).not.toBe('2025-06-01T00:00:00.000Z');
    });
    const written = JSON.parse(storedText(blankKey) ?? '{}') as {
      readonly document?: { readonly schemaId?: string };
    };
    expect(written.document?.schemaId).toBe('current_work');
  });
});

/** Every recovery copy the page kept, one per refused source key. */
function quarantineKeys(): readonly string[] {
  return Object.keys(globalThis.localStorage).filter((key) =>
    key.startsWith(DRAFT_QUARANTINE_PREFIX),
  );
}

describe('a refused entry', () => {
  it('is copied aside once, not once per page load', () => {
    globalThis.localStorage.setItem(DRAFT_STORAGE_KEY, '{"version":1,"document":"not a document"}');

    render(<App />);
    expect(quarantineKeys()).toHaveLength(1);
    cleanup();

    render(<App />);
    cleanup();

    render(<App />);
    expect(quarantineKeys()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Start from my saved work' })).not.toBeNull();
  });

  it('is discarded together with the copy the page kept for it', () => {
    globalThis.localStorage.setItem(DRAFT_STORAGE_KEY, '{"version":1,"document":"not a document"}');

    render(<App />);
    expect(quarantineKeys()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Discard saved work' }));

    expect(storedText(DRAFT_STORAGE_KEY)).toBeNull();
    expect(quarantineKeys()).toHaveLength(0);
    expect(document.querySelector('[data-draft-recovery]')).toBeNull();
  });

  it('does not delete a newer current entry when a stale recovery is discarded', () => {
    const key = draftKeyFor({ kind: 'blank' });
    globalThis.localStorage.setItem(key, '{not json');
    const loaded = loadDraftFor({ kind: 'blank' });
    if (loaded.kind !== 'unreadable') throw new Error('the corrupt entry was not offered');

    // Another tab replaces the refused bytes with valid work before this tab answers the offer.
    expect(replaceDraft(draftWrite('newer_work')).ok).toBe(true);
    discardRecovery(loaded.recovery);

    expect(loadedSchemaId(loadDraftFor({ kind: 'blank' }))).toBe('newer_work');
    expect(quarantineKeys()).toEqual([]);
  });

  it('does not overwrite a newer current entry from a stale legacy recovery', async () => {
    globalThis.localStorage.setItem(
      DRAFT_STORAGE_KEY,
      storedEntry({ schemaId: 'legacy_old', savedAt: '2025-01-01T00:00:00.000Z', version: 99 }),
    );
    render(<App />);

    // Another tab recovers or creates current work while this tab still shows the legacy offer.
    expect(saveDraft(draftWrite('newer_work'), undefined).ok).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Start from my saved work' }));

    expect(loadedSchemaId(loadDraftFor({ kind: 'blank' }))).toBe('newer_work');
    await waitFor(() => {
      expect(document.querySelector('[data-adopt-foreign]')).not.toBeNull();
    });
  });

  it('states a refused recovery write instead of opening a false conflict', () => {
    const legacy = storedEntry({
      schemaId: 'legacy_old',
      savedAt: '2025-01-01T00:00:00.000Z',
      version: 99,
    });
    globalThis.localStorage.setItem(DRAFT_STORAGE_KEY, legacy);
    render(<App />);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('the quota is full', 'QuotaExceededError');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Start from my saved work' }));

    expect(screen.getByText('Changes not saved')).not.toBeNull();
    expect(screen.getByText(/The original is still kept on this device/u)).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Start from my saved work' })).not.toBeNull();
    expect(document.querySelector('[data-adopt-foreign]')).toBeNull();
    expect(storedText(DRAFT_STORAGE_KEY)).toBe(legacy);
  });
});

/** One write for the blank surface, with no copied text recorded yet. */
function draftWrite(schemaId: string): DraftSnapshot {
  return {
    surface: { kind: 'blank' },
    document: blankDocument(schemaId),
    locale: 'en',
    tab: 'fields',
    dirty: true,
    published: undefined,
    machineRecords: [],
  };
}

/** One copied row: the debt the publish gate counts until a person or the host decides it. */
const copiedRow: MachineTextRecord = {
  messageKey: 'field.f_note',
  locale: 'es',
  text: 'Note',
  recordedBy: 'studio@demo',
  recordedAt: '2025-06-01T00:00:00.000Z',
  source: 'copied-from-default',
};

/** The identity a session holds after reading one of these writes. */
function heldWork(draft: DraftSnapshot): string {
  return draftIdentity(canonicalHash(draft.document), draft.machineRecords, draft.published);
}

describe('two sessions on one surface', () => {
  const blankKey = draftKeyFor({ kind: 'blank' });
  const first = draftWrite('first_session');
  const second = draftWrite('second_session');

  it('writes while the entry holds the work this session read or wrote', () => {
    // No entry existed when this session opened, so its first write creates one.
    expect(saveDraft(first, undefined).ok).toBe(true);
    const held = heldWork(first);
    expect(saveDraft(first, held).ok).toBe(true);
    // The same work saved again states another clock and another open tab, not another author's
    // draft, so this session may still write over it.
    expect(saveDraft(first, held).ok).toBe(true);
  });

  it('lets a second fresh session save the work both sessions opened', () => {
    expect(saveDraft(first, undefined).ok).toBe(true);

    // Both sessions read an empty surface before either wrote. The first session's mount write
    // must not make the identical work in the second session look like somebody else's.
    expect(saveDraft(first, undefined)).toEqual({ ok: true });
  });

  it('refuses a write over a document this session has never seen', () => {
    expect(saveDraft(first, undefined).ok).toBe(true);

    expect(saveDraft(second, heldWork(second))).toEqual({
      ok: false,
      reason: 'conflict',
    });
    expect(loadedSchemaId(loadDraftFor({ kind: 'blank' }))).toBe('first_session');
    expect(storedText(blankKey)).toContain('first_session');
  });

  it('refuses a stale session write that would drop another session’s publish record', () => {
    expect(saveDraft(first, undefined).ok).toBe(true);
    const published: DraftSnapshot = {
      ...first,
      dirty: false,
      published: {
        document: first.document,
        baseline: { schemaVersion: 1, fields: ['f_note'] },
        state: {
          draftHash: canonicalHash(first.document),
          edition: 1,
          behaviorHash: 'behaviour-proof',
        },
      },
    };
    expect(saveDraft(published, heldWork(first)).ok).toBe(true);

    // This session opened the same document before the other one published it. Its edit may be
    // good work, but writing it with no publish record would silently erase the other's.
    expect(saveDraft(second, heldWork(first))).toEqual({ ok: false, reason: 'conflict' });
    const loaded = loadDraftFor({ kind: 'blank' });
    expect(loaded.kind === 'restored' ? loaded.draft.published : undefined).toEqual(
      published.published,
    );
  });

  it('refuses a write that keeps the document but drops the copied text', () => {
    const withDebt: DraftSnapshot = { ...first, machineRecords: [copiedRow] };
    expect(saveDraft(withDebt, undefined).ok).toBe(true);

    // The second session opened this document before the copy, so it holds the identical document
    // and no rows. Saving it would state a copied sentence as settled when neither a replacement
    // nor a waiver happened, which is the debt the publish gate exists to keep.
    expect(saveDraft(first, heldWork(first))).toEqual({ ok: false, reason: 'conflict' });
    const loaded = loadDraftFor({ kind: 'blank' });
    expect(loaded.kind === 'restored' ? loaded.draft.machineRecords : []).toEqual([copiedRow]);
  });

  it('keeps a conflict explicit when the local document converges with the foreign document', () => {
    expect(saveDraft(first, undefined).ok).toBe(true);
    expect(replaceDraft(second).ok).toBe(true);

    expect(saveDraft(second, heldWork(first))).toEqual({
      ok: false,
      reason: 'conflict',
    });
    expect(loadedSchemaId(loadDraftFor({ kind: 'blank' }))).toBe('second_session');
  });

  it('does not mistake an unreadable entry for an empty surface', () => {
    const unreadable = '{not json';
    globalThis.localStorage.setItem(blankKey, unreadable);

    expect(saveDraft(first, undefined)).toEqual({ ok: false, reason: 'conflict' });
    expect(storedText(blankKey)).toBe(unreadable);
  });

  it('writes over the other document when the author chooses it', () => {
    expect(saveDraft(first, undefined).ok).toBe(true);

    expect(replaceDraft(second).ok).toBe(true);
    expect(loadedSchemaId(loadDraftFor({ kind: 'blank' }))).toBe('second_session');
  });
});

/** The entry's own text with one sentence replaced, as another tab would have written it. */
function foreignEntryText(text: string): string {
  const key = draftKeys()[0];
  if (key === undefined) throw new Error('this session stored nothing');
  const parsed = JSON.parse(storedText(key) ?? '{}') as {
    savedAt: string;
    document: { messages: Record<string, Record<string, string>> };
  };
  const messageKey = Object.keys(parsed.document.messages)[0];
  if (messageKey === undefined) throw new Error('the draft declares no message key');
  parsed.document.messages[messageKey] = {
    ...(parsed.document.messages[messageKey] ?? {}),
    en: text,
  };
  parsed.savedAt = new Date(Date.now() + 1_000).toISOString();
  return JSON.stringify(parsed);
}

/** Another tab's write of `text`, delivered the way the browser delivers it: a storage event. */
function foreignWrite(text: string): void {
  const key = draftKeys()[0];
  if (key === undefined) throw new Error('this session stored nothing');
  globalThis.localStorage.setItem(key, text);
  act(() => {
    window.dispatchEvent(
      new StorageEvent('storage', { key, newValue: text, storageArea: globalThis.localStorage }),
    );
  });
}

/** The entry as another tab would write the same document with one copied row added. */
function withCopiedRow(): string {
  return JSON.stringify({
    ...(storedDraft() ?? {}),
    savedAt: new Date(Date.now() + 1_000).toISOString(),
    machineRecords: [copiedRow],
  });
}

describe('a draft another session wrote', () => {
  it('stops writing and states the conflict instead of overwriting it', async () => {
    render(<App />);
    openTemplate();
    await editSourceText('My version');
    await waitFor(() => {
      expect(storedText(draftKeys()[0] ?? '')).toContain('My version');
    });

    const foreign = foreignEntryText('Written from the other tab');
    foreignWrite(foreign);

    expect(document.querySelector('[data-adopt-foreign]')).not.toBeNull();
    expect(document.querySelector('[data-keep-mine]')).not.toBeNull();
    expect(screen.getByText(/saved from another tab/u)).not.toBeNull();
    // The author's own text is still the one on screen.
    openTab('Source');
    expect(sourceEditorText()).toContain('My version');

    // An edit now schedules this session's write. It must not land on the other session's work.
    await editSourceText('My version, again');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(storedText(draftKeys()[0] ?? '')).toBe(foreign);
    expect(document.querySelector('[data-adopt-foreign]')).not.toBeNull();
  }, 20_000);

  it('keeps this session’s draft when the author chooses it', async () => {
    render(<App />);
    openTemplate();
    await editSourceText('My version');
    await waitFor(() => {
      expect(storedText(draftKeys()[0] ?? '')).toContain('My version');
    });
    foreignWrite(foreignEntryText('Written from the other tab'));

    fireEvent.click(document.querySelector('[data-keep-mine]') as Element);

    await waitFor(() => {
      expect(storedText(draftKeys()[0] ?? '')).toContain('My version');
    });
    expect(document.querySelector('[data-adopt-foreign]')).toBeNull();
    expect(document.querySelector('[data-keep-mine]')).toBeNull();
  }, 20_000);

  it('reopens the other draft when the author chooses it', async () => {
    render(<App />);
    openTemplate();
    await editSourceText('My version');
    await waitFor(() => {
      expect(storedText(draftKeys()[0] ?? '')).toContain('My version');
    });
    foreignWrite(foreignEntryText('Written from the other tab'));

    fireEvent.click(document.querySelector('[data-adopt-foreign]') as Element);

    await waitFor(() => {
      expect(sourceEditorText()).toContain('Written from the other tab');
    });
    expect(document.querySelector('[data-adopt-foreign]')).toBeNull();
  }, 20_000);

  it('treats another window saving the same work as the same work', async () => {
    render(<App />);
    openTemplate();
    await editSourceText('My version');
    await waitFor(() => {
      expect(storedText(draftKeys()[0] ?? '')).toContain('My version');
    });

    // A second tab that restored this draft and saved it again states its own clock and tab.
    foreignWrite(foreignEntryText('My version'));

    expect(document.querySelector('[data-adopt-foreign]')).toBeNull();
    // The entry moved, but not the document: this session's next edit still lands.
    await editSourceText('My version, again');
    await waitFor(() => {
      expect(storedText(draftKeys()[0] ?? '')).toContain('My version, again');
    });
  }, 20_000);

  it('treats another tab keeping the document but not the copied text as a conflict', async () => {
    // An older release wrote the `es` sentences by copying the default's own words and zeroing the
    // count. This build opens that entry with its document and no recorded debt, which is the
    // session the missing half of the identity let replace the rows a newer tab recorded.
    globalThis.localStorage.setItem(
      draftKeyFor({ kind: 'blank' }),
      JSON.stringify({
        version: 2,
        savedAt: '2025-01-01T00:00:00.000Z',
        surface: { kind: 'blank' },
        document: {
          ...blankDocument('debt'),
          locales: ['en', 'es'],
          messages: { 'field.f_note': { en: 'Note', es: 'Note' } },
        },
        locale: 'en',
        tab: 'translations',
        dirty: true,
      }),
    );

    render(<App />);
    expect(document.querySelector('[data-gallery]')).toBeNull();
    expect(copiedCount()).toBe(0);

    // The other tab holds the same document and copied the English into `es`, so its entry differs
    // only by the row that states the debt.
    const withDebt = withCopiedRow();
    foreignWrite(withDebt);

    expect(document.querySelector('[data-adopt-foreign]')).not.toBeNull();
    expect(screen.getByText(/saved from another tab/u)).not.toBeNull();

    // An edit schedules this session's write. It must not replace the other tab's rows with the
    // empty ledger this session opened with.
    await editSourceText('My version');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(storedText(draftKeyFor({ kind: 'blank' }))).toBe(withDebt);

    // A reload opens the other tab's work, so the debt and the gate that refuses it survive.
    cleanup();
    render(<App />);
    openTab('Translations');
    expect(copiedCount()).toBe(1);
    openTab('Publish');
    expect(machineRow()).toBe('fail');
  }, 20_000);

  it('keeps writing after another tab saves this session’s pending document', () => {
    vi.useFakeTimers();
    try {
      const autosave = (schemaId: string): AutosaveSnapshot => {
        const draft = draftWrite(schemaId);
        return { ...draft, draftIdentity: heldWork(draft) };
      };
      const initial = autosave('initial');
      const pending = autosave('pending');
      const next = autosave('next');
      const key = draftKeyFor({ kind: 'blank' });
      expect(replaceDraft(initial).ok).toBe(true);
      const { rerender } = renderHook(
        (snapshot: AutosaveSnapshot) => useDraftAutosave(snapshot, true),
        { initialProps: initial },
      );
      rerender(pending);

      // The other tab writes exactly what this tab has not autosaved yet. That is not a conflict,
      // and it becomes the document this session has seen for the next edit.
      act(() => {
        expect(replaceDraft(pending).ok).toBe(true);
        window.dispatchEvent(
          new StorageEvent('storage', {
            key,
            newValue: storedText(key),
            storageArea: globalThis.localStorage,
          }),
        );
      });
      rerender(next);
      act(() => {
        vi.advanceTimersByTime(DRAFT_AUTOSAVE_DELAY_MS);
      });

      expect(loadedSchemaId(loadDraftFor({ kind: 'blank' }))).toBe('next');
    } finally {
      vi.useRealTimers();
    }
  });

  it('releases its storage listener when the editor unmounts', () => {
    const registered = new Set<unknown>();
    const released = new Set<unknown>();
    vi.spyOn(globalThis, 'addEventListener').mockImplementation(() => undefined);
    vi.spyOn(globalThis, 'removeEventListener').mockImplementation(() => undefined);
    render(<App />);
    openTemplate();
    for (const [type, handler] of vi.mocked(globalThis.addEventListener).mock.calls) {
      if (type === 'storage') registered.add(handler);
    }
    expect(registered.size).toBeGreaterThan(0);

    cleanup();

    for (const [type, handler] of vi.mocked(globalThis.removeEventListener).mock.calls) {
      if (type === 'storage') released.add(handler);
    }
    expect([...registered].filter((handler) => !released.has(handler))).toEqual([]);
  });

  it('transitions explicitly when the conflicting foreign draft disappears before adoption', async () => {
    render(<App />);
    openTemplate();
    await editSourceText('My version');
    await waitFor(() => {
      expect(storedText(draftKeys()[0] ?? '')).toContain('My version');
    });

    const key = draftKeys()[0];
    if (key === undefined) throw new Error('expected a stored draft key');
    foreignWrite(foreignEntryText('Written from the other tab'));
    expect(document.querySelector('[data-adopt-foreign]')).not.toBeNull();
    expect(document.querySelector('[data-keep-mine]')).not.toBeNull();

    // The other tab discards the entry before the author clicks "Load the other draft".
    globalThis.localStorage.removeItem(key);
    fireEvent.click(document.querySelector('[data-adopt-foreign]') as Element);

    // The dead "Load the other draft" button disappears and an explicit notice takes its place.
    expect(document.querySelector('[data-adopt-foreign]')).toBeNull();
    expect(document.querySelector('[data-foreign-gone]')).not.toBeNull();
    expect(document.querySelector('[data-keep-mine]')).not.toBeNull();

    // Subsequent edits do not revive the dead load button while storage stays empty.
    await editSourceText('My version, edited while foreign is gone');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(document.querySelector('[data-adopt-foreign]')).toBeNull();
    expect(document.querySelector('[data-foreign-gone]')).not.toBeNull();
    expect(storedText(key)).toBeNull();

    // Choosing "Keep my changes" saves this session's draft and clears the banner.
    fireEvent.click(document.querySelector('[data-keep-mine]') as Element);
    await waitFor(() => {
      expect(storedText(key)).toContain('My version, edited while foreign is gone');
    });
    expect(document.querySelector('[data-foreign-gone]')).toBeNull();
    expect(document.querySelector('[data-keep-mine]')).toBeNull();
  }, 20_000);

  it('quarantines unreadable bytes before overwriting when the author chooses to keep changes', async () => {
    render(<App />);
    openTemplate();
    await editSourceText('My readable version');
    await waitFor(() => {
      expect(storedText(draftKeys()[0] ?? '')).toContain('My readable version');
    });

    const key = draftKeys()[0];
    if (key === undefined) throw new Error('expected a stored draft key');
    const unreadable = '{"version":99,"document":"future-format"}';
    foreignWrite(unreadable);

    expect(document.querySelector('[data-adopt-foreign]')).not.toBeNull();
    expect(document.querySelector('[data-keep-mine]')).not.toBeNull();

    fireEvent.click(document.querySelector('[data-keep-mine]') as Element);

    await waitFor(() => {
      expect(storedText(key)).toContain('My readable version');
    });
    // The unreadable bytes were preserved in quarantine before the slot was overwritten.
    expect(storedText(`${DRAFT_QUARANTINE_PREFIX}${key}`)).toBe(unreadable);
    expect(document.querySelector('[data-adopt-foreign]')).toBeNull();
    expect(document.querySelector('[data-keep-mine]')).toBeNull();
  }, 20_000);
});

describe('durable draft identity across baseline upgrades', () => {
  it('hashes only durable publish facts and ignores derived baseline shape changes', () => {
    const document_ = blankDocument('upgrade_identity');
    const docHash = canonicalHash(document_);
    const oldBaselinePublished = {
      document: document_,
      baseline: { schemaVersion: 1, fields: ['f_note'] },
      state: { draftHash: docHash, edition: 1, behaviorHash: 'behaviour-v1' },
    };
    const upgradedBaselinePublished = {
      document: document_,
      baseline: { schemaVersion: 1, fields: ['f_note', 'f_derived'], rules: ['r_compiled'] },
      state: { draftHash: docHash, edition: 1, behaviorHash: 'behaviour-v1' },
    };

    expect(draftIdentity(docHash, [], oldBaselinePublished)).toBe(
      draftIdentity(docHash, [], upgradedBaselinePublished),
    );
    // Changing any durable publish fact (document, edition or behaviorHash) still changes identity.
    expect(draftIdentity(docHash, [], oldBaselinePublished)).not.toBe(
      draftIdentity(docHash, [], {
        ...oldBaselinePublished,
        state: { ...oldBaselinePublished.state, edition: 2 },
      }),
    );
    expect(draftIdentity(docHash, [], oldBaselinePublished)).not.toBe(
      draftIdentity(docHash, [], {
        ...oldBaselinePublished,
        state: { ...oldBaselinePublished.state, behaviorHash: 'behaviour-v2' },
      }),
    );
    expect(draftIdentity(docHash, [], oldBaselinePublished)).not.toBe(
      draftIdentity(docHash, [], {
        ...oldBaselinePublished,
        document: blankDocument('other_published_doc'),
      }),
    );
    expect(draftIdentity(docHash, [], oldBaselinePublished)).not.toBe(
      draftIdentity(docHash, [], undefined),
    );
  });

  it('restores a published draft across a baseline-format upgrade without self-conflicting', async () => {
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
      const stored = storedDraft();
      expect(stored?.['dirty']).toBe(false);
      expect(stored?.['published']).toBeDefined();
    });
    const key = draftKeys()[0];
    if (key === undefined) throw new Error('expected a persisted published draft');
    const raw = storedText(key);
    if (raw === null) throw new Error('expected raw persisted bytes');
    first.unmount();
    cleanup();

    // Simulate an older release whose derived `baseline` lacked `rules` and carried a different
    // derived field list, while the durable document, edition and behaviorHash stayed the same.
    const parsed = JSON.parse(raw) as {
      savedAt: string;
      published: {
        document: AuthoringDocument;
        baseline: { schemaVersion: number; fields: string[]; rules?: string[] };
        state: { draftHash: string; edition: number; behaviorHash: string };
      };
    };
    const originalSavedAt = '2025-01-01T00:00:00.000Z';
    parsed.savedAt = originalSavedAt;
    parsed.published.baseline = {
      schemaVersion: parsed.published.baseline.schemaVersion,
      fields: ['f_score'],
    };
    globalThis.localStorage.setItem(key, JSON.stringify(parsed));

    render(<App />);
    expect(document.querySelector('[data-published-edition]')).not.toBeNull();
    expect(document.querySelector('[data-dirty]')?.getAttribute('data-dirty')).toBe('false');

    // Autosave lands cleanly on the restored draft without raising a self-conflict banner.
    await waitFor(() => {
      const upgraded = JSON.parse(storedText(key) ?? '{}') as {
        readonly savedAt?: string;
        readonly published?: { readonly baseline?: { readonly rules?: readonly string[] } };
      };
      expect(upgraded.savedAt).not.toBe(originalSavedAt);
      expect(Array.isArray(upgraded.published?.baseline?.rules)).toBe(true);
    });
    expect(document.querySelector('[data-adopt-foreign]')).toBeNull();
    expect(document.querySelector('[data-foreign-gone]')).toBeNull();
  }, 20_000);
});

describe('replaceDraft quarantines unreadable bytes', () => {
  const blankKey = draftKeyFor({ kind: 'blank' });
  const quarantineKey = `${DRAFT_QUARANTINE_PREFIX}${blankKey}`;

  it.each([
    ['malformed JSON', '{not json'],
    [
      'unknown payload version',
      storedEntry({ schemaId: 'future_work', savedAt: '2026-01-01T00:00:00.000Z', version: 99 }),
    ],
  ] as const)('copies %s to quarantine before overwriting', (_label, unreadable) => {
    globalThis.localStorage.setItem(blankKey, unreadable);

    expect(replaceDraft(draftWrite('kept_work'))).toEqual({ ok: true });
    expect(storedText(quarantineKey)).toBe(unreadable);
    expect(loadedSchemaId(loadDraftFor({ kind: 'blank' }))).toBe('kept_work');
  });

  it.each(['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'])(
    'refuses to overwrite unreadable bytes if quarantining fails with %s',
    (name) => {
      const unreadable = '{not json';
      globalThis.localStorage.setItem(blankKey, unreadable);
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('the quota is full', name);
      });

      expect(replaceDraft(draftWrite('kept_work'))).toEqual({ ok: false, reason: 'quota' });
      expect(storedText(blankKey)).toBe(unreadable);
      expect(storedText(quarantineKey)).toBeNull();
    },
  );
});

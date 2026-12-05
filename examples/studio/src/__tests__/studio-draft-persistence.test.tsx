// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudioCopyContext, studioCopy } from '../copy.js';
import {
  DraftPersistenceBanner,
  DraftRecoveryBanners,
  adoptForeignDraft,
  promoteRecoveredDraft,
  readBootDraft,
  useDraftEditorPersistence,
} from '../studio/draft-persistence.js';
import type { ForeignDraftAdoption } from '../studio/draft-persistence.js';
import {
  DRAFT_AUTOSAVE_DELAY_MS,
  DRAFT_QUARANTINE_PREFIX,
  DRAFT_STORAGE_KEY,
  draftKeyFor,
  loadDraftFor,
  replaceDraft,
} from '../studio/draft-storage.js';
import type { DraftRecovery, DraftSurface } from '../studio/draft-storage.js';
import { buildDraft } from '../studio/publish.js';

/**
 * Focused behavioral coverage for the extracted `draft-persistence` module: boot reading,
 * recovery promotion, foreign-draft adoption (including the explicit gone transition), editor
 * persistence hook coordination, and status/recovery banners.
 */

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  globalThis.localStorage.clear();
});

function sampleDocument(schemaId: string): AuthoringDocument {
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

function writeStoredDraft(input: {
  readonly surface: DraftSurface;
  readonly schemaId: string;
  readonly version?: number;
  readonly key?: string;
}): void {
  const key = input.key ?? draftKeyFor(input.surface);
  globalThis.localStorage.setItem(
    key,
    JSON.stringify({
      version: input.version ?? 2,
      savedAt: '2026-02-01T12:00:00.000Z',
      surface: input.surface,
      document: sampleDocument(input.schemaId),
      locale: 'en',
      tab: 'fields',
      dirty: true,
      machineRecords: [],
    }),
  );
}

describe('draft-persistence transitions', () => {
  it('reads empty, known, unknown-surface and unreadable boot states', () => {
    const knowsBlank = (surface: DraftSurface): boolean => surface.kind === 'blank';
    expect(readBootDraft(knowsBlank)).toEqual({ opened: undefined, recovery: undefined });

    writeStoredDraft({ surface: { kind: 'blank' }, schemaId: 'known_doc' });
    const known = readBootDraft(knowsBlank);
    expect(known.opened?.kind).toBe('restored');
    expect(known.recovery).toBeUndefined();

    globalThis.localStorage.clear();
    writeStoredDraft({
      surface: { kind: 'template', id: 'retired_template' },
      schemaId: 'retired_doc',
    });
    const unknownSurface = readBootDraft(knowsBlank);
    expect(unknownSurface.opened).toBeUndefined();
    expect(unknownSurface.recovery?.reason).toBe('unknown-surface');

    globalThis.localStorage.clear();
    globalThis.localStorage.setItem(draftKeyFor({ kind: 'blank' }), '{corrupt');
    const unreadable = readBootDraft(knowsBlank);
    expect(unreadable.opened).toBeUndefined();
    expect(unreadable.recovery?.reason).toBe('malformed');
  });

  it('reports adopted, unreadable and gone outcomes from adoptForeignDraft', () => {
    const surface: DraftSurface = { kind: 'blank' };
    expect(adoptForeignDraft(surface)).toEqual({ kind: 'gone' });

    writeStoredDraft({ surface, schemaId: 'foreign_doc' });
    const adopted = adoptForeignDraft(surface);
    expect(adopted.kind).toBe('adopted');
    if (adopted.kind === 'adopted') {
      expect(adopted.draft.document.schemaId).toBe('foreign_doc');
    }

    globalThis.localStorage.setItem(draftKeyFor(surface), '{corrupt');
    const unreadable = adoptForeignDraft(surface);
    expect(unreadable.kind).toBe('unreadable');
  });

  it('promotes valid recoveries and surfaces malformed or quota-refused outcomes', () => {
    const surface: DraftSurface = { kind: 'blank' };
    const knowsBlank = (candidate: DraftSurface): boolean => candidate.kind === 'blank';

    // Valid future-version payload under the surface key promotes cleanly.
    writeStoredDraft({ surface, schemaId: 'future_doc', version: 99 });
    const boot = readBootDraft(knowsBlank);
    if (boot.recovery === undefined) throw new Error('expected a recovery offer');

    const promoted = promoteRecoveredDraft(boot.recovery, knowsBlank);
    expect(promoted.kind).toBe('recovered');
    const reloaded = loadDraftFor(surface);
    expect(reloaded.kind === 'restored' ? reloaded.draft.document.schemaId : undefined).toBe(
      'future_doc',
    );

    // Unknown surface is rejected as malformed without touching storage.
    const retiredSurface: DraftSurface = { kind: 'template', id: 'gone' };
    writeStoredDraft({ surface: retiredSurface, schemaId: 'retired_doc', version: 99 });
    const retiredRecovery: DraftRecovery = {
      reason: 'unknown-version',
      sourceKey: draftKeyFor(retiredSurface),
      quarantineKey: `${DRAFT_QUARANTINE_PREFIX}${draftKeyFor(retiredSurface)}`,
      surface: retiredSurface,
      savedAt: '2026-02-01T12:00:00.000Z',
    };
    expect(promoteRecoveredDraft(retiredRecovery, knowsBlank).kind).toBe('malformed');

    // Quota refusal while promoting leaves the legacy entry untouched and reports save-failed.
    globalThis.localStorage.clear();
    writeStoredDraft({ surface, schemaId: 'legacy_future', version: 99, key: DRAFT_STORAGE_KEY });
    const legacyBoot = readBootDraft(knowsBlank);
    if (legacyBoot.recovery === undefined) throw new Error('expected a legacy recovery offer');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota exceeded', 'QuotaExceededError');
    });
    expect(promoteRecoveredDraft(legacyBoot.recovery, knowsBlank)).toEqual({
      kind: 'save-failed',
    });
  });
});

describe('useDraftEditorPersistence', () => {
  it('enters foreign-gone when adopting an empty slot and recovers when keepMine writes', () => {
    vi.useFakeTimers();
    const surface: DraftSurface = { kind: 'blank' };
    const document_ = sampleDocument('editor_hook');
    const built = buildDraft(document_);
    if (!built.ok) throw new Error('sample document failed to build');

    const documentHash = canonicalHash(document_);
    expect(
      replaceDraft({
        surface,
        document: document_,
        locale: 'en',
        tab: 'fields',
        dirty: false,
        published: {
          document: document_,
          baseline: { schemaVersion: 1, fields: [] },
          state: { draftHash: documentHash, edition: 1, behaviorHash: 'beh-1' },
        },
        machineRecords: [],
      }).ok,
    ).toBe(true);

    const onAdoptForeign = vi.fn<() => ForeignDraftAdoption>(() => ({ kind: 'gone' }));
    const { result } = renderHook(() =>
      useDraftEditorPersistence({
        surface,
        document: document_,
        documentHash,
        locale: 'en',
        tab: 'fields',
        dirty: false,
        hostPublished: { schema: built.schema, document: document_ },
        publishedBehaviorHash: 'beh-1',
        machineRecords: [],
        initialEntryExists: true,
        onAdoptForeign,
      }),
    );

    // Autosave across the upgraded baseline succeeds without a self-conflict.
    act(() => {
      vi.advanceTimersByTime(DRAFT_AUTOSAVE_DELAY_MS);
    });
    expect(result.current.state).toEqual({ kind: 'saved' });

    // Trigger conflict via a foreign storage event, then remove the entry and attempt adoption.
    act(() => {
      globalThis.localStorage.setItem(draftKeyFor(surface), '{unreadable');
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: draftKeyFor(surface),
          newValue: '{unreadable',
          storageArea: globalThis.localStorage,
        }),
      );
    });
    expect(result.current.state).toEqual({ kind: 'conflict' });

    globalThis.localStorage.removeItem(draftKeyFor(surface));
    act(() => {
      result.current.adoptForeign();
    });
    expect(onAdoptForeign).toHaveBeenCalledTimes(1);
    expect(result.current.state).toEqual({ kind: 'foreign-gone' });

    // Advancing the debounce timer while storage stays empty keeps the explicit foreign-gone state.
    act(() => {
      vi.advanceTimersByTime(DRAFT_AUTOSAVE_DELAY_MS);
    });
    expect(result.current.state).toEqual({ kind: 'foreign-gone' });

    // Keeping local changes saves the draft and clears the banner back to saved.
    act(() => {
      result.current.keepMine();
    });
    expect(result.current.state).toEqual({ kind: 'saved' });
    expect(loadDraftFor(surface).kind).toBe('restored');
  });
});

describe('DraftPersistenceBanner and DraftRecoveryBanners', () => {
  it('renders exhaustive status, conflict, foreign-gone and unsaved banners with accessible roles', () => {
    const onAdopt = vi.fn<() => void>();
    const onKeep = vi.fn<() => void>();
    const copy = studioCopy('en');

    const { rerender, container } = render(
      <StudioCopyContext.Provider value={copy}>
        <DraftPersistenceBanner
          state={{ kind: 'saved' }}
          onAdoptForeign={onAdopt}
          onKeepMine={onKeep}
        />
      </StudioCopyContext.Provider>,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <StudioCopyContext.Provider value={copy}>
        <DraftPersistenceBanner
          state={{ kind: 'conflict' }}
          onAdoptForeign={onAdopt}
          onKeepMine={onKeep}
        />
      </StudioCopyContext.Provider>,
    );
    expect(screen.getByRole('status')).not.toBeNull();
    fireEvent.click(container.querySelector('[data-adopt-foreign]') as Element);
    fireEvent.click(container.querySelector('[data-keep-mine]') as Element);
    expect(onAdopt).toHaveBeenCalledTimes(1);
    expect(onKeep).toHaveBeenCalledTimes(1);

    rerender(
      <StudioCopyContext.Provider value={copy}>
        <DraftPersistenceBanner
          state={{ kind: 'foreign-gone' }}
          onAdoptForeign={onAdopt}
          onKeepMine={onKeep}
        />
      </StudioCopyContext.Provider>,
    );
    expect(screen.getByRole('status')).not.toBeNull();
    expect(container.querySelector('[data-adopt-foreign]')).toBeNull();
    expect(container.querySelector('[data-foreign-gone]')).not.toBeNull();
    fireEvent.click(container.querySelector('[data-keep-mine]') as Element);
    expect(onKeep).toHaveBeenCalledTimes(2);

    rerender(
      <StudioCopyContext.Provider value={copy}>
        <DraftPersistenceBanner
          state={{ kind: 'unsaved', reason: 'quota' }}
          onAdoptForeign={onAdopt}
          onKeepMine={onKeep}
        />
      </StudioCopyContext.Provider>,
    );
    expect(screen.getByRole('alert')).not.toBeNull();
    expect(screen.getByText(copy.persistence.saveFailed)).not.toBeNull();
  });

  it('renders recovery, recovery-save-failed and restored banners and wires actions', () => {
    const onRecover = vi.fn<() => void>();
    const onDiscard = vi.fn<() => void>();
    const copy = studioCopy('en');

    const recovery: DraftRecovery = {
      reason: 'unknown-version',
      sourceKey: DRAFT_STORAGE_KEY,
      quarantineKey: `${DRAFT_QUARANTINE_PREFIX}${DRAFT_STORAGE_KEY}`,
      surface: { kind: 'blank' },
      savedAt: '2026-02-01T12:00:00.000Z',
    };

    const { container } = render(
      <StudioCopyContext.Provider value={copy}>
        <DraftRecoveryBanners
          recovery={recovery}
          recoverySaveFailed
          restored={{
            savedAt: '2026-02-01T12:00:00.000Z',
            surface: { kind: 'blank' },
            document: sampleDocument('restored_doc'),
            locale: 'en',
            tab: 'fields',
            dirty: true,
            published: undefined,
            machineRecords: [],
          }}
          hasOpenSurface
          locale="en"
          onStartFromRecovery={onRecover}
          onDiscard={onDiscard}
        />
      </StudioCopyContext.Provider>,
    );

    expect(container.querySelector('[data-draft-recovery]')?.getAttribute('role')).toBe('alert');
    expect(container.querySelector('[data-restored-draft]')?.getAttribute('role')).toBe('status');
    expect(screen.getByText(copy.persistence.recoverySaveFailed)).not.toBeNull();

    fireEvent.click(container.querySelector('[data-recover-draft]') as Element);
    fireEvent.click(container.querySelector('[data-discard-recovery]') as Element);
    fireEvent.click(container.querySelector('[data-discard-draft]') as Element);
    expect(onRecover).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(2);
  });
});

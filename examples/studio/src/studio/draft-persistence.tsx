import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { assertNever, canonicalHash } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useCallback, useMemo } from 'react';
import { useStudioCopy } from '../copy.js';
import { Button } from '../ui/Button.js';
import { InlineNote } from '../ui/InlineNote.js';
import {
  draftIdentity,
  draftKeyFor,
  loadDraft,
  loadDraftFor,
  quarantineSurface,
  recoverDraft,
  rememberSurface,
  replaceDraft,
  savedAtClock,
  useDraftAutosave,
} from './draft-storage.js';
import type {
  DraftRecovery,
  DraftSaveState,
  DraftSurface,
  EditorTab,
  StoredDraft,
  StoredPublished,
  StoredPublishState,
} from './draft-storage.js';
import type { MachineTextRecord } from './machine-text.js';
import { publishedBaseline } from './publish.js';

/**
 * Draft persistence orchestration, recovery transitions, conflict resolution and status banners.
 *
 * The low-level storage codec lives in `draft-storage.ts`; this module owns the editor-facing
 * lifecycle on top of it: booting from storage, promoting a quarantined recovery entry, adopting a
 * foreign tab's draft (including the explicit transition when that foreign entry is already gone),
 * deriving the durable snapshot identity for autosave, and painting the status/recovery banners.
 */

/**
 * What a fresh open put in front of the editor.
 *
 * A restored session and a blank document are mutually exclusive, so one union replaces two
 * independent state slices: the document the editor starts from is either the restored draft's own
 * document or the blank the gallery minted, never a third copy.
 */
export type OpenedDraft =
  | {
      readonly kind: 'restored';
      readonly draft: StoredDraft;
      readonly entryExisted: boolean;
    }
  | { readonly kind: 'blank'; readonly document: AuthoringDocument };

/** What the first read of persisted storage found, and whether the page must offer recovery. */
export interface BootDraft {
  readonly opened: OpenedDraft | undefined;
  readonly recovery: DraftRecovery | undefined;
}

/** A compiled published revision held by the active editing session. */
export interface PublishedRevision {
  readonly schema: CompiledSchema;
  readonly document: AuthoringDocument;
}

/** Outcome of trying to load the draft another session wrote for the current surface. */
export type ForeignDraftAdoption =
  | { readonly kind: 'adopted'; readonly draft: StoredDraft; readonly entryExisted: boolean }
  | { readonly kind: 'unreadable'; readonly recovery: DraftRecovery }
  | { readonly kind: 'gone' };

/** Outcome of promoting a quarantined recovery entry into an active draft session. */
export type RecoveryPromotionOutcome =
  | { readonly kind: 'recovered'; readonly draft: StoredDraft }
  | { readonly kind: 'malformed'; readonly recovery: DraftRecovery }
  | { readonly kind: 'save-failed' };

/**
 * Reads the persisted draft at boot, or quarantines bytes whose surface this build no longer ships.
 *
 * A renamed template must not restore into an editor whose title copy has no entry, so an unknown
 * surface takes the same quarantine-and-recovery path as a corrupt or future payload.
 */
export function readBootDraft(
  knowsSurface: (surface: DraftSurface) => boolean,
  storage?: Storage,
): BootDraft {
  const loaded = loadDraft(storage);
  switch (loaded.kind) {
    case 'empty':
      return { opened: undefined, recovery: undefined };
    case 'unreadable':
      return { opened: undefined, recovery: loaded.recovery };
    case 'restored':
      if (knowsSurface(loaded.draft.surface)) {
        return {
          opened: {
            kind: 'restored',
            draft: loaded.draft,
            entryExisted: loaded.entryExisted,
          },
          recovery: undefined,
        };
      }
      return {
        opened: undefined,
        recovery: quarantineSurface(loaded.draft.surface, storage) ?? undefined,
      };
    default:
      return assertNever(loaded);
  }
}

/**
 * Reads the current stored draft for `surface` so the author can adopt another tab's work.
 *
 * Returns an explicit `{ kind: 'gone' }` variant when the foreign entry has since been removed,
 * allowing the editor to clear the dead "Load the other draft" button and explain what happened.
 */
export function adoptForeignDraft(surface: DraftSurface, storage?: Storage): ForeignDraftAdoption {
  const loaded = loadDraftFor(surface, storage);
  switch (loaded.kind) {
    case 'restored':
      return { kind: 'adopted', draft: loaded.draft, entryExisted: loaded.entryExisted };
    case 'unreadable':
      return { kind: 'unreadable', recovery: loaded.recovery };
    case 'empty':
      return { kind: 'gone' };
    default:
      return assertNever(loaded);
  }
}

/**
 * Validates and promotes a quarantined recovery entry so the author can resume editing it.
 *
 * Starting from refused bytes is the author's explicit choice to continue them in the current
 * format. When the refusal came from the surface's own key (or a legacy key whose current surface
 * slot is still empty), the recovered draft is written in the current format before opening so
 * guarded autosave does not immediately report a second conflict against the refused bytes. If a
 * legacy offer is stale because another tab created a current entry, that current entry is left
 * intact so guarded autosave reports the real conflict instead.
 */
export function promoteRecoveredDraft(
  recovery: DraftRecovery,
  knowsSurface: (surface: DraftSurface) => boolean,
  storage?: Storage,
): RecoveryPromotionOutcome {
  const draft = recoverDraft(recovery, storage);
  if (draft === undefined || !knowsSurface(draft.surface)) {
    return { kind: 'malformed', recovery: { ...recovery, reason: 'malformed' } };
  }
  if (
    recovery.sourceKey === draftKeyFor(draft.surface) ||
    loadDraftFor(draft.surface, storage).kind === 'empty'
  ) {
    const promoted = replaceDraft(
      {
        surface: draft.surface,
        document: draft.document,
        locale: draft.locale,
        tab: draft.tab,
        dirty: draft.dirty,
        published: draft.published,
        machineRecords: draft.machineRecords,
      },
      storage,
    );
    if (!promoted.ok) {
      return { kind: 'save-failed' };
    }
  }
  rememberSurface(draft.surface, storage);
  return { kind: 'recovered', draft };
}

/** Everything one editing session supplies to coordinate autosave and conflict recovery. */
export interface DraftEditorPersistenceInput {
  readonly surface: DraftSurface;
  readonly document: AuthoringDocument;
  readonly documentHash: string;
  readonly locale: string;
  readonly tab: EditorTab;
  readonly dirty: boolean;
  readonly hostPublished: PublishedRevision | undefined;
  readonly publishedBehaviorHash: string | undefined;
  readonly machineRecords: readonly MachineTextRecord[];
  readonly initialEntryExists: boolean;
  readonly onAdoptForeign: (surface: DraftSurface) => ForeignDraftAdoption;
}

/** The autosave state, derived publish identity, and author conflict-resolution actions. */
export interface DraftEditorPersistence {
  readonly state: DraftSaveState;
  readonly publishIdentity: StoredPublishState | undefined;
  readonly storedPublished: StoredPublished | undefined;
  readonly adoptForeign: () => void;
  readonly keepMine: () => void;
}

/**
 * Coordinates durable draft autosave, conflict detection, and explicit conflict recovery for one
 * `DraftEditor` session.
 */
export function useDraftEditorPersistence(
  input: DraftEditorPersistenceInput,
): DraftEditorPersistence {
  const {
    surface,
    document,
    documentHash,
    locale,
    tab,
    dirty,
    hostPublished,
    publishedBehaviorHash,
    machineRecords,
    initialEntryExists,
    onAdoptForeign,
  } = input;

  // The published revision as the entry stores it: the authored document, the baseline its build
  // produced, and the identity the panel shows. Persisting the artifact itself would store a build
  // output twice; a reload rebuilds it from the same bytes.
  const publishIdentity = useMemo<StoredPublishState | undefined>(() => {
    if (hostPublished === undefined || publishedBehaviorHash === undefined) return undefined;
    return {
      draftHash: canonicalHash(hostPublished.document),
      edition: hostPublished.document.schemaVersion,
      behaviorHash: publishedBehaviorHash,
    };
  }, [hostPublished, publishedBehaviorHash]);

  const storedPublished = useMemo<StoredPublished | undefined>(() => {
    if (hostPublished === undefined || publishIdentity === undefined) return undefined;
    return {
      document: hostPublished.document,
      baseline: publishedBaseline(hostPublished.schema),
      state: publishIdentity,
    };
  }, [hostPublished, publishIdentity]);

  // The identity the store coordinates on: the document, the debt the gate reads and the durable
  // publish facts — never the clock, open tab, ledger provenance, or derived compiler baseline.
  const snapshotIdentity = useMemo(
    () => draftIdentity(documentHash, machineRecords, storedPublished),
    [documentHash, machineRecords, storedPublished],
  );

  const { state, overwrite, markForeignGone } = useDraftAutosave(
    {
      surface,
      document,
      locale,
      tab,
      dirty,
      published: storedPublished,
      machineRecords,
      draftIdentity: snapshotIdentity,
    },
    initialEntryExists,
  );

  const adoptForeign = useCallback((): void => {
    const outcome = onAdoptForeign(surface);
    if (outcome.kind === 'gone') {
      markForeignGone();
    }
  }, [onAdoptForeign, surface, markForeignGone]);

  return {
    state,
    publishIdentity,
    storedPublished,
    adoptForeign,
    keepMine: overwrite,
  };
}

/**
 * The editor's autosave status, conflict, foreign-work-gone and save-failure banner.
 *
 * Exhaustive over `DraftSaveState` so every failure or conflict state renders explicit guidance
 * and only actionable controls.
 */
export function DraftPersistenceBanner(props: {
  readonly state: DraftSaveState;
  readonly onAdoptForeign: () => void;
  readonly onKeepMine: () => void;
}): ReactElement | null {
  const copy = useStudioCopy();
  switch (props.state.kind) {
    case 'saved':
      return null;
    case 'conflict':
      return (
        <InlineNote tone="warn" className="studio-banner" title={copy.persistence.conflictTitle}>
          <span>{copy.persistence.conflictBody}</span>
          <span className="studio-banner__actions">
            <Button data-adopt-foreign="" onClick={props.onAdoptForeign}>
              {copy.persistence.conflictLoad}
            </Button>
            <Button data-keep-mine="" onClick={props.onKeepMine}>
              {copy.persistence.conflictKeep}
            </Button>
          </span>
        </InlineNote>
      );
    case 'foreign-gone':
      return (
        <InlineNote tone="warn" className="studio-banner" title={copy.persistence.foreignGoneTitle}>
          <span data-foreign-gone="">{copy.persistence.foreignGoneBody}</span>
          <span className="studio-banner__actions">
            <Button data-keep-mine="" onClick={props.onKeepMine}>
              {copy.persistence.conflictKeep}
            </Button>
          </span>
        </InlineNote>
      );
    case 'unsaved':
      return (
        <InlineNote tone="error" className="studio-banner" title={copy.persistence.saveFailedTitle}>
          {copy.persistence.saveFailed}
        </InlineNote>
      );
    default:
      return assertNever(props.state);
  }
}

/**
 * The top-level recovery, recovery-save-failure and restored-session banners above the workspace.
 */
export function DraftRecoveryBanners(props: {
  readonly recovery: DraftRecovery | undefined;
  readonly recoverySaveFailed: boolean;
  readonly restored: StoredDraft | undefined;
  readonly hasOpenSurface: boolean;
  readonly locale: string;
  readonly onStartFromRecovery: () => void;
  readonly onDiscard: () => void;
}): ReactElement {
  const copy = useStudioCopy();
  return (
    <>
      {props.recovery !== undefined ? (
        <div className="studio-restored" role="alert" data-draft-recovery="">
          <p>{copy.persistence.recoveryKept}</p>
          <Button variant="ghost" data-recover-draft="" onClick={props.onStartFromRecovery}>
            {copy.persistence.recover}
          </Button>
          <Button variant="ghost" data-discard-recovery="" onClick={props.onDiscard}>
            {copy.persistence.forgetRecovery}
          </Button>
        </div>
      ) : null}
      {props.recoverySaveFailed ? (
        <InlineNote tone="error" className="studio-banner" title={copy.persistence.saveFailedTitle}>
          {copy.persistence.recoverySaveFailed}
        </InlineNote>
      ) : null}
      {props.restored !== undefined && props.hasOpenSurface ? (
        <div className="studio-restored" role="status" data-restored-draft="">
          <p>
            {props.restored.dirty
              ? copy.persistence.restoredWork(savedAtClock(props.restored.savedAt, props.locale))
              : copy.persistence.restoredForm(savedAtClock(props.restored.savedAt, props.locale))}
          </p>
          <Button variant="ghost" data-discard-draft="" onClick={props.onDiscard}>
            {copy.persistence.discard}
          </Button>
        </div>
      ) : null}
    </>
  );
}

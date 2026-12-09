import { authoringRefusal, createAuthoringStore } from '@azx-pbc/axiom-builder';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringRefusal,
  AuthoringState,
  AuthoringStore,
  AuthoringStoreOptions,
  DispatchContext,
  DispatchOutcome,
  HistoryOutcome,
  HistoryStep,
  PublishedBaseline,
} from '@azx-pbc/axiom-builder';

/**
 * One editing session over the builder's store: the store's whole surface, plus the one intent
 * the command union does not state — replacing the draft with a document the source editor read.
 *
 * The builder has no replace command on purpose: every other edit is a command whose refusal
 * names one member, and a wholesale write would bypass the published-declaration guard the store
 * derives per dispatch. A source paste is nevertheless an author intent, so the session states it
 * as a *history boundary*: the store in front becomes one state behind, a fresh store opens over
 * the pasted document, and one undo returns to the exact cursor the author left, redo included.
 * Nothing is spliced: the pasted document came through `readDocument`, and every later edit is a
 * dispatch like any other.
 */

/** What a replacement did, or the reason the session declined to open the document. */
export type ReplaceOutcome =
  | { readonly ok: true; readonly state: AuthoringState }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/** The authoring session the studio renders: an authoring store with source replacement and baseline switching. */
export interface DraftSession extends AuthoringStore {
  /**
   * Opens `document` as the new draft, leaving the previous one one undo step behind.
   *
   * A document older than the edition the host published is refused rather than opened: a draft
   * continues the edition it states, and an edition only moves forward.
   */
  replace(document: AuthoringDocument): ReplaceOutcome;
  /**
   * Updates the published baseline enforced on subsequent dispatches and replacements without
   * discarding the active draft or its undo history.
   */
  setPublished(published: PublishedBaseline | undefined): void;
  /**
   * The refusal the latest dispatch or replacement stated, or `undefined` when no unanswered
   * refusal stands against the draft at the cursor.
   *
   * A refused dispatch or replacement records its refusal here and notifies subscribers, so a
   * host banner read from this callback needs no copy of its own. A successful dispatch, a
   * successful replacement, and an undo or redo that moves the cursor clear it, so the banner
   * never names a refusal for a state the author already left. An undo or redo that moves
   * nothing leaves it standing: the draft it names is still the draft at the cursor.
   *
   * A function property rather than a method, for the reason `AuthoringStore.getState` is: it is
   * a `useSyncExternalStore` snapshot getter, so a binding hands React the reference itself and
   * the reference must carry no receiver.
   */
  readonly refusal: () => AuthoringRefusal | undefined;
}

/** The refusal a source replacement earns when it moves behind the published edition. */
function editionRefusal(
  published: PublishedBaseline,
  document: AuthoringDocument,
): AuthoringRefusal {
  return authoringRefusal(
    'STALE_EDITION',
    '$.schemaVersion',
    `this document states \`schemaVersion\` ${String(document.schemaVersion)} and the published edition is ${String(published.schemaVersion)}; a draft is opened at or after the edition it continues`,
  );
}

/** The session's state: the store's document, with the cursor widened over the store boundaries. */
interface Flags {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

/**
 * A fresh store over one document, opened with the host's published baseline.
 *
 * The builder refuses a baseline whose edition is ahead of the draft, which a replacement can
 * reach from a document the author pasted; `replace` checks that before it calls here so the
 * author reads a refusal instead of a constructor exception.
 */
function open(
  document: AuthoringDocument,
  published: PublishedBaseline | undefined,
): AuthoringStore {
  return createAuthoringStore(document, published === undefined ? {} : { published });
}

/** What the studio supplies once, when it opens a session. */
export interface DraftSessionOptions extends AuthoringStoreOptions {
  /** The identity every dispatch is attributed to; the studio's demo operator by default. */
  readonly actor?: string;
  /** The host's clock, in the store's own spelling; the system clock by default. */
  readonly now?: () => string;
}

/** One store retained behind or ahead of the active cursor. */
interface StackedStore {
  readonly store: AuthoringStore;
  /**
   * True when this boundary was created by switching `published` rather than by `replace`.
   * Both sides of a seam boundary hold the same document at the join point, so crossing it steps
   * once inside the destination store instead of stopping on the same document twice.
   */
  readonly seam: boolean;
}

/** Whether two published baselines carry the same edition, fields, and rules. */
function sameBaseline(
  left: PublishedBaseline | undefined,
  right: PublishedBaseline | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  if (left.schemaVersion !== right.schemaVersion) return false;
  if (left.fields.length !== right.fields.length) return false;
  if (left.fields.some((id, index) => id !== right.fields[index])) return false;
  const leftRules = left.rules ?? [];
  const rightRules = right.rules ?? [];
  if (leftRules.length !== rightRules.length) return false;
  return leftRules.every((id, index) => id === rightRules[index]);
}

/**
 * One editing session.
 *
 * Stores behind the cursor are retained as they were, cursor included, so undoing a replacement
 * lands on the state the author was looking at rather than on a reconstructed one. Stores ahead
 * of the cursor are retained for the same reason; any dispatch at the cursor discards them, which
 * is the builder's own rule for its redo tail.
 *
 * The store is pure and knows no user or clock, so this host supplies both: every dispatch is
 * attributed to `actor` at `now()`, and a caller that states its own `DispatchContext` keeps it.
 * The wrapper is not a pass-through — `replace` is the one intent the command union does not
 * state, and `history` joins the trails of the stores a replacement moved across.
 */
export function openSession(
  document: AuthoringDocument,
  options: DraftSessionOptions = {},
): DraftSession {
  let currentPublished: PublishedBaseline | undefined = options.published;
  const actor = options.actor ?? 'studio@demo';
  const now = options.now ?? (() => new Date().toISOString());
  const baselines = new WeakMap<AuthoringStore, PublishedBaseline | undefined>();
  const openWith = (
    doc: AuthoringDocument,
    baseline: PublishedBaseline | undefined,
  ): AuthoringStore => {
    const store = open(doc, baseline);
    baselines.set(store, baseline);
    return store;
  };
  let active = openWith(document, currentPublished);
  const behind: StackedStore[] = [];
  const ahead: StackedStore[] = [];
  // The refusal a banner read from `refusal()` shows. A refused dispatch or replacement sets
  // it; a successful dispatch, a successful replacement, and a cursor move clear it.
  let lastRefusal: AuthoringRefusal | undefined;
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  /** The release function of the one store currently in front. */
  let releaseActive: () => void = active.subscribe(notify);

  const unlisten = (): void => {
    releaseActive();
  };

  const listen = (store: AuthoringStore): void => {
    releaseActive = store.subscribe(notify);
  };

  const flags = (): Flags => ({
    canUndo: active.canUndo() || behind.some((entry) => !entry.seam || entry.store.canUndo()),
    canRedo: active.canRedo() || ahead.some((entry) => !entry.seam || entry.store.canRedo()),
  });

  let cached:
    | {
        readonly store: AuthoringStore;
        readonly state: AuthoringState;
        readonly flags: Flags;
        readonly value: AuthoringState;
      }
    | undefined;

  const snapshot = (): AuthoringState => {
    const state = active.getState();
    const next = flags();
    if (
      cached !== undefined &&
      cached.store === active &&
      cached.state === state &&
      cached.flags.canUndo === next.canUndo &&
      cached.flags.canRedo === next.canRedo
    ) {
      return cached.value;
    }
    const value: AuthoringState = {
      document: state.document,
      diagnostics: state.diagnostics,
      canUndo: next.canUndo,
      canRedo: next.canRedo,
    };
    cached = { store: active, state, flags: next, value };
    return value;
  };

  const swap = (next: AuthoringStore): void => {
    unlisten();
    active = next;
    listen(active);
    notify();
  };

  const dispatchBatch = (
    commands: readonly AuthoringCommand[],
    context?: DispatchContext,
  ): DispatchOutcome => {
    if (commands.length === 0) {
      return {
        ok: true,
        state: snapshot(),
        effects: { coalesced: false, clamped: [], truncated: false },
      };
    }
    const dispatchContext = context ?? { actor, at: now() };
    if (!sameBaseline(baselines.get(active), currentPublished)) {
      const currentDoc = active.getState().document;
      if (
        currentPublished !== undefined &&
        currentPublished.schemaVersion > currentDoc.schemaVersion
      ) {
        const refusal = editionRefusal(currentPublished, currentDoc);
        lastRefusal = refusal;
        notify();
        return { ok: false, refusal };
      }
      const candidate = openWith(currentDoc, currentPublished);
      const before = candidate.getState();
      const outcome = candidate.dispatchAll(commands, dispatchContext);
      if (!outcome.ok) {
        lastRefusal = outcome.refusal;
        notify();
        return outcome;
      }
      const hadRefusal = lastRefusal !== undefined;
      lastRefusal = undefined;
      const moved = outcome.state !== before;
      if (!moved) {
        if (hadRefusal) notify();
        return { ok: true, state: snapshot(), effects: outcome.effects };
      }
      if (active.canUndo()) behind.push({ store: active, seam: true });
      ahead.length = 0;
      swap(candidate);
      return { ok: true, state: snapshot(), effects: outcome.effects };
    }
    const before = active.getState();
    const outcome = active.dispatchAll(commands, dispatchContext);
    if (!outcome.ok) {
      // The store refused without touching its own state, so its own notification never
      // fires: this separate one is what re-renders a banner subscribed to the session.
      lastRefusal = outcome.refusal;
      notify();
      return outcome;
    }
    const hadRefusal = lastRefusal !== undefined;
    lastRefusal = undefined;
    // A dispatch that moves the cursor is the end of the redo tail, exactly as it is inside one
    // store. A content-neutral command leaves both tails alone. A store boundary the author
    // undid past is part of that tail, so dropping it is a second snapshot change the store's
    // own notification did not carry.
    const moved = outcome.state !== before;
    const hadTail = moved && ahead.length > 0;
    if (moved) ahead.length = 0;
    if (hadTail || hadRefusal) notify();
    return { ok: true, state: snapshot(), effects: outcome.effects };
  };

  return {
    getState: snapshot,
    history(): readonly HistoryStep[] {
      // The stores behind the cursor each retain their own trail; the active store's is the one
      // that reaches this state. Concatenating oldest first is the trail a reviewer reads, and a
      // source replacement is the one boundary that starts a new trail rather than appending a
      // step: the paste has no command to name.
      return [...behind.flatMap((entry) => entry.store.history()), ...active.history()];
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setPublished(next: PublishedBaseline | undefined): void {
      currentPublished = next;
    },
    dispatch(command: AuthoringCommand, context?: DispatchContext): DispatchOutcome {
      return dispatchBatch([command], context);
    },
    dispatchAll(commands: readonly AuthoringCommand[], context?: DispatchContext): DispatchOutcome {
      return dispatchBatch(commands, context);
    },
    undo(): HistoryOutcome {
      if (active.canUndo()) {
        const moved = active.undo();
        if (!moved.ok) return moved;
        // The store already notified its own move; this second notification carries the
        // refusal the move dismissed, which the store never knew about.
        lastRefusal = undefined;
        notify();
        return { ok: true, state: snapshot() };
      }
      while (behind.length > 0) {
        const entry = behind.pop();
        if (entry === undefined) break;
        if (entry.seam) {
          if (!entry.store.canUndo()) continue;
          const moved = entry.store.undo();
          if (!moved.ok) continue;
          if (active.canRedo()) ahead.push({ store: active, seam: true });
          lastRefusal = undefined;
          swap(entry.store);
          return { ok: true, state: snapshot() };
        }
        lastRefusal = undefined;
        ahead.push({ store: active, seam: false });
        swap(entry.store);
        // The returned state is the session's, not the store's: the cursor is widened over the
        // boundary it just crossed, so the redo flag belongs to the stack behind this store.
        return { ok: true, state: snapshot() };
      }
      return { ok: false, reason: 'nothing_to_undo' };
    },
    redo(): HistoryOutcome {
      if (active.canRedo()) {
        const moved = active.redo();
        if (!moved.ok) return moved;
        lastRefusal = undefined;
        notify();
        return { ok: true, state: snapshot() };
      }
      while (ahead.length > 0) {
        const entry = ahead.pop();
        if (entry === undefined) break;
        if (entry.seam) {
          if (!entry.store.canRedo()) continue;
          const moved = entry.store.redo();
          if (!moved.ok) continue;
          if (active.canUndo()) behind.push({ store: active, seam: true });
          lastRefusal = undefined;
          swap(entry.store);
          return { ok: true, state: snapshot() };
        }
        lastRefusal = undefined;
        behind.push({ store: active, seam: false });
        swap(entry.store);
        return { ok: true, state: snapshot() };
      }
      return { ok: false, reason: 'nothing_to_redo' };
    },
    canUndo(): boolean {
      return flags().canUndo;
    },
    canRedo(): boolean {
      return flags().canRedo;
    },
    seal(): void {
      active.seal();
    },
    replace(document: AuthoringDocument): ReplaceOutcome {
      if (
        currentPublished !== undefined &&
        currentPublished.schemaVersion > document.schemaVersion
      ) {
        const refusal = editionRefusal(currentPublished, document);
        lastRefusal = refusal;
        notify();
        return { ok: false, refusal };
      }
      // Applying the draft that is already open is not an edit. Reopening a store over equal
      // bytes would mint a second artifact identity for the same document, and the preview's
      // provider refuses a different artifact without a remount, a remount nothing asked for.
      if (canonicalHash(document) === canonicalHash(active.getState().document)) {
        return { ok: true, state: snapshot() };
      }
      lastRefusal = undefined;
      const next = openWith(document, currentPublished);
      behind.push({ store: active, seam: false });
      ahead.length = 0;
      swap(next);
      return { ok: true, state: snapshot() };
    },
    refusal: () => lastRefusal,
  };
}

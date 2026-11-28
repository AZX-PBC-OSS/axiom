import { AuthoringError } from '../schema/document.js';
import type { AuthoringDocument } from '../schema/document.js';
import type { AuthoringCommand } from './commands.js';
import { coalesceKeyOf, parseCommand } from './commands.js';
import { applyCommand } from './apply.js';
import type { ClampedField } from './apply.js';
import { checkCandidate, initialDiagnostics } from './candidate.js';
import { holdPreviewArtifact } from '../preview/held.js';
import type { AuthoringState, AuthoringHistory, HistoryRefusal, HistoryStep } from './history.js';
import {
  commitHistory,
  createHistory,
  historyState,
  historySteps,
  redoHistory,
  sealHistory,
  shareDiagnostics,
  undoHistory,
} from './history.js';
import type { PublishedBaseline, PublishedDeclarations } from './published.js';
import { publishedDeclarations } from './published.js';
import { notifyAll } from './notify.js';
import type { AuthoringRefusal } from './refusals.js';
import { describeCommand } from './steps.js';

/**
 * The headless authoring store.
 *
 * It is the whole editing surface of a builder UI, and it has no opinion about the UI: no React,
 * no DOM, no clock, no randomness. `getState` and `subscribe` are the
 * `useSyncExternalStore`-compatible pair, so a React binding subscribes without the store
 * depending on React; a Vue, Svelte or plain-DOM binding uses the same two methods. The snapshot
 * states the history position beside the document, so one subscription renders Undo and Redo.
 *
 * Editing is a command dispatch. A dispatch either commits exactly one undo step (with the
 * candidate checked against the compiler's own predicates and the diagnostics it still reports
 * attached to the new state) or refuses and leaves the document and the history untouched, by
 * identity. A command that restates the document is not a third outcome: it succeeds without a
 * step, returning the snapshot the host already holds. A change the store accepted is one an
 * author can undo, and a change it declined is one nothing happened to.
 */

/** What a caller supplies once, when the store opens. */
export interface AuthoringStoreOptions {
  /**
   * The version the host published, so its declarations are immutable here. Absent means the
   * document has never been published and every declaration is still the author's to change.
   *
   * The draft must state that edition or a later one: an older draft is a host handing the store
   * the wrong document, and `setSchemaVersion` is the command that advances the edition.
   */
  readonly published?: PublishedBaseline;
}
/** What a committed dispatch did beyond the command's own intent. */
export interface DispatchEffects {
  /** Whether the step merged into the one before it (consecutive text edits of one message). */
  readonly coalesced: boolean;
  /** Every field whose `colSpan` a group's narrower column count had to reduce. */
  readonly clamped: readonly ClampedField[];
  /**
   * Whether this commit was the one that dropped the oldest retained state.
   *
   * The undo chain is bounded by `HISTORY_LIMIT` steps, so a long enough run of edits eventually
   * forgets where the draft started. A host that says "undo to the beginning" reads this to know
   * when that beginning is no longer the document it opened.
   */
  readonly truncated: boolean;
}

/** The outcome of one dispatch. */
export type DispatchOutcome =
  | {
      readonly ok: true;
      readonly state: AuthoringState;
      readonly effects: DispatchEffects;
    }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/**
 * What the host attributes one dispatch to.
 *
 * The store reads no clock and knows no user: `actor` and `at` are the caller's facts, recorded
 * verbatim on the step the history retains. A host that omits them gets a trail of changes that
 * says what moved but not who moved it.
 */
export interface DispatchContext {
  /** The identity the host attributes the change to. */
  readonly actor?: string;
  /** The host's clock reading for the change, in the host's own spelling. */
  readonly at?: string;
}

/** Why an undo or redo moved nothing. */
export type { HistoryRefusal };

/** The outcome of an undo or redo. */
export type HistoryOutcome =
  | { readonly ok: true; readonly state: AuthoringState }
  | { readonly ok: false; readonly reason: HistoryRefusal };

/** The store's whole surface. */
export interface AuthoringStore {
  /**
   * The current state: the document, the diagnostics a compile of it reports, and the history
   * position.
   *
   * The object is rebuilt only when the document or the cursor moves and is returned by identity
   * otherwise, so `useSyncExternalStore(store.subscribe, store.getState)` renders the draft and
   * whether undo and redo are available from one snapshot. A host that is not rendering can read
   * the same two flags from `canUndo()` and `canRedo()`.
   */
  getState(): AuthoringState;
  /**
   * Applies one command, or refuses it without touching the document or the history.
   *
   * The command is parsed here too, so a host that holds a form state or a stored draft can call
   * `parseCommand` first and decide what to show before it dispatches, or dispatch the narrowed
   * command it received. `context` is the host's attribution for the retained step; the store
   * supplies neither a clock nor an identity of its own.
   */
  dispatch(command: AuthoringCommand, context?: DispatchContext): DispatchOutcome;
  /**
   * The commands that produced the state at the cursor, oldest first, with the actor and time the
   * host supplied. A coalesced run of keystrokes is one entry.
   */
  history(): readonly HistoryStep[];
  /** Registers a listener; the returned function releases it and may be called twice. */
  subscribe(listener: () => void): () => void;
  /** Moves the cursor to the previous retained state. */
  undo(): HistoryOutcome;
  /** Moves the cursor to the next retained state. */
  redo(): HistoryOutcome;
  /** Whether a previous state is retained; the same flag `getState().canUndo` states. */
  canUndo(): boolean;
  /** Whether a state the cursor moved back over is still ahead of it; `getState().canRedo`. */
  canRedo(): boolean;
  /**
   * Ends the coalescing run at the cursor, so the next edit of the same message is a new step.
   *
   * The store coalesces consecutive `setMessageText` dispatches for one `(messageKey, locale)`,
   * which is what makes typing one field one undo step. A host that has left the field — a blur,
   * a selection change — knows the run ended even though no other command was dispatched, and
   * calls this so a second visit does not merge into the first. The document and the cursor do
   * not move.
   */
  seal(): void;
}

/**
 * Opens a store over a document.
 *
 * The starting document is the history's first node, and its diagnostics are what a compile says
 * about it. A caller that starts from `createEmptySchema` starts from an empty field list, which
 * no compile admits: that is reported as a diagnostic, and the first `addField` (or
 * `addRecordArray`) is the dispatch that makes the document compilable.
 *
 * A baseline is the host's record of what it published, so it is read rather than carried: a
 * draft that states an *older* edition than the published one is a host that handed the store the
 * wrong document, and no command can repair it (an edition only moves forward). That is a
 * programmer error at construction, refused the way `createEmptySchema` refuses its arguments.
 */
export function createAuthoringStore(
  document: AuthoringDocument,
  options: AuthoringStoreOptions = {},
): AuthoringStore {
  const published = options.published;
  if (published !== undefined && published.schemaVersion > document.schemaVersion) {
    throw new AuthoringError(
      `the published baseline states \`schemaVersion\` ${String(published.schemaVersion)} and the draft states ${String(document.schemaVersion)}; a draft is opened at or after the edition it continues, and \`setSchemaVersion\` only moves forward.`,
    );
  }
  let history: AuthoringHistory = createHistory({
    document,
    diagnostics: initialDiagnostics(document),
  });
  // The snapshot the store answers with. It is rebuilt only when the chain or the cursor moves,
  // so `getState()` returns the same object between changes and `useSyncExternalStore` compares it
  // by identity — including the history position a host renders from.
  let state: AuthoringState = historyState(history);
  const listeners = new Set<() => void>();

  const notify = (): void => {
    notifyAll(listeners);
  };

  const publishedOf = (candidate: AuthoringDocument): PublishedDeclarations =>
    publishedDeclarations(candidate, published);

  return {
    getState(): AuthoringState {
      return state;
    },
    dispatch(command: AuthoringCommand, context: DispatchContext = {}): DispatchOutcome {
      const parsed = parseCommand(command);
      if (!parsed.ok) return { ok: false, refusal: parsed.refusal };
      const previous = state;
      const current = previous.document;
      const applied = applyCommand(current, parsed.command, publishedOf(current));
      if (!applied.ok) return { ok: false, refusal: applied.refusal };
      // A command that returns the current snapshot states no edit: retain the cursor, history and
      // subscribers rather than adding an undo step that cannot change the document.
      if (applied.applied.document === current) {
        return {
          ok: true,
          state: previous,
          effects: {
            coalesced: false,
            clamped: applied.applied.clamped,
            truncated: false,
          },
        };
      }
      const checked = checkCandidate(applied.applied.document);
      if (!checked.ok) return { ok: false, refusal: checked.refusal };
      const committed = commitHistory(
        history,
        {
          document: applied.applied.document,
          // The reasons this step did not change are the objects the previous step already holds,
          // so a retained chain costs the document's delta rather than a compile's whole verdict
          // per step.
          diagnostics: shareDiagnostics(previous.diagnostics, checked.diagnostics),
        },
        coalesceKeyOf(parsed.command),
        {
          kind: parsed.command.kind,
          summary: describeCommand(parsed.command),
          ...(context.actor === undefined ? {} : { actor: context.actor }),
          ...(context.at === undefined ? {} : { at: context.at }),
        },
      );
      if (checked.artifact !== undefined) {
        holdPreviewArtifact(applied.applied.document, checked.artifact);
      }
      history = committed.history;
      state = historyState(history);
      notify();
      return {
        ok: true,
        state,
        effects: {
          coalesced: committed.coalesced,
          clamped: applied.applied.clamped,
          truncated: committed.truncated,
        },
      };
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    history(): readonly HistoryStep[] {
      return historySteps(history);
    },
    undo(): HistoryOutcome {
      const moved = undoHistory(history);
      if (moved === undefined) return { ok: false, reason: 'nothing_to_undo' };
      history = moved;
      state = historyState(history);
      notify();
      return { ok: true, state };
    },
    redo(): HistoryOutcome {
      const moved = redoHistory(history);
      if (moved === undefined) return { ok: false, reason: 'nothing_to_redo' };
      history = moved;
      state = historyState(history);
      notify();
      return { ok: true, state };
    },
    canUndo(): boolean {
      return state.canUndo;
    },
    canRedo(): boolean {
      return state.canRedo;
    },
    seal(): void {
      history = sealHistory(history);
    },
  };
}

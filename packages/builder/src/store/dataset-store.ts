import type { DatasetDiagnostic } from '@azx-pbc/axiom-compiler';
import type { AuthoredDatasetDocument } from '../schema/dataset.js';
import type { AuthoringHistory, AuthoringState, HistoryRefusal, HistoryStep } from './history.js';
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
import type { DatasetCommand } from './commands.js';
import { datasetCoalesceKeyOf, parseDatasetCommand } from './commands.js';
import { applyDatasetCommand } from './apply-dataset.js';
import { checkDatasetCandidate, initialDatasetDiagnostics } from './dataset-candidate.js';
import type { DatasetPin, DatasetPinCheck } from './dataset-pin.js';
import { checkDatasetPin } from './dataset-pin.js';
import { notifyAll } from './notify.js';
import type { AuthoringRefusal } from './refusals.js';
import type { DispatchContext } from './store.js';
import { describeDatasetCommand } from './steps.js';

/**
 * The headless dataset store.
 *
 * It is the editing surface of one table: the rows, columns, policies and effective range a Studio's
 * grid writes, with the same dispatch/undo/redo contract as the schema store and no React, DOM,
 * clock or randomness. The document is `spec/metaschema/dataset.v1.json`, the candidate gate is the
 * dataset compiler, and the undo chain is the schema store's own `history.ts` — one chain
 * implementation serves both documents.
 *
 * A dispatch either commits exactly one undo step, succeeds without a step because it restates
 * the table, or refuses and leaves the document and the chain untouched, by identity. Between the
 * two there is no state: a table the compiler would refuse is a table the store never commits, so
 * what `getState()` answers is what a build reads.
 *
 * The pin is optional and read-only here. A Studio that edits a table its schema pins supplies the
 * pin, and the state carries the answer on every commit: `pin.status !== 'match'` is the edit in
 * place the surface reports, and `publishDataset` refuses to serialise it under the pinned bytes.
 */
export interface DatasetStoreOptions {
  /** The pin the schema states, so the state reports whether its bytes still answer it. */
  readonly pin?: DatasetPin | undefined;
}

/** What the dataset store's state adds to the shared authoring state. */
export interface DatasetState extends AuthoringState<AuthoredDatasetDocument, DatasetDiagnostic> {
  /** The pin's answer for the document at the cursor, absent when the caller stated no pin. */
  readonly pin?: DatasetPinCheck;
}

/** What a committed dataset dispatch did beyond the command's own intent. */
export interface DatasetDispatchEffects {
  /** Whether the step merged into the one before it (consecutive edits of one cell). */
  readonly coalesced: boolean;
  /** Whether this commit dropped the oldest retained state (`HISTORY_LIMIT`). */
  readonly truncated: boolean;
}

/** The outcome of one dataset dispatch. */
export type DatasetDispatchOutcome =
  | {
      readonly ok: true;
      readonly state: DatasetState;
      readonly effects: DatasetDispatchEffects;
    }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/** The outcome of an undo or redo. */
export type DatasetHistoryOutcome =
  | { readonly ok: true; readonly state: DatasetState }
  | { readonly ok: false; readonly reason: HistoryRefusal };

/** The dataset store's whole surface. */
export interface DatasetStore {
  /**
   * The current state: the table, the diagnostics a compile reports, and the pin's answer.
   *
   * A function property rather than a method: a binding passes the reference itself
   * (`useSyncExternalStore(store.subscribe, store.getState)`), which is only sound when the
   * function carries no receiver.
   */
  readonly getState: () => DatasetState;
  /** Applies one command, or refuses it without touching the document or the history. */
  dispatch(command: DatasetCommand, context?: DispatchContext): DatasetDispatchOutcome;
  /** The commands that produced the state at the cursor, oldest first, with the host's attribution. */
  history(): readonly HistoryStep[];
  /**
   * Registers a listener; the returned function releases it and may be called twice.
   *
   * A function property for the same reason as `getState`: the binding hands React the reference
   * itself, never `store.subscribe(...)` through the store object.
   */
  readonly subscribe: (listener: () => void) => () => void;
  /** Moves the cursor to the previous retained state. */
  undo(): DatasetHistoryOutcome;
  /** Moves the cursor to the next retained state. */
  redo(): DatasetHistoryOutcome;
  /** Whether a previous state is retained; the same flag `getState().canUndo` states. */
  canUndo(): boolean;
  /** Whether a state the cursor moved back over is still ahead of it; `getState().canRedo`. */
  canRedo(): boolean;
  /**
   * Ends the coalescing run at the cursor, so the next edit of the same cell is a new step.
   *
   * `setDatasetCell` merges consecutive edits to one `(tableId, rowId, columnId)`, which is what
   * makes typing one cell one undo step. A host that has left the cell (a blur, a selection
   * change) knows the run ended even though no other command was dispatched, and calls this so a
   * second visit does not merge into the first. The table, the cursor and the pin do not move.
   */
  seal(): void;
}

/** The state the store answers, with the pin's answer computed for the document at the cursor. */
function datasetState(
  history: AuthoringHistory<AuthoredDatasetDocument, DatasetDiagnostic>,
  pin: DatasetPin | undefined,
): DatasetState {
  const state = historyState(history);
  return pin === undefined ? state : { ...state, pin: checkDatasetPin(pin, state.document) };
}

/**
 * Opens a dataset store over one table.
 *
 * The starting document is the chain's first node and its diagnostics are what a compile says about
 * it. A caller that starts from `createDatasetTable` starts from a draft with no columns or values,
 * which the compile reports; the first `setDatasetColumns` or `setDatasetValues` is the dispatch that
 * completes it.
 */
export function createDatasetStore(
  document: AuthoredDatasetDocument,
  options: DatasetStoreOptions = {},
): DatasetStore {
  const pin = options.pin;
  let history: AuthoringHistory<AuthoredDatasetDocument, DatasetDiagnostic> = createHistory({
    document,
    diagnostics: initialDatasetDiagnostics(document),
  });
  let state: DatasetState = datasetState(history, pin);
  const listeners = new Set<() => void>();

  const notify = (): void => {
    notifyAll(listeners);
  };

  return {
    getState(): DatasetState {
      return state;
    },
    dispatch(command: DatasetCommand, context: DispatchContext = {}): DatasetDispatchOutcome {
      const parsed = parseDatasetCommand(command);
      if (!parsed.ok) return { ok: false, refusal: parsed.refusal };
      const previous = state;
      const applied = applyDatasetCommand(previous.document, parsed.command);
      if (!applied.ok) return { ok: false, refusal: applied.refusal };
      // A command that returns the table at the cursor states no edit: retain the pin, the cursor,
      // the history and the subscribers rather than committing a step that changes no bytes.
      if (applied.document === previous.document) {
        return {
          ok: true,
          state: previous,
          effects: { coalesced: false, truncated: false },
        };
      }
      const checked = checkDatasetCandidate(applied.document);
      if (!checked.ok) return { ok: false, refusal: checked.refusal };
      const committed = commitHistory(
        history,
        {
          document: applied.document,
          diagnostics: shareDiagnostics(previous.diagnostics, []),
        },
        datasetCoalesceKeyOf(parsed.command),
        {
          kind: parsed.command.kind,
          summary: describeDatasetCommand(parsed.command),
          ...(context.actor === undefined ? {} : { actor: context.actor }),
          ...(context.at === undefined ? {} : { at: context.at }),
        },
      );
      history = committed.history;
      state = datasetState(history, pin);
      notify();
      return {
        ok: true,
        state,
        effects: { coalesced: committed.coalesced, truncated: committed.truncated },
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
    undo(): DatasetHistoryOutcome {
      const moved = undoHistory(history);
      if (moved === undefined) return { ok: false, reason: 'nothing_to_undo' };
      history = moved;
      state = datasetState(history, pin);
      notify();
      return { ok: true, state };
    },
    redo(): DatasetHistoryOutcome {
      const moved = redoHistory(history);
      if (moved === undefined) return { ok: false, reason: 'nothing_to_redo' };
      history = moved;
      state = datasetState(history, pin);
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

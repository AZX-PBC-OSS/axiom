import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import type { AuthoringDocument } from '../schema/document.js';

/**
 * The content of one authoring state: the document and the diagnostics a compile of it reports.
 *
 * The document is immutable, so a snapshot is a node in a chain of structurally shared documents
 * — an edit rebuilds the declaration it touched and shares every other subtree with the state
 * before it. There is no second "current document": the chain's head at the cursor *is* the
 * document the store returns, which is what makes a stale copy impossible.
 *
 * The two parameters are the document and the diagnostic a store holds. The schema store states
 * the defaults; the dataset store states its table and the dataset compiler's diagnostics, and
 * neither needs a second chain implementation.
 */
export interface AuthoringSnapshot<TDocument = AuthoringDocument, TDiagnostic = SchemaDiagnostic> {
  readonly document: TDocument;
  /** Every diagnostic a compile of this document reports, excluding the hard refusals. */
  readonly diagnostics: readonly TDiagnostic[];
}

/**
 * One authoring state, as a host subscribes to it: the content at the cursor, and the history
 * position that cursor states.
 *
 * The flags belong here rather than only on the store's methods because they are what a host
 * renders (`disabled={!state.canUndo}`) and a subscription has to carry them: `canUndo()` read
 * during render is a value `useSyncExternalStore` never compares, so a render attempt can observe
 * a cursor that has since moved. One snapshot answers the document and the position together.
 * Two cursor positions with the same content are still different states (undo to the document
 * the store opened re-enables redo), so the flags are part of the snapshot's identity.
 */
export interface AuthoringState<TDocument = AuthoringDocument, TDiagnostic = SchemaDiagnostic>
  extends AuthoringSnapshot<TDocument, TDiagnostic> {
  /** Whether a previous retained state exists behind the cursor. */
  readonly canUndo: boolean;
  /** Whether a retained state the cursor moved back over is still ahead of it. */
  readonly canRedo: boolean;
}

/** One retained state, with the coalescing identity of the command that produced it. */
interface HistoryNode<TDocument, TDiagnostic> {
  readonly snapshot: AuthoringSnapshot<TDocument, TDiagnostic>;
  /** The command's coalescing key, when consecutive commands with this key merge into one step. */
  readonly coalesceKey: string | undefined;
  /** What the step changed, as the host stated it; absent on the document the store opened. */
  readonly step: HistoryStep | undefined;
}

/**
 * One command the store applied, as the audit trail keeps it.
 *
 * The store is pure: it reads no clock and invents no identity, so `actor` and `at` are exactly
 * what the host stated when it dispatched. A host that supplies neither gets a step that records
 * the change and says nothing about who made it, rather than an invented attribution.
 *
 * A coalesced run of commands is one undo step and therefore one entry: the entry states the last
 * command of the run, because that is the command whose result the step's document holds.
 */
export interface HistoryStep {
  /** The command's `kind`, so a reviewer can group the trail by operation. */
  readonly kind: string;
  /** A short sentence naming what changed, from `describeCommand`. */
  readonly summary: string;
  /** The identity the host attributed the change to. */
  readonly actor?: string;
  /** The clock reading the host supplied for the change, in the host's own spelling. */
  readonly at?: string;
}

/**
 * The identity of one diagnostic's value.
 *
 * A diagnostic is plain data and immutable, so two diagnostics that serialise identically state
 * the same reason. Both lists a step compares came from the same compiler path, which is what makes
 * the serialisation a faithful identity: an unkeyed member could not be missed, and member order is
 * the construction order of one function.
 *
 * The key is remembered against the object, not recomputed per dispatch. A reason the chain has
 * held for two hundred steps is one value, and serialising it again on every step made the sharing
 * cost grow with the history it exists to keep small.
 */
const diagnosticKeys = new WeakMap<object, string>();

/** Freezes the plain data a diagnostic's cached identity covers, nested metadata included. */
function freezeDiagnosticValue(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  // Read descriptors rather than values: freezing must not evaluate a diagnostic's accessors
  // before the one serialisation whose cost this cache exists to bound.
  for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
    if ('value' in descriptor) freezeDiagnosticValue(descriptor.value);
  }
  Object.freeze(value);
}

function diagnosticKey(diagnostic: object): string {
  const held = diagnosticKeys.get(diagnostic);
  if (held !== undefined) return held;
  // A cached key is sound only while the value it read cannot move. The store exposes these
  // objects to JavaScript hosts, so enforce the immutability the identity optimisation relies on.
  freezeDiagnosticValue(diagnostic);
  const key = JSON.stringify(diagnostic);
  diagnosticKeys.set(diagnostic, key);
  return key;
}

/**
 * `next` with the objects `previous` already holds for the same diagnostic.
 *
 * A step must not retain a second copy of every reason the command did nothing to. A two-locale
 * draft reports one gap per catalogue key, so 200 steps of a 500-field form held 200 copies of
 * 1,200 diagnostics — the retention, not the documents, was the history's cost. The values are
 * immutable, so an equal diagnostic is the same reason and the previous object states it; when
 * nothing moved, the previous list is returned too, so the state's `diagnostics` keeps its identity
 * as well as its objects.
 */
export function shareDiagnostics<TDiagnostic extends object>(
  previous: readonly TDiagnostic[],
  next: readonly TDiagnostic[],
): readonly TDiagnostic[] {
  if (next.length === 0) return previous.length === 0 ? previous : next;
  if (previous.length === 0) return next;
  const held = new Map<string, TDiagnostic>();
  for (const diagnostic of previous) held.set(diagnosticKey(diagnostic), diagnostic);
  let fresh = false;
  const shared = next.map((diagnostic) => {
    const prior = held.get(diagnosticKey(diagnostic));
    if (prior === undefined) {
      fresh = true;
      return diagnostic;
    }
    return prior;
  });
  if (fresh) return shared;
  return shared.length === previous.length &&
    shared.every((entry, index) => entry === previous[index])
    ? previous
    : shared;
}

/**
 * The snapshot chain and the cursor into it.
 *
 * `nodes` is oldest-first and never mutated; a commit builds a new chain that shares the retained
 * nodes. The cursor is a position in that list, so undo and redo are cursor moves over states that
 * already exist — there are no inverse commands, and a state cannot be reconstructed differently
 * on the way back.
 */
export interface AuthoringHistory<TDocument = AuthoringDocument, TDiagnostic = SchemaDiagnostic> {
  readonly nodes: readonly HistoryNode<TDocument, TDiagnostic>[];
  readonly index: number;
}

/**
 * The number of undo steps retained. One more state than this is kept, because the oldest state
 * is the document a full undo run reaches.
 */
export const HISTORY_LIMIT = 200;

/** A fresh chain holding one state, with nothing to undo and nothing to redo. */
export function createHistory<TDocument, TDiagnostic>(
  snapshot: AuthoringSnapshot<TDocument, TDiagnostic>,
): AuthoringHistory<TDocument, TDiagnostic> {
  return { nodes: [{ snapshot, coalesceKey: undefined, step: undefined }], index: 0 };
}

/** The content at the cursor. A chain always holds at least one node. */
function historySnapshot<TDocument, TDiagnostic>(
  history: AuthoringHistory<TDocument, TDiagnostic>,
): AuthoringSnapshot<TDocument, TDiagnostic> {
  const node = history.nodes[history.index];
  if (node === undefined) throw new Error('the authoring history has no state at its cursor');
  return node.snapshot;
}

/** The state at the cursor: the node's content and the position the cursor states. */
export function historyState<TDocument, TDiagnostic>(
  history: AuthoringHistory<TDocument, TDiagnostic>,
): AuthoringState<TDocument, TDiagnostic> {
  const snapshot = historySnapshot(history);
  return {
    document: snapshot.document,
    diagnostics: snapshot.diagnostics,
    canUndo: canUndo(history),
    canRedo: canRedo(history),
  };
}

/** Why an undo or redo moved nothing. */
export type HistoryRefusal = 'nothing_to_undo' | 'nothing_to_redo';

/** Whether an undo step exists. Internal: the public answer is `AuthoringState.canUndo`. */
function canUndo<TDocument, TDiagnostic>(
  history: AuthoringHistory<TDocument, TDiagnostic>,
): boolean {
  return history.index > 0;
}

/** Whether a redo step exists. Internal: the public answer is `AuthoringState.canRedo`. */
function canRedo<TDocument, TDiagnostic>(
  history: AuthoringHistory<TDocument, TDiagnostic>,
): boolean {
  return history.index < history.nodes.length - 1;
}

/** The chain after moving the cursor back one state, or `undefined` when there is none. */
export function undoHistory<TDocument, TDiagnostic>(
  history: AuthoringHistory<TDocument, TDiagnostic>,
): AuthoringHistory<TDocument, TDiagnostic> | undefined {
  if (!canUndo(history)) return undefined;
  return { nodes: history.nodes, index: history.index - 1 };
}

/** The chain after moving the cursor forward one state, or `undefined` when there is none. */
export function redoHistory<TDocument, TDiagnostic>(
  history: AuthoringHistory<TDocument, TDiagnostic>,
): AuthoringHistory<TDocument, TDiagnostic> | undefined {
  if (!canRedo(history)) return undefined;
  return { nodes: history.nodes, index: history.index + 1 };
}

/**
 * The chain with the cursor's coalescing run closed.
 *
 * Coalescing exists so typing one message is one undo step however many keystrokes arrive. It
 * also merges two *separate* commits of the same message when nothing else was dispatched
 * between them — two visits to one field, with a selection change in between, look identical to
 * the store. A host that knows the author left the edit calls this to end the run, so the next
 * dispatch appends a step instead of replacing this one. Nothing visible moves, so the cursor and
 * the state keep their identity.
 */
export function sealHistory<TDocument, TDiagnostic>(
  history: AuthoringHistory<TDocument, TDiagnostic>,
): AuthoringHistory<TDocument, TDiagnostic> {
  const node = history.nodes[history.index];
  if (node === undefined || node.coalesceKey === undefined) return history;
  const nodes = [...history.nodes];
  nodes[history.index] = { ...node, coalesceKey: undefined };
  return { nodes, index: history.index };
}

/** What a commit did: the new chain, whether it merged into the step before it, and whether it
 * dropped the oldest state to stay inside the retained depth. */
export interface CommitResult<TDocument = unknown, TDiagnostic = unknown> {
  readonly history: AuthoringHistory<TDocument, TDiagnostic>;
  readonly coalesced: boolean;
  /**
   * Whether this commit dropped the oldest retained state.
   *
   * The chain keeps `HISTORY_LIMIT` undo steps and the state they undo to, so a commit past that
   * depth is the one that forgets where the draft started. A dispatch states the fact rather than
   * letting a full undo run land on a state the author never chose silently.
   */
  readonly truncated: boolean;
}

/**
 * The commands that produced the state at the cursor, oldest first.
 *
 * The chain before the cursor is the applied history; the states ahead of it are a redo tail of
 * commands whose result the cursor moved back over, so they are not part of what the current
 * document is made of. The node the store opened has no command and contributes no entry, but
 * once `HISTORY_LIMIT` truncation has dropped it, the oldest retained node carries a real step
 * that `canUndo` still reaches, so every node up to the cursor that states a step is reported.
 */
export function historySteps<TDocument, TDiagnostic>(
  history: AuthoringHistory<TDocument, TDiagnostic>,
): readonly HistoryStep[] {
  const steps: HistoryStep[] = [];
  for (const node of history.nodes.slice(0, history.index + 1)) {
    if (node.step !== undefined) steps.push(node.step);
  }
  return steps;
}

/**
 * The chain after committing `state`.
 *
 * A command that states no `coalesceKey`, or one that differs from the step it would merge into,
 * appends a node and drops the redo tail. A command with a matching key replaces the current node
 * in place, so typing one field's text is one undo step however many keystrokes arrive. The
 * oldest nodes are dropped once the retained undo depth exceeds `HISTORY_LIMIT`, and the result
 * says so (`truncated`).
 */
export function commitHistory<TDocument, TDiagnostic>(
  history: AuthoringHistory<TDocument, TDiagnostic>,
  snapshot: AuthoringSnapshot<TDocument, TDiagnostic>,
  coalesceKey: string | undefined,
  step: HistoryStep | undefined,
): CommitResult<TDocument, TDiagnostic> {
  const retained = history.nodes.slice(0, history.index + 1);
  const current = retained[retained.length - 1];
  if (coalesceKey !== undefined && current !== undefined && current.coalesceKey === coalesceKey) {
    const nodes = [...retained.slice(0, -1), { snapshot, coalesceKey, step }];
    return { history: { nodes, index: nodes.length - 1 }, coalesced: true, truncated: false };
  }
  const appended = [...retained, { snapshot, coalesceKey, step }];
  const truncated = appended.length > HISTORY_LIMIT + 1;
  const nodes = truncated ? appended.slice(appended.length - HISTORY_LIMIT - 1) : appended;
  return { history: { nodes, index: nodes.length - 1 }, coalesced: false, truncated };
}

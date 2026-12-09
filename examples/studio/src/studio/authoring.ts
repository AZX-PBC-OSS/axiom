import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringState,
  AuthoringStore,
  HistoryStep,
} from '@azx-pbc/axiom-builder';
import { useSyncExternalStore } from 'react';
import { openSession } from './session.js';
import type { DraftSession, DraftSessionOptions } from './session.js';

/**
 * The studio's editing session: the builder's headless store, and the one React bridge to it.
 *
 * The store already states the `useSyncExternalStore` pair (`subscribe`/`getState`) and returns
 * its state by identity, so the hook below is the whole binding — there is no second copy of the
 * document in React state and no synchronisation effect. A dispatch that refuses changes nothing,
 * so a caller renders the refusal beside the draft it left alone.
 *
 * `openDraft` answers the session rather than the bare store so the source editor can replace the
 * whole draft as one history boundary without a second store living in React state.
 */
export function openDraft(
  document: AuthoringDocument,
  options: DraftSessionOptions = {},
): DraftSession {
  return openSession(document, options);
}

/** The store's current state, re-read whenever a dispatch commits or the cursor moves. */
export function useDraft(store: AuthoringStore): AuthoringState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

/**
 * What one command handler answers.
 *
 * A command is a promise about the next document, so the handler answers with whether it kept
 * that promise and, when the edit has its own words, the one sentence the live region should say.
 * A host that announced a generic "saved" beside a specific count would speak the same edit twice;
 * carrying the sentence here lets the one announcer replace the generic line instead of adding to
 * it. A refusal states no announcement: the refusal banner owns that fact.
 */
export type CommandOutcome =
  | { readonly accepted: true; readonly announcement?: string }
  | { readonly accepted: false };

/** One command or an atomic batch of commands, with the sentence a specific edit wants announced on success. */
export type CommandHandler = (
  command: AuthoringCommand | readonly AuthoringCommand[],
  announcement?: string,
) => CommandOutcome;

function isCommandBatch(
  input: AuthoringCommand | readonly AuthoringCommand[],
): input is readonly AuthoringCommand[] {
  return Array.isArray(input);
}

/** Normalises one command or a command batch into the readonly batch shape for `dispatchAll`. */
export function toCommandBatch(
  input: AuthoringCommand | readonly AuthoringCommand[],
): readonly AuthoringCommand[] {
  return isCommandBatch(input) ? input : [input];
}

/** Whether the retained history has a step behind or ahead of the cursor. */
export interface HistoryFlags {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

/**
 * The history flags one store last answered.
 *
 * `canUndo` and `canRedo` are store methods, not members of `AuthoringState`, so a caller cannot
 * read them from the subscribed value. A snapshot must be `Object.is`-stable while nothing moved
 * and a new object when the cursor does — and the same state object can sit at two cursor
 * positions (undo to the starting document), so the flags themselves are the identity, not the
 * state they happen to describe.
 */
const lastFlags = new WeakMap<AuthoringStore, HistoryFlags>();

function historyFlags(store: AuthoringStore): HistoryFlags {
  const canUndo = store.canUndo();
  const canRedo = store.canRedo();
  const held = lastFlags.get(store);
  if (held !== undefined && held.canUndo === canUndo && held.canRedo === canRedo) return held;
  const flags: HistoryFlags = { canUndo, canRedo };
  lastFlags.set(store, flags);
  return flags;
}

/**
 * Whether the retained history has a step behind or ahead of the cursor.
 *
 * The cursor is not a member of `AuthoringState`, so this is a second subscription over the same
 * store rather than a read of the store during render: a render attempt can be discarded and a
 * concurrent one can observe the cursor after it moved, so the flags have to be the
 * subscription's snapshot rather than whatever the store answers mid-render.
 */
export function useHistory(store: AuthoringStore): HistoryFlags {
  return useSyncExternalStore(
    store.subscribe,
    () => historyFlags(store),
    () => historyFlags(store),
  );
}

/** The last trail read from one store, keyed by the facts that identify it. */
const stepSnapshots = new WeakMap<
  AuthoringStore,
  { readonly key: string; readonly steps: readonly HistoryStep[] }
>();

/**
 * The steps that produced the state at the cursor, as a stable subscription snapshot.
 *
 * `history()` builds a fresh list, and `useSyncExternalStore` requires an `Object.is`-stable value
 * while nothing changed; the cache returns the same array until a step is appended, replaced by
 * coalescing, or the cursor crosses one. The key names the facts a trail can change by, so a
 * re-read that produced the same trail does not schedule another render.
 */
function historyTrail(store: AuthoringStore): readonly HistoryStep[] {
  const steps = store.history();
  const last = steps[steps.length - 1];
  const key = [
    String(steps.length),
    last?.kind ?? '',
    last?.summary ?? '',
    last?.actor ?? '',
    last?.at ?? '',
  ].join('\u0000');
  const cached = stepSnapshots.get(store);
  if (cached !== undefined && cached.key === key) return cached.steps;
  stepSnapshots.set(store, { key, steps });
  return steps;
}

/** The commands behind the cursor, oldest first, re-read when the trail or the cursor moves. */
export function useHistorySteps(store: AuthoringStore): readonly HistoryStep[] {
  return useSyncExternalStore(
    store.subscribe,
    () => historyTrail(store),
    () => historyTrail(store),
  );
}

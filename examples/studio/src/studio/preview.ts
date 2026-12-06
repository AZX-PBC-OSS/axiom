import type { PreviewSuccess } from '@azx-pbc/axiom-builder';
import { useLayoutEffect } from 'react';
import type { DraftSession } from './session.js';

/**
 * The last preview each live session committed.
 *
 * Keyed weakly by the session on purpose. A session is created once per mount and dies with the
 * editor, so the map holds at most the one preview of each live session and nothing outlives the
 * work it describes. Keying by document would instead retain one preview for every undo snapshot
 * the authoring store holds.
 *
 * Entries are written only after React commits a render (never during render), so a discarded
 * concurrent render cannot poison the fallback a later uncompilable draft relies on.
 */
const heldPreviews = new WeakMap<DraftSession, PreviewSuccess>();

/**
 * Records the preview a committed render compiled for `session`.
 *
 * Call from an effect after commit, never during render.
 */
export function commitCompiledPreview(session: DraftSession, preview: PreviewSuccess): void {
  heldPreviews.set(session, preview);
}

/**
 * The preview the pane keeps showing when the draft stops compiling.
 *
 * Pure read: returns `preview` when the current draft compiled, or the last committed preview for
 * `session` otherwise. Never mutates `heldPreviews`, so calling this during render is safe under
 * React 19 concurrent rendering and the React Compiler.
 */
export function lastCompiledPreview(
  session: DraftSession,
  preview: PreviewSuccess | undefined,
): PreviewSuccess | undefined {
  return preview ?? heldPreviews.get(session);
}

/**
 * Retains the last committed preview for `session` across edits that stop compiling.
 *
 * Committing into the session-keyed weak cache inside `useLayoutEffect` avoids mutating external
 * state during render while also avoiding a `setState` cascade that would schedule an extra
 * re-render on every valid edit.
 */
export function useLastCompiledPreview(
  session: DraftSession,
  preview: PreviewSuccess | undefined,
): PreviewSuccess | undefined {
  useLayoutEffect(() => {
    if (preview !== undefined) commitCompiledPreview(session, preview);
  }, [session, preview]);
  return lastCompiledPreview(session, preview);
}

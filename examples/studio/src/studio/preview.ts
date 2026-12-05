import type { PreviewSuccess } from '@azx-pbc/axiom-builder';
import type { DraftSession } from './session.js';

/**
 * The last preview each live session compiled.
 *
 * Keyed weakly by the session on purpose. A session is created once per mount and dies with the
 * editor, so the map holds at most the one preview of each live session and nothing outlives the
 * work it describes. Keying by document would instead retain one preview for every undo snapshot
 * the authoring store holds.
 */
const heldPreviews = new WeakMap<DraftSession, PreviewSuccess>();

/**
 * The preview the pane keeps showing when the draft stops compiling.
 *
 * `compilePreview` refuses a structural or expression error, and the pane promises the last form
 * that did compile rather than an empty page. The preview is a pure function of a document, and a
 * document is an immutable snapshot, so the answer is held beside the render rather than in
 * component state: state would have to be written from an effect, which schedules a second render
 * of every edit the draft does compile. Keying by the session is what keeps one session's form
 * from answering for another's.
 */
export function lastCompiledPreview(
  session: DraftSession,
  preview: PreviewSuccess | undefined,
): PreviewSuccess | undefined {
  if (preview !== undefined) {
    heldPreviews.set(session, preview);
    return preview;
  }
  return heldPreviews.get(session);
}

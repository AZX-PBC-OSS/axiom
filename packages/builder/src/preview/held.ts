import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument } from '../schema/document.js';

/**
 * The artifact one committed dispatch already compiled, held for the preview of that state.
 *
 * A dispatch compiles its candidate to learn what a build would say about it. The preview of the
 * state that dispatch committed compiles the same draft again unless the artifact is kept, so a
 * keystroke plus a preview cost two compiles of one document. This is where the gate's artifact
 * is filed: keyed by the document object it read, which is the object the store hands back.
 *
 * The entry carries the exact source the compile read, not only the artifact. The preview accepts
 * it only when that source is still the document's own text and is also the single-locale source
 * the preview would compile, so a mutated draft or another locale falls back to a compile rather
 * than showing a form the draft no longer has.
 *
 * **One slot, not a map.** The hold used to be a `WeakMap` keyed by every document it saw, and
 * the undo chain retains one document per step: two hundred steps then retained two hundred
 * compiled artifacts — 0.69 MiB per step, 138 MiB at the limit, against 0.02 MiB for a control
 * that kept the same documents and no artifact. Only the most recent dispatch's state can be the
 * one previewed next, so one slot answers every reuse the chain can offer, and a second append
 * replaces it rather than filing a second entry. Re-previewing an older state compiles again,
 * which is the price of a bound that does not grow with the history.
 */

/** One artifact, with the source text the compile consumed to produce it. */
export interface HeldPreviewArtifact {
  readonly source: string;
  readonly schema: CompiledSchema;
}

/** One held artifact and the document object identity it answers for. */
export interface HeldPreviewSlot extends HeldPreviewArtifact {
  readonly document: AuthoringDocument;
}

/** The one artifact the process holds. A later dispatch replaces it, never appends to it. */
let slot: HeldPreviewSlot | undefined;

/** Files the artifact a candidate check compiled for the document it checked. */
export function holdPreviewArtifact(
  document: AuthoringDocument,
  artifact: HeldPreviewArtifact,
): void {
  slot = { document, source: artifact.source, schema: artifact.schema };
}

/** The artifact held for this exact document object, if a dispatch compiled one. */
export function heldPreviewArtifact(document: AuthoringDocument): HeldPreviewArtifact | undefined {
  return slot !== undefined && slot.document === document ? slot : undefined;
}

/** The slots the hold keeps: none before the first dispatch, then exactly the latest one. */
export function heldPreviewSlots(): readonly HeldPreviewSlot[] {
  return slot === undefined ? [] : [slot];
}

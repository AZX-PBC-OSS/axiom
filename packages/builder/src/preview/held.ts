import type { CompileSuccess } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument } from '../schema/document.js';

/**
 * The latest default compile, held for the document object and source that produced it.
 *
 * A dispatch compiles its candidate to learn what a build would say about it. Store opening and a
 * default build run the same compile, and a single-locale dataset-free preview compiles the same
 * source too. Filing the verdict here lets each later reader reuse it rather than paying for the
 * compile again.
 *
 * The entry carries the exact source the compile read, not only the artifact. A reader accepts it
 * only when that source is still the document's own text and is also the source it would compile
 * itself, so a mutated draft or another locale falls back to a compile rather than showing a form
 * the draft no longer has. The whole `CompileSuccess` travels beside the schema, so the build and
 * the store's opening diagnostics reuse the verdict rather than re-deriving the dependency graph
 * and the declared evidence a preview never states. They accept it only for a build whose options
 * a preview's compile also states (the default server tier, the compiler's own producer, no table
 * declarations), which is the only compile whose artifact it can be.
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
  /**
   * The whole strict compile the artifact came from, present whenever a strict compile produced
   * it.
   *
   * A preview states no more than `schema`, but a build and the store's opening diagnostics answer
   * with the compile's own verdict: keeping it beside the schema is what lets those two return the
   * artifact a dispatch or an earlier build already computed instead of paying for a second walk.
   * It is optional because an artifact filed without one is still an artifact to evaluate, and a
   * reader that needs the verdict must ask for it rather than assume it.
   */
  readonly result?: CompileSuccess | undefined;
}

/** One held artifact and the document object identity it answers for. */
export interface HeldPreviewSlot extends HeldPreviewArtifact {
  readonly document: AuthoringDocument;
}

/** The one artifact the process holds. A later default compile replaces it, never appends. */
let slot: HeldPreviewSlot | undefined;

/** Files the latest default compile for the document it read. */
export function holdPreviewArtifact(
  document: AuthoringDocument,
  artifact: HeldPreviewArtifact,
): void {
  slot = {
    document,
    source: artifact.source,
    schema: artifact.schema,
    ...(artifact.result === undefined ? {} : { result: artifact.result }),
  };
}

/** The artifact held for this exact document object, if the hold answers for it. */
export function heldPreviewArtifact(document: AuthoringDocument): HeldPreviewArtifact | undefined {
  return slot !== undefined && slot.document === document ? slot : undefined;
}

/**
 * The whole verdict held for this exact document object and source text, if one was filed.
 *
 * A reader of the verdict names both facts it is bound to: the object the compile read, so a
 * document the store replaced is not the one this answer belongs to, and the text it read, so an
 * object a host mutated is not either. An artifact filed without a verdict answers neither
 * question, so its reader compiles.
 */
export function heldCompile(
  document: AuthoringDocument,
  source: string,
): CompileSuccess | undefined {
  const held = heldPreviewArtifact(document);
  if (held === undefined || held.source !== source) return undefined;
  return held.result;
}

/** The slots the hold keeps: none before the first default compile, then exactly the latest one. */
export function heldPreviewSlots(): readonly HeldPreviewSlot[] {
  return slot === undefined ? [] : [slot];
}

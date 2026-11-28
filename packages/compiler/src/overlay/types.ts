import type { CompileFailure, CompileOptions, CompileSuccess } from '../compile/types.js';
import type { CompositionReport } from '@azx-pbc/axiom-runtime';

/**
 * A layered configuration is a base schema document plus an ordered set of overlays
 * (`spec/semantics/evolution-v1.md` `[EVOL-4.1.1]`).
 *
 * One overlay is a host-named layer whose `source` is restricted-JSON text holding the
 * composable members of a schema document. The layer's own `schemaVersion` is the edition the
 * artifact and the report record for it; `overlayId` is the host's name for the layer and is
 * the identity a refusal quotes, because a version alone does not say whether `tenant` or
 * `process` asked for a change.
 *
 * The shape is deliberately the document's own vocabulary rather than a second one: fields,
 * rules, messages, context roots, layout, datasets, locales and the presentation designations
 * mean exactly what they mean in a document. Two members are composition operations with no
 * authored-document meaning — `removeFields` and `renameFields` — and both are refused when
 * they name a field an earlier layer publishes (`[EVOL-4.1.2]`, `[EVOL-3.1.2]`).
 */
export interface OverlaySource {
  /** The host's name for the layer, lower-case as a document identifier. */
  readonly overlayId: string;
  /** Restricted-JSON text of the overlay's composable members. */
  readonly source: string;
}

/** Options a layered compile accepts; the base artifact is built by the same options. */
export type CompileOverlayOptions = CompileOptions;

/**
 * A compilation that can name the configuration it applied.
 *
 * `composition` is the same value the artifact carries and the evaluation report copies. It is
 * exposed here so a build step can print the version report without reading the artifact, and
 * its `overlays` list is in the order the caller supplied. It is absent exactly when no overlay
 * was applied: an empty list compiles to `compile(base, options)` byte for byte, and the artifact's
 * own `schemaVersion` already names that one-edition configuration.
 */
export interface OverlayCompileSuccess extends CompileSuccess {
  readonly composition?: CompositionReport;
}

/** A layered compile's answer: one artifact and its configuration, or every reason it stopped. */
export type OverlayCompileResult = OverlayCompileSuccess | CompileFailure;

import type { SchemaDiagnostic } from './diagnostic.js';
import { distinctDiagnostics } from './diagnostic.js';
import { metaschemaErrors, validatorDiagnostic } from './metaschema.js';
import { publishVectorDiagnostic } from './publish-vector.js';

/**
 * The closed-shape stage of a compile, on its own: every reason the document is not a document
 * the closed metaschema admits.
 *
 * `checkSchema` is the verdict an author publishes against, and it runs the whole compile —
 * expressions, messages, cross-checks. A caller that holds a document tree and no source text
 * needs the structural answer alone, because a document with an unknown member or a missing
 * required one cannot be read by the semantic walkers at all; the builder's document reader uses
 * this so a host-loaded draft is refused before it becomes an `AuthoringDocument`. The authoring
 * store's candidate gate reads the compile's own inspection instead (`inspectSchemaDocument`),
 * which reads this entry for the same stage, so it validates the source it is about to compile
 * once rather than twice.
 *
 * The returned diagnostics carry the validator's `keyword`, so a caller can tell an unknown
 * member (`unevaluatedProperties`) from a mistyped one (`type`) without reading the detail.
 */
export function closedShapeErrors(document: unknown): readonly SchemaDiagnostic[] {
  // One pasted vector is one mistake with one repair. Checked as a document it is a root
  // missing four members and carrying several it cannot admit, which buries the cause.
  const wrapper = publishVectorDiagnostic(document);
  if (wrapper !== undefined) return [wrapper];
  const errors = metaschemaErrors(document);
  if (errors.length === 0) return [];
  // One member mistake can match several `allOf` clauses; the author has one repair, so the
  // causes are reported once (`distinctDiagnostics`).
  return distinctDiagnostics(errors.map((error) => validatorDiagnostic(error, document)));
}

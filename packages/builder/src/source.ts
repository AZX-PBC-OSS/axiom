/**
 * `@azx-pbc/axiom-builder/source`: admission of authored JSON or YAML draft text.
 *
 * Reading source text reaches the compiler's YAML front door, which carries the YAML parser. It
 * stays on this deliberate subpath so a host that only opens or edits a stored document does not
 * pay for that parser on the root door. The reader itself is described in `schema/source`.
 */
export { readSourceDocument } from './schema/source.js';
export type { SourceFormat, SourceProblem, SourceRead } from './schema/source.js';

/**
 * `@azx-pbc/axiom-builder/source`: admission of authored JSON or YAML draft text.
 *
 * Reading source text reaches the compiler's YAML front door, which carries the YAML parser. It
 * stays on this deliberate subpath for hosts that only open or edit a stored document: the root
 * door statically reaches the compiler barrel and its YAML modules, which a tree-shaking browser
 * bundle can drop, but Metro/Hermes does not get that isolation. The reader itself is described
 * in `schema/source`.
 */
export { readSourceDocument } from './schema/source.js';
export type { SourceFormat, SourceProblem, SourceRead } from './schema/source.js';

/**
 * `@azx-pbc/axiom-react/copy/pt`: the Portuguese sentences every Axiom renderer states.
 *
 * A single-locale host imports this door rather than the aggregate `@azx-pbc/axiom-react/copy`,
 * so its bundle carries one language's words and mechanics. `sharedFormCopy()` returns the
 * aggregate door's own frozen singleton, so a form that reads both states one sentence.
 */
export { createMediaConstraint, sharedFormCopy, signedTimeText } from '../shared-copy/pt.js';
export type { BufferParams, RestatedBufferReason } from '../shared-copy/buffer.js';
export type { SharedFormCopy } from '../shared-copy/form-copy.js';
export type {
  MediaConstraint,
  MediaConstraintFormatters,
} from '../shared-copy/media-constraint-core.js';

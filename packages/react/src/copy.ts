/**
 * `@azx-pbc/axiom-react/copy`: the sentences every Axiom renderer states, and the locale mechanics
 * they are written with.
 *
 * A form that a browser paints and the same form on a device read the same words: a required
 * marker, a row announcement, a capture refusal, a buffered entry's refusal. Those sentences are
 * written here, once per locale, and each renderer composes its own catalogue over them, so a
 * translation belongs to one file instead of one per renderer.
 *
 * This door imports no React, no DOM and no React Native module, and the package root does not
 * re-export it: a host that loads only the bindings pays nothing for the catalogue, and a Metro
 * bundle that wants it loads exactly this module.
 *
 * This is the aggregate door: it reaches all nine languages because it answers for a tag. A host
 * that already knows its language imports `@azx-pbc/axiom-react/copy/<locale>` for one locale's
 * words and `@azx-pbc/axiom-react/copy/mechanics` for the locale-free helpers, so its bundle
 * carries one language rather than nine. The mechanics door re-exports this door's helper
 * bindings, and each locale door shares the bindings its aggregate dispatcher reaches, so a
 * sentence and its mechanics cannot disagree between them.
 *
 * A renderer supplies the two members it alone can state. `display` writes a value in the reader's
 * numeric and date marks from its own tables, and `createMediaConstraint` binds the media
 * constraint sentence to the byte and media-type tables that renderer already names types from.
 */

export { sharedFormCopy } from './shared-copy/catalogue.js';
export type { SharedFormCopy } from './shared-copy/form-copy.js';
export { COPY_LOCALES, resolveCopyLocale } from './shared-copy/locales.js';
export type { CopyLocale } from './shared-copy/locales.js';
export { createMediaConstraint } from './shared-copy/media-constraint.js';
export type { MediaConstraint, MediaConstraintFormatters } from './shared-copy/media-constraint.js';
export type { BufferParams, RestatedBufferReason } from './shared-copy/buffer.js';
// The plural and signature mechanics a renderer's own `display` port composes. They live beside
// the sentences that use them, so a readout and a sentence state one count rule and one short
// civil reading rather than two that agree by accident.
export { countForm, countedText } from './shared-copy/plural.js';
export type { PluralForms } from './shared-copy/plural.js';
export { signedTimeText } from './shared-copy/signature.js';

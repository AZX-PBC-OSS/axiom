/**
 * `@azx-pbc/axiom-react/copy/mechanics`: the locale-free half of the shared sentences.
 *
 * A single-locale host takes one sentence door and this one: the list of locales, the tag
 * resolver, the plural helpers that a catalogue's own `display` port composes, and the
 * locale-free refusal restatement helpers for percentage and quantity inputs. The module reaches
 * no locale table, so a host that states one language does not load the other eight.
 */
export { percentageReasonOf, quantityReasonOf } from '../shared-copy/buffer.js';
export type { RestatedBufferReason } from '../shared-copy/buffer.js';
export { COPY_LOCALES, resolveCopyLocale } from '../shared-copy/locales.js';
export type { CopyLocale } from '../shared-copy/locales.js';
export { countForm, countedText } from '../shared-copy/plural.js';
export type { PluralForms } from '../shared-copy/plural.js';

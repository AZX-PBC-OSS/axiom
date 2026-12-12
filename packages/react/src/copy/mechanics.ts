/**
 * `@azx-pbc/axiom-react/copy/mechanics`: the locale-free half of the shared sentences.
 *
 * A single-locale host takes one sentence door and this one: the list of locales, the tag
 * resolver, and the plural helpers that a catalogue's own `display` port composes. The module
 * reaches no locale table, so a host that states one language does not load the other eight.
 *
 * The aggregate `@azx-pbc/axiom-react/copy` door re-exports these same bindings, so a renderer
 * that reads all nine and a host that reads one cannot disagree about a count.
 */
export { COPY_LOCALES, resolveCopyLocale } from '../shared-copy/locales.js';
export type { CopyLocale } from '../shared-copy/locales.js';
export { countForm, countedText } from '../shared-copy/plural.js';
export type { PluralForms } from '../shared-copy/plural.js';

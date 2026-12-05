import type { LocaleAttributes } from '@azx-pbc/axiom-react';
import { directionOf } from '@azx-pbc/axiom-runtime';

/**
 * The `lang` and `dir` a subtree states for a locale no form provider resolves.
 *
 * `useLocaleAttributes` answers this under a `<FormProvider>`, where the artifact's own catalogue
 * decides which of the requested languages the text is really in. Two subtrees here have no
 * artifact to read: the chrome root, which is the page around every form, and the opaque preview,
 * which exists precisely because the draft has no strict build yet. Both state the language they
 * were handed and take its direction from the runtime's own map, so a Spanish or Arabic subtree is
 * not voiced and laid out as English.
 */
export function localeAttributesOf(locale: string): LocaleAttributes {
  return { lang: locale, dir: directionOf(locale) };
}

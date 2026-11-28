import type { AuthoringDocument } from '../schema/document.js';

/**
 * The locale a literal the store writes is filed under.
 *
 * An author's text is written in one locale — the document's default, or the first declared one
 * when a document names only a set. Starting a document refuses a default that is not canonical,
 * a `setMessageText` writes the locale it was given, and a minted label has to pick one, so the
 * choice is stated once here: minting, the translator's export and the preview's locale fallback
 * all read the same answer, and a document that states neither has no answer at all rather than a
 * silently invented one.
 */
export function documentTextLocale(document: AuthoringDocument): string | undefined {
  return document.defaultLocale ?? document.locales?.[0];
}

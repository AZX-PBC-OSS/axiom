import type { AuthoringDocument } from '@azx-pbc/axiom-builder';

/**
 * The catalogue lookups both bridge modules resolve an authoring surface's text through.
 *
 * A catalogue is `Record<messageKey, Record<locale, text>>` read by a key and a locale that both
 * come from outside the document, so each lookup is an own-property read: a prototype name must
 * never resolve as an entry, and a locale the entry does not state must stay absent rather than
 * fall through to whatever the prototype carries. The two bridge modules resolve the same document
 * the same way, so the reads live here once instead of in each of them.
 */

/** One catalogue entry by key, or `undefined` when the document files nothing under it. */
export function catalogueEntry(
  document: AuthoringDocument,
  key: string,
): Readonly<Record<string, string>> | undefined {
  return Object.hasOwn(document.messages, key) ? document.messages[key] : undefined;
}

/** One entry's text in `locale`, or `undefined` when it states none. */
export function textInLocale(
  entry: Readonly<Record<string, string>> | undefined,
  locale: string | undefined,
): string | undefined {
  if (entry === undefined || locale === undefined) return undefined;
  return Object.hasOwn(entry, locale) ? entry[locale] : undefined;
}

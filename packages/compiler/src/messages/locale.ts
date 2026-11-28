/**
 * The one grammar for a declared locale tag.
 *
 * A locale is written the way BCP-47 and CLDR spell it: a two- or three-letter language, then
 * an optional four-letter script and an optional two-letter or three-digit region. Case is not
 * significant to BCP-47, so the metaschema accepts any spelling and this module states the
 * canonical one — `pt-br` is admitted and then refused with `pt-BR` named, so the catalogue's
 * keys and the `locales` list can be compared as exact strings without a silent normalisation.
 *
 * The pattern text is the single source: `spec/metaschema/schema.v1.json` carries the same
 * string and a drift test fails when the two disagree.
 */
export const LOCALE_TAG_PATTERN = '^[A-Za-z]{2,3}(-[A-Za-z]{4})?(-([A-Za-z]{2}|[0-9]{3}))?$';

const LOCALE_TAG = new RegExp(LOCALE_TAG_PATTERN, 'u');

/** Whether `value` is a well-formed locale tag in any case. */
export function isLocaleTag(value: string): boolean {
  return LOCALE_TAG.test(value);
}

/** The canonical spelling of `tag`: lowercase language, title-case script, uppercase region. */
export function canonicalLocale(tag: string): string {
  const [language, ...rest] = tag.split('-');
  if (language === undefined) return tag;
  const parts = [language.toLowerCase()];
  for (const part of rest) {
    if (part.length === 4) parts.push(part[0]?.toUpperCase() + part.slice(1).toLowerCase());
    else parts.push(/^[A-Za-z]{2}$/.test(part) ? part.toUpperCase() : part);
  }
  return parts.join('-');
}

import { slugOf } from './document.js';

/**
 * A field id suggested from a label, unique among the ids already taken.
 *
 * An author types a label — in whatever language and script the form is for — and the store
 * needs an ASCII identity for it. The suggestion is deliberately mechanical: lower-case ASCII
 * letters and digits, one underscore between runs of anything else, the `f_` prefix the model
 * contract names as the field convention, and at most 64 characters so the result satisfies
 * `schema.v1.json` `identifier`. There is no transliteration table and no locale-sensitive
 * case mapping: a non-ASCII letter becomes a separator, and the author renames the field if the
 * result is not the id they want.
 *
 * The suggestion is a suggestion. `addField` takes the id the author states, and the store
 * refuses a duplicate rather than silently renaming one.
 */

/** The longest identifier the metaschema admits, `^[a-z][a-z0-9_]{0,63}$`. */
const MAX_IDENTIFIER_LENGTH = 64;

/** The field id convention, `schema.v1.json` `identifier`'s author guidance. */
const FIELD_PREFIX = 'f_';

/** The id the fallback and every overflow path collapses to, so a result is always an identifier. */
const FALLBACK = 'f_field';

function fitted(candidate: string): string {
  const truncated = candidate.slice(0, MAX_IDENTIFIER_LENGTH).replace(/_+$/u, '');
  return truncated === '' ? FALLBACK : truncated;
}

function stemOf(label: string): string {
  return fitted(`${FIELD_PREFIX}${slugOf(label) || 'field'}`);
}

/**
 * The deterministic field id for `label`, suffixed with `_2`, `_3` … until it is not in `taken`.
 *
 * `taken` is every declared id in the document the field is being added to, so a caller passes
 * `authoredFields(document).map((entry) => entry.field.fieldId)` rather than maintaining a set.
 */
export function suggestFieldId(label: string, taken: Iterable<string> = []): string {
  const used = new Set(taken);
  const stem = stemOf(label);
  if (!used.has(stem)) return stem;
  for (let index = 2; ; index += 1) {
    const suffix = `_${String(index)}`;
    const candidate = `${stem.slice(0, MAX_IDENTIFIER_LENGTH - suffix.length).replace(/_+$/u, '')}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}

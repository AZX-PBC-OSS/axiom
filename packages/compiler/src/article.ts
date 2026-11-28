/**
 * English indefinite-article helpers for compiler diagnostics.
 *
 * Primitives and static type names are interpolated into prose sentences across schema and
 * expression checks; routing them through one helper keeps every refusal grammatical ("an array",
 * "an integer", "an instant") instead of emitting "a array" or "a integer".
 */

/** The indefinite article (`"a"` or `"an"`) for a primitive or type name. */
export function indefiniteArticle(noun: string | undefined): 'a' | 'an' {
  return noun !== undefined && /^[aeiou]/iu.test(noun) ? 'an' : 'a';
}

/** A primitive or type name prefixed with its indefinite article, e.g. `"an integer"`. */
export function withArticle(noun: string): string {
  return `${indefiniteArticle(noun)} ${noun}`;
}

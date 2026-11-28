/**
 * Counts as a reader says them.
 *
 * A report line states a number and the thing it counted, so the noun has to agree with the
 * number: `1 case`, `0 cases`, `2 cases`. Spelling `case(s)` asks the reader to do that work
 * and reads as a form letter. The same rule applies to the verb a count governs, because a
 * message that says "1 of 2 sources are CSV" is wrong in the other half of the sentence.
 */

/** The noun a count needs, with a plural the caller can spell when adding `s` will not do. */
export function noun(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural;
}

/** A count and the noun it counted: `counted(2, 'case')` is `2 cases`. */
export function counted(count: number, singular: string, plural?: string): string {
  return `${String(count)} ${noun(count, singular, plural)}`;
}

/** The verb or pronoun a count governs: `agrees(1, 'is', 'are')` is `is`. */
export function agrees<T>(count: number, one: T, many: T): T {
  return count === 1 ? one : many;
}

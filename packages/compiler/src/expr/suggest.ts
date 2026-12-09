import leven from 'leven';

/**
 * Maximum UTF-16 code-unit length scored for edit-distance suggestions.
 *
 * Measured in UTF-16 code units (independent of `MAX_DIAGNOSTIC_PATH_CODE_POINTS`, which counts
 * Unicode code points), covering identifiers and practical dotted paths while capping `leven` DP
 * work strictly to O(1) per candidate even on oversized near-matches.
 */
export const MAX_SUGGESTION_LENGTH: number = 256;

/**
 * Bounded edit-distance suggestions for a name the compiler could not resolve.
 *
 * The admission bound keeps a long unrelated list from turning a typo report into noise: a
 * candidate is offered only when it is close relative to its own length, and at most three
 * candidates are offered. Names and candidates longer than 256 UTF-16 code units are skipped
 * before scoring so edit-distance work stays bounded per candidate.
 */
export function closestNames(
  name: string,
  candidates: readonly string[],
  limit = 3,
): readonly string[] {
  if (name.length > MAX_SUGGESTION_LENGTH) return [];
  const seen = new Set<string>();
  const scored: { readonly candidate: string; readonly distance: number }[] = [];
  for (const candidate of candidates) {
    if (candidate === name || seen.has(candidate)) continue;
    seen.add(candidate);
    const distance = scoreCandidate(name, candidate);
    if (distance !== undefined) {
      scored.push({ candidate, distance });
    }
  }
  scored.sort((a, b) =>
    a.distance === b.distance ? (a.candidate < b.candidate ? -1 : 1) : a.distance - b.distance,
  );
  return scored.slice(0, limit).map((entry) => entry.candidate);
}

/** Edit-distance admission bound: 1 for lengths 0 to 2, 2 for 3 to 5, and 3 for 6 or more. */
function maxDistance(candidate: string): number {
  return Math.max(1, Math.min(3, Math.floor(candidate.length / 3) + 1));
}

/**
 * Edit distance between `name` and `candidate` when both fit within the suggestion ceiling and
 * the distance stays within `maxDistance(candidate)`, or `undefined` otherwise.
 */
function scoreCandidate(name: string, candidate: string): number | undefined {
  if (name.length > MAX_SUGGESTION_LENGTH || candidate.length > MAX_SUGGESTION_LENGTH) {
    return undefined;
  }
  const bound = maxDistance(candidate);
  if (Math.abs(name.length - candidate.length) > bound) return undefined;
  if (candidate === name) return 0;
  // `maxDistance: bound` clamps distant candidates to `bound` and would wrongly admit them under
  // `distance <= bound`; `bound + 1` keeps exact distances within the bound and clamps beyond it above `bound`.
  const distance = leven(name, candidate, { maxDistance: bound + 1 });
  return distance <= bound ? distance : undefined;
}

/** One candidate a reader reaches through a path, scored by the member name it ends in. */
export interface LeafCandidate {
  /** The member name a bare read would have spelled, `fieldId` or a last path segment. */
  readonly leaf: string;
  /** The path that actually reaches it, `f_address.f_postcode` or `$it.f_qty`. */
  readonly suggestion: string;
}

/**
 * The expression-language name a common spreadsheet spelling means.
 *
 * Spreadsheet names are upper-case and some of them (`IF`, `TRUE`) are Expr keywords, so the
 * case-sensitive identifier lookup never reaches them and `SUM(x)` was refused with no
 * suggestion at all. Only spellings whose meaning survives the translation are listed: a
 * spreadsheet function with no Expr equivalent (`AVERAGE`, `COUNT`) gets no invented name,
 * because a suggestion an author follows must compile.
 */
const SPREADSHEET_SPELLINGS: ReadonlyMap<string, string> = new Map([
  ['SUM', 'sum'],
  ['IF', 'if'],
  ['TRUE', 'true'],
  ['FALSE', 'false'],
  ['NULL', 'null'],
  ['AND', 'and'],
  ['OR', 'or'],
  ['NOT', 'not'],
  ['ROUND', 'round'],
  ['MIN', 'min'],
  ['MAX', 'max'],
  ['LEN', 'len'],
  ['LOWER', 'lower'],
  ['UPPER', 'upper'],
  ['TRIM', 'trim'],
]);

/** The Expr spelling a spreadsheet name means, or none when Expr has no equivalent. */
export function spreadsheetSuggestions(name: string): readonly string[] {
  const equivalent = SPREADSHEET_SPELLINGS.get(name);
  return equivalent === undefined ? [] : [equivalent];
}

/**
 * Bounded suggestions for a bare name that names a member reached through a path.
 *
 * A nested member is never read by its leaf alone, so its edit distance from the bare name is
 * the distance of the leaf, not of the whole path: `f_postcode` suggests
 * `f_address.f_postcode` at distance zero, while comparing the two whole spellings would put
 * them far apart and offer nothing.
 */
export function closestByLeaf(
  name: string,
  candidates: readonly LeafCandidate[],
  limit = 3,
): readonly string[] {
  if (name.length > MAX_SUGGESTION_LENGTH) return [];
  const seen = new Set<string>();
  const scored: { readonly suggestion: string; readonly distance: number }[] = [];
  for (const candidate of candidates) {
    if (candidate.suggestion === name || seen.has(candidate.suggestion)) continue;
    seen.add(candidate.suggestion);
    const distance = scoreCandidate(name, candidate.leaf);
    if (distance !== undefined) {
      scored.push({ suggestion: candidate.suggestion, distance });
    }
  }
  scored.sort((left, right) =>
    left.distance === right.distance
      ? left.suggestion < right.suggestion
        ? -1
        : 1
      : left.distance - right.distance,
  );
  return scored.slice(0, limit).map(({ suggestion }) => suggestion);
}

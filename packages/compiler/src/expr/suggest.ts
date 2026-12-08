import leven from 'leven';

/**
 * Bounded edit-distance suggestions for a name the compiler could not resolve,
 * The bound keeps a long unrelated list from turning a typo report into
 * noise: a candidate is offered only when it is close relative to its own length, and at
 * most three candidates are offered.
 */
export function closestNames(
  name: string,
  candidates: readonly string[],
  limit = 3,
): readonly string[] {
  const unique = [...new Set(candidates)].filter(
    (candidate) =>
      candidate !== name && Math.abs(name.length - candidate.length) <= maxDistance(candidate),
  );
  const scored = unique
    .map((candidate) => ({ candidate, distance: leven(name, candidate) }))
    .filter(({ candidate, distance }) => distance <= maxDistance(candidate))
    .sort((a, b) =>
      a.distance === b.distance ? (a.candidate < b.candidate ? -1 : 1) : a.distance - b.distance,
    );
  return scored.slice(0, limit).map((entry) => entry.candidate);
}

/** Two edits for a short name, three for a longer one, and never more than a third of it. */
function maxDistance(candidate: string): number {
  return Math.max(1, Math.min(3, Math.floor(candidate.length / 3) + 1));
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
  const unique = new Map<string, LeafCandidate>();
  for (const candidate of candidates) {
    if (candidate.suggestion !== name && !unique.has(candidate.suggestion)) {
      unique.set(candidate.suggestion, candidate);
    }
  }
  return [...unique.values()]
    .filter(
      (candidate) => Math.abs(name.length - candidate.leaf.length) <= maxDistance(candidate.leaf),
    )
    .map((candidate) => ({ candidate, distance: leven(name, candidate.leaf) }))
    .filter(({ candidate, distance }) => distance <= maxDistance(candidate.leaf))
    .sort((left, right) =>
      left.distance === right.distance
        ? left.candidate.suggestion < right.candidate.suggestion
          ? -1
          : 1
        : left.distance - right.distance,
    )
    .slice(0, limit)
    .map(({ candidate }) => candidate.suggestion);
}

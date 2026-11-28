/**
 * One claim a proof makes, and whether the run observed it.
 *
 * The harness is an executable proof rather than a script that prints numbers: every module
 * states the invariant it establishes and the observation that decides it, so a run either
 * reports every claim holding or names the one that did not.
 */
export interface ClaimResult {
  /** The invariant, in one sentence, as the fixture's reader would state it. */
  readonly claim: string;
  /** Whether this run observed it. */
  readonly holds: boolean;
}

/** One claim and its verdict. */
export function claim(text: string, holds: boolean): ClaimResult {
  return { claim: text, holds };
}

/** The claims that did not hold, for a caller that must report the failures. */
export function failedClaims(claims: readonly ClaimResult[]): readonly string[] {
  return claims.filter((entry) => !entry.holds).map((entry) => entry.claim);
}

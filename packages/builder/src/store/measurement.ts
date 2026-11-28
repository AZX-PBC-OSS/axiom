/**
 * The candidate gate's compile count.
 *
 * A committed dispatch compiles its candidate at most once: a candidate whose inspection already
 * names a reason stops before the compile stage, and one that reaches it keeps the artifact so a
 * preview of the state the dispatch produced evaluates it rather than compiling again. The two
 * together therefore cost one compile; the count states that as a number rather than a stopwatch,
 * in the spelling the preview's own counter uses. It is a measurement hook, never an input: no
 * decision reads it.
 */
let compiles = 0;

/** Records the one compile a candidate check performs. */
export function noteCandidateCompile(): void {
  compiles += 1;
}

/** The candidate checks this process has compiled since it started. */
export function candidateCompiles(): number {
  return compiles;
}

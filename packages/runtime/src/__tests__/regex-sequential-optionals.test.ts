import { describe, expect, it } from 'vitest';
import { matchRegex, unsafePattern } from '@azx-pbc/axiom-runtime';

/**
 * A run of optional single-character quantifiers is the same exponential family as a repeated
 * group, and `unsafePattern` used to read only groups.
 *
 * `(a+)+` and `(a|ab)+` are refused because the scan reads groups. `a?a?a?…a{n}b` repeats the
 * ambiguity at the top level with no group to hang it on, so before this case was refused the
 * scan reported nothing and `RegExp#test` explored one partition per subset of the optionals.
 * Measured on the pre-fix tree with the shipped `matchRegex`, unanchored, subject `a` repeated n
 * and no trailing `b` so the test must exhaust:
 *
 *   n = 18 → 2.1 ms, n = 20 → 4.3 ms, n = 22 → 12.8 ms, n = 24 → 18.9 ms,
 *   n = 26 → 38.7 ms, n = 28 → 72.1 ms, n = 30 → 116.3 ms
 *
 * that is ~1.38× per additional optional, and the pattern is 66 characters at n = 30 while the
 * subject is 30 code points, both far inside every published cap (`REGEX_SUBJECT_LIMIT` is
 * 4,096). At n = 60 — a 130-character pattern and a 60-character subject — the same growth is
 * tens of minutes of blocked thread, and the runtime runs on the renderer's thread.
 *
 * Both doors reach it: `matches(f_text, "…")` is analysed by `unsafePattern` at compile time,
 * and `matches(f_text, f_pattern)` (which `compileExpr` admits) is analysed by the same scan per
 * call. The scan now names the sequential run, and the per-call work ceiling refuses a shape it
 * does not name, so the engine is never handed an unbounded backtrack.
 */
describe('a run of optional quantifiers is not a bounded pattern', () => {
  const sequentialOptionals = (count: number): string =>
    `${'a?'.repeat(count)}a{${String(count)}}b`;

  it('names the shape as unsafe, as it names a repeated group', () => {
    expect(unsafePattern(sequentialOptionals(24))).toBeDefined();
  });

  it('refuses the pattern at the runtime door instead of running the engine', () => {
    const pattern = sequentialOptionals(24);
    // The subject is 24 code points: `matched: false` is decided only after every partition of
    // the optionals has been tried.
    expect(matchRegex('a'.repeat(24), pattern, '')).toMatchObject({ kind: 'unsafe-pattern' });
  });

  it('bounds a hostile pattern the family scan does not name', () => {
    // A two-way alternation repeated without a quantifier: no repeated group and no adjacent
    // quantifier, so the family scan admits it and only the per-call work ceiling can refuse it.
    // The subject makes the anchored match fail, which is what forces every partition to be tried.
    const pattern = `^${'(?:a|aa)'.repeat(24)}$`;
    expect(unsafePattern(pattern)).toBeUndefined();
    const outcome = matchRegex(`${'a'.repeat(48)}c`, pattern, '');
    expect(outcome).toMatchObject({ kind: 'unsafe-pattern' });
  }, 15_000);
});

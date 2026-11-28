import { describe, expect, it } from 'vitest';
import { compareCodePoints } from '@azx-pbc/axiom-runtime';

/**
 * The one string order the canonical chapter names (`CANON-1.1.8`).
 *
 * A report, a hash or a diff that sorts canonical values must use this comparator rather than
 * restate a comparison: UTF-16 code-unit order is not code-point order once astral text is
 * present, and a second comparator would make the same value sort two ways.
 */
describe('code-point order', () => {
  it('places an astral character after U+FFFD where UTF-16 places it before', () => {
    const astral = '\u{1F600}';
    const replacement = '\uFFFD';
    // UTF-16: the surrogate pair starts with D83D, which precedes FFFD.
    expect(astral < replacement).toBe(true);
    // Code points: 1F600 follows FFFD.
    expect(compareCodePoints(astral, replacement)).toBe(1);
    expect(compareCodePoints(replacement, astral)).toBe(-1);
    expect([astral, replacement].sort(compareCodePoints)).toEqual([replacement, astral]);
  });

  it('is the UTF-16 comparison on the ASCII alphabet identifiers use', () => {
    const utf16 = (left: string, right: string): number =>
      left === right ? 0 : left < right ? -1 : 1;
    const pairs = [
      ['r_a', 'r_b'],
      ['f_a', 'f_a.b'],
      ['f_a', 'f_a2'],
      ['f_1', 'f_10'],
      ['f_10', 'f_2'],
      ['r_0', 'r_z'],
      ['f_a_b', 'f_aa'],
      ['r_a', 'r_a'],
    ] as const;
    for (const [left, right] of pairs) {
      expect(compareCodePoints(left, right), `${left} vs ${right}`).toBe(utf16(left, right));
    }
  });
});

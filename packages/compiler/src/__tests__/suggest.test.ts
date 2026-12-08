import fc from 'fast-check';
import leven from 'leven';
import { describe, expect, it } from 'vitest';
import { closestByLeaf, closestNames } from '../expr/suggest.js';
import type { LeafCandidate } from '../expr/suggest.js';

function referenceMaxDistance(candidate: string): number {
  return Math.max(1, Math.min(3, Math.floor(candidate.length / 3) + 1));
}

function referenceClosestNames(
  name: string,
  candidates: readonly string[],
  limit = 3,
): readonly string[] {
  return [...new Set(candidates)]
    .filter((candidate) => candidate !== name)
    .map((candidate) => ({ candidate, distance: leven(name, candidate) }))
    .filter(({ candidate, distance }) => distance <= referenceMaxDistance(candidate))
    .sort((left, right) =>
      left.distance === right.distance
        ? left.candidate < right.candidate
          ? -1
          : 1
        : left.distance - right.distance,
    )
    .slice(0, limit)
    .map(({ candidate }) => candidate);
}

function referenceClosestByLeaf(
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
    .map((candidate) => ({ candidate, distance: leven(name, candidate.leaf) }))
    .filter(({ candidate, distance }) => distance <= referenceMaxDistance(candidate.leaf))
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

describe('closestNames', () => {
  it.each([
    {
      label: 'short candidate (length 2, bound 1): distance 1 admitted, distance 2 rejected',
      candidate: 'ab',
      admitted: 'ax',
      rejected: 'xy',
    },
    {
      label: 'medium candidate (length 4, bound 2): distance 2 admitted, distance 3 rejected',
      candidate: 'code',
      admitted: 'cxde1',
      rejected: 'xyz1',
    },
    {
      label: 'longer candidate (length 6, bound 3): distance 3 admitted, distance 4 rejected',
      candidate: 'fields',
      admitted: 'fieldsxxx',
      rejected: 'fieldsxxxx',
    },
  ])('enforces exact acceptance boundary for $label', ({ candidate, admitted, rejected }) => {
    expect(closestNames(admitted, [candidate])).toEqual([candidate]);
    expect(closestNames(rejected, [candidate])).toEqual([]);
  });

  it('matches UTF-16 code-unit distance semantics on astral surrogate-pair strings', () => {
    // Each astral emoji occupies two UTF-16 code units, so length 6 yields bound 3.
    const candidate = 'ab\u{1F600}\u{1F601}';
    expect(candidate.length).toBe(6);
    // Replacing one surrogate pair (2 code units) plus one ASCII char is distance 3 (admitted).
    expect(closestNames('xb\u{1F600}\u{1F602}', [candidate])).toEqual([candidate]);
    // Replacing both astral chars with distinct non-sharing code units is distance 4 (rejected).
    expect(closestNames('abzzzz', [candidate])).toEqual([]);
  });

  it('handles oversized names and oversized equal-length candidates without false admissions', () => {
    const base = 'a'.repeat(10_000);
    const farSameLength = 'b'.repeat(10_000);
    const nearSameLength = `${'a'.repeat(9_997)}bbb`;
    const justPastBound = `${'a'.repeat(9_996)}bbbb`;
    const oversizedName = 'c'.repeat(20_000);

    expect(closestNames(base, [farSameLength, nearSameLength, justPastBound])).toEqual([
      nearSameLength,
    ]);
    expect(closestNames(oversizedName, ['fields', 'rules', base])).toEqual([]);
  });

  it('deduplicates candidates, excludes exact matches, breaks ties lexicographically, and respects limit', () => {
    const candidates = [
      'f_item',
      'f_itex',
      'f_iteb',
      'f_itea',
      'f_itex',
      'f_item_1',
      'f_item_2',
      'f_item_0',
    ];
    expect(closestNames('f_item', candidates)).toEqual(['f_itea', 'f_iteb', 'f_itex']);
    expect(closestNames('f_item', candidates, 2)).toEqual(['f_itea', 'f_iteb']);
    expect(closestNames('f_item', candidates, 5)).toEqual([
      'f_itea',
      'f_iteb',
      'f_itex',
      'f_item_0',
      'f_item_1',
    ]);
    expect(closestNames('f_item', candidates, 0)).toEqual([]);
  });

  it('matches uncapped leven scoring across arbitrary ASCII and Unicode inputs', () => {
    const text = fc.string({ unit: 'grapheme', minLength: 0, maxLength: 16 });
    fc.assert(
      fc.property(
        text,
        fc.array(text, { minLength: 0, maxLength: 12 }),
        fc.integer({ min: 0, max: 5 }),
        (name, candidates, limit) => {
          expect(closestNames(name, candidates, limit)).toEqual(
            referenceClosestNames(name, candidates, limit),
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('closestByLeaf', () => {
  it('enforces exact acceptance boundary on candidate leaves while returning full suggestions', () => {
    const candidates: readonly LeafCandidate[] = [
      { leaf: 'fields', suggestion: 'f_section.fields' },
      { leaf: 'ab', suggestion: 'f_section.ab' },
    ];
    expect(closestByLeaf('fieldsxxx', candidates)).toEqual(['f_section.fields']);
    expect(closestByLeaf('fieldsxxxx', candidates)).toEqual([]);
    expect(closestByLeaf('ax', candidates)).toEqual(['f_section.ab']);
    expect(closestByLeaf('xy', candidates)).toEqual([]);
  });

  it('handles astral leaves, oversized equal-length leaves, dedup, tie-breaking, and limit', () => {
    const astralLeaf = 'ab\u{1F600}\u{1F601}';
    expect(
      closestByLeaf('xb\u{1F600}\u{1F602}', [{ leaf: astralLeaf, suggestion: 'r.astral' }]),
    ).toEqual(['r.astral']);
    expect(closestByLeaf('abzzzz', [{ leaf: astralLeaf, suggestion: 'r.astral' }])).toEqual([]);

    const longBase = 'a'.repeat(10_000);
    expect(
      closestByLeaf(longBase, [
        { leaf: 'b'.repeat(10_000), suggestion: 'r.far' },
        { leaf: `${'a'.repeat(9_997)}bbb`, suggestion: 'r.near' },
        { leaf: `${'a'.repeat(9_996)}bbbb`, suggestion: 'r.too_far' },
      ]),
    ).toEqual(['r.near']);

    const tied: readonly LeafCandidate[] = [
      { leaf: 'f_postcode', suggestion: 'f_postcode' },
      { leaf: 'f_postcode', suggestion: 'f_b.f_postcode' },
      { leaf: 'f_postcode', suggestion: 'f_a.f_postcode' },
      // Duplicate suggestion keeps first occurrence's leaf (exact match) rather than overwriting.
      { leaf: 'zzzzzzzzzz', suggestion: 'f_a.f_postcode' },
      { leaf: 'f_postcodx', suggestion: 'f_c.f_postcodx' },
      { leaf: 'f_postcodx', suggestion: 'f_d.f_postcodx' },
    ];
    expect(closestByLeaf('f_postcode', tied)).toEqual([
      'f_a.f_postcode',
      'f_b.f_postcode',
      'f_c.f_postcodx',
    ]);
    expect(closestByLeaf('f_postcode', tied, 2)).toEqual(['f_a.f_postcode', 'f_b.f_postcode']);
  });

  it('matches uncapped leven scoring across arbitrary ASCII and Unicode leaf candidates', () => {
    const text = fc.string({ unit: 'grapheme', minLength: 0, maxLength: 16 });
    const leafCandidate = fc.record({ leaf: text, suggestion: text });
    fc.assert(
      fc.property(
        text,
        fc.array(leafCandidate, { minLength: 0, maxLength: 12 }),
        fc.integer({ min: 0, max: 5 }),
        (name, candidates, limit) => {
          expect(closestByLeaf(name, candidates, limit)).toEqual(
            referenceClosestByLeaf(name, candidates, limit),
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});

import fc from 'fast-check';
import leven from 'leven';
import { describe, expect, it } from 'vitest';
import { closestByLeaf, closestNames } from '../expr/suggest.js';
import type { LeafCandidate } from '../expr/suggest.js';
import { printableSuggestions } from '../expr/values/code-points.js';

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
    // Each astral emoji occupies two UTF-16 code units, so length 6 yields bound 3
    // (whereas 4 code points would yield bound 2).
    const candidate = 'ab\u{1F600}\u{1F601}';
    expect(candidate.length).toBe(6);
    // U+1F601 and U+1F602 share the high surrogate 0xD83D, so changing `ab` -> `xy` and
    // low surrogate 0xDE01 -> 0xDE02 is UTF-16 distance 3 (admitted under length-6 bound 3).
    expect(closestNames('xy\u{1F600}\u{1F602}', [candidate])).toEqual([candidate]);
    // U+20000 (0xD840 0xDC00) differs in both surrogate code units, so changing `ab` -> `xy`
    // plus U+1F601 -> U+20000 is UTF-16 distance 4 (rejected even though code-point distance is 3).
    expect(closestNames('xy\u{1F600}\u{20000}', [candidate])).toEqual([]);
  });

  it('enforces the 256 UTF-16 code-unit suggestion length ceiling', () => {
    const nameAtLimit = `a${'x'.repeat(254)}b`;
    const nearAtLimit = `c${'x'.repeat(254)}d`;
    expect(nameAtLimit.length).toBe(256);
    expect(nearAtLimit.length).toBe(256);
    expect(closestNames(nameAtLimit, [nearAtLimit])).toEqual([nearAtLimit]);

    const namePastLimit = `a${'x'.repeat(255)}b`;
    const nearPastLimit = `c${'x'.repeat(255)}d`;
    expect(namePastLimit.length).toBe(257);
    expect(nearPastLimit.length).toBe(257);
    expect(closestNames(namePastLimit, [nearPastLimit])).toEqual([]);
    expect(closestNames(namePastLimit, ['fields', 'rules'])).toEqual([]);

    const exact256 = 'x'.repeat(256);
    const candidate257 = 'x'.repeat(257);
    expect(closestNames(exact256, [candidate257])).toEqual([]);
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

  it('enforces the 256 UTF-16 code-unit suggestion length ceiling on leaves', () => {
    const nameAtLimit = `a${'x'.repeat(254)}b`;
    const nearAtLimit = `c${'x'.repeat(254)}d`;
    expect(closestByLeaf(nameAtLimit, [{ leaf: nearAtLimit, suggestion: 'r.at_limit' }])).toEqual([
      'r.at_limit',
    ]);

    const namePastLimit = `a${'x'.repeat(255)}b`;
    const nearPastLimit = `c${'x'.repeat(255)}d`;
    expect(
      closestByLeaf(namePastLimit, [{ leaf: nearPastLimit, suggestion: 'r.past_limit' }]),
    ).toEqual([]);
    expect(closestByLeaf(namePastLimit, [{ leaf: 'fields', suggestion: 'r.fields' }])).toEqual([]);

    const exact256 = 'x'.repeat(256);
    const leaf257 = 'x'.repeat(257);
    expect(closestByLeaf(exact256, [{ leaf: leaf257, suggestion: 'r.leaf_257' }])).toEqual([]);
  });

  it('handles astral leaves, dedup, tie-breaking, and limit', () => {
    const astralLeaf = 'ab\u{1F600}\u{1F601}';
    expect(
      closestByLeaf('xy\u{1F600}\u{1F602}', [{ leaf: astralLeaf, suggestion: 'r.astral' }]),
    ).toEqual(['r.astral']);
    expect(
      closestByLeaf('xy\u{1F600}\u{20000}', [{ leaf: astralLeaf, suggestion: 'r.astral' }]),
    ).toEqual([]);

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

describe('printableSuggestions', () => {
  it('returns an empty list for undefined or empty inputs', () => {
    expect(printableSuggestions(undefined)).toEqual([]);
    expect(printableSuggestions([])).toEqual([]);
  });

  it.each([
    { label: '256 ASCII code points', candidate: 'a'.repeat(256), kept: true },
    { label: '257 ASCII code points', candidate: 'a'.repeat(257), kept: false },
    { label: '256 astral code points', candidate: '\u{1F600}'.repeat(256), kept: true },
    { label: '257 astral code points', candidate: '\u{1F600}'.repeat(257), kept: false },
  ])('enforces the 256-code-point ceiling for $label', ({ candidate, kept }) => {
    expect(printableSuggestions([candidate])).toEqual(kept ? [candidate] : []);
  });

  it('keeps printable candidates in order while dropping over-limit ones', () => {
    const exactAscii = 'a'.repeat(256);
    const exactAstral = '\u{1F600}'.repeat(256);
    const overAscii = 'b'.repeat(257);
    const overAstral = '\u{1F600}'.repeat(257);
    expect(exactAstral.length).toBe(512);

    const input = ['f_short', overAscii, exactAscii, overAstral, exactAstral];
    expect(printableSuggestions(input)).toEqual(['f_short', exactAscii, exactAstral]);
    expect(input).toHaveLength(5);
  });
});

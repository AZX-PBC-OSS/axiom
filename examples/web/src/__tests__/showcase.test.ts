import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { describe, expect, it } from 'vitest';
import {
  GENERIC_SUMMARY,
  GENERIC_TRY,
  hasShowcaseEntry,
  JOB_GROUPS,
  jobOf,
  showcaseOf,
} from '../showcase';

/**
 * The gallery copy is part of the product, not a convenience. A fixture added to the registry
 * without a title, a purpose and one thing to try would otherwise reach a reader as the generic
 * fallback, which is exactly the “what am I looking at?” failure the page exists to prevent.
 */
describe('the gallery copy gate', () => {
  it('gives every registry fixture a hand-written title, summary and action', () => {
    for (const fixture of FIXTURES) {
      expect(hasShowcaseEntry(fixture.name), fixture.name).toBe(true);
      const copy = showcaseOf(fixture.name);
      expect(copy.title.trim(), fixture.name).not.toBe('');
      expect(copy.summary.trim(), fixture.name).not.toBe('');
      expect(copy.tryThis.trim(), fixture.name).not.toBe('');
      expect(copy.summary, fixture.name).not.toBe(GENERIC_SUMMARY);
      expect(copy.tryThis, fixture.name).not.toBe(GENERIC_TRY);
    }
  });

  it('files every registry fixture under a job group that renders', () => {
    for (const group of JOB_GROUPS) {
      expect(
        FIXTURES.some((fixture) => jobOf(fixture.name) === group.id),
        group.id,
      ).toBe(true);
    }
  });
});

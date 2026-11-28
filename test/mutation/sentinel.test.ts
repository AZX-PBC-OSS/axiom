import { describe, expect, it } from 'vitest';
import { mutationSentinel } from './sentinel.js';

/**
 * The oracle for `tools/mutation-selfcheck.ts`: exactly one case, so a reported survivor cannot
 * be blamed on test selection. If Stryker reports the sentinel's `+ 1` mutant as Survived, the
 * runner is not activating mutants and the lane's score is fiction.
 */
describe('mutation sentinel', () => {
  it('adds one', () => {
    expect(mutationSentinel(41)).toBe(42);
    expect(mutationSentinel(0)).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import { applyBuiltin } from '../expr/builtins.js';
import { joinDecided } from '../expr/reduce.js';
import { AxiomError } from '../model/errors.js';
import { DEFERRED, UNKNOWN } from '../model/types.js';

/**
 * The value door's `last` and `join` folds, `EXPR-10.2.10`.
 *
 * `last` is pinned through `applyBuiltin`, the public door: `lastValue`, which that door
 * dispatches to, is the shared fold. `join` is pinned through the shared fold because its
 * dispatch loop lives in `expr/builtins.ts`, which another lane holds; the exact dispatch
 * change is reported with this work.
 */

describe('the value door last fold', () => {
  it('answers UNKNOWN when an earlier element is UNKNOWN', () => {
    expect(applyBuiltin('last', [[UNKNOWN, 1]])).toBe(UNKNOWN);
  });

  it('answers DEFERRED when an earlier element is DEFERRED', () => {
    expect(applyBuiltin('last', [[DEFERRED, 1]])).toBe(DEFERRED);
  });

  it('lets UNKNOWN beat DEFERRED', () => {
    expect(applyBuiltin('last', [[DEFERRED, UNKNOWN, 1]])).toBe(UNKNOWN);
  });

  it('answers UNKNOWN for a list ending in the empty value after an earlier UNKNOWN', () => {
    expect(applyBuiltin('last', [[UNKNOWN, null]])).toBe(UNKNOWN);
  });

  it('keeps a trailing null as a decided value', () => {
    // `null` is the empty value of every domain, not a sentinel, so it is the last value.
    expect(applyBuiltin('last', [[1, null]])).toBeNull();
  });

  it('answers the last decided element when every element is decided', () => {
    expect(applyBuiltin('last', [[1, 2]])).toBe(2);
    expect(applyBuiltin('last', [[]])).toBeNull();
  });

  it('leaves first at its documented edge', () => {
    expect(applyBuiltin('first', [[1, UNKNOWN]])).toBe(1);
  });
});

describe('the value door join fold', () => {
  it('answers UNKNOWN for a null element instead of throwing', () => {
    expect(joinDecided([null, 'x'], ',')).toBe(UNKNOWN);
  });

  it('answers UNKNOWN for an UNKNOWN element', () => {
    expect(joinDecided([UNKNOWN, 'x'], ',')).toBe(UNKNOWN);
  });

  it('answers DEFERRED when the only sentinel is deferred', () => {
    expect(joinDecided(['a', DEFERRED], ',')).toBe(DEFERRED);
  });

  it('joins decided text in order', () => {
    expect(joinDecided(['a', 'b'], ', ')).toBe('a, b');
  });

  it('still refuses a non-text, non-null element', () => {
    expect(() => joinDecided(['a', 2], ',')).toThrow(AxiomError);
  });
});

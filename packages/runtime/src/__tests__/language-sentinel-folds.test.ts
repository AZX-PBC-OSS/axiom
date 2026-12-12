import { describe, expect, it } from 'vitest';
import { applyBuiltin } from '../expr/builtins.js';
import { joinDecided } from '../expr/reduce.js';
import { AxiomError } from '../model/errors.js';
import { DEFERRED, UNKNOWN } from '../model/types.js';

/**
 * The value door's sentinel folds: `last` and `join` (`EXPR-10.2.10`), the list aggregates
 * and copies (`EXPR-10.2.3`, `EXPR-10.2.4`).
 *
 * `last` and the list operators are pinned through `applyBuiltin`, the public value door.
 * `join` is pinned through `joinDecided`, the shared fold its dispatch loop delegates to.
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

describe('the aggregate sentinel fold across list builtins', () => {
  // The reference pages publish one element fold for these builtins (`EXPR-10.2.3`,
  // `EXPR-10.2.4`): `UNKNOWN` beats `DEFERRED`, a `DEFERRED`-only element defers, and no
  // partial result escapes a list holding a sentinel.
  const aggregates = ['sum', 'avg', 'median', 'mode', 'sort', 'distinct', 'reverse'] as const;

  it.each(aggregates)('%s answers UNKNOWN when an element is UNKNOWN', (op) => {
    expect(applyBuiltin(op, [[1, UNKNOWN, DEFERRED]])).toBe(UNKNOWN);
  });

  it.each(aggregates)('%s answers DEFERRED when the only sentinel is DEFERRED', (op) => {
    expect(applyBuiltin(op, [[1, DEFERRED, 2]])).toBe(DEFERRED);
  });

  // `null` is the empty value and a missing reading for the value aggregates
  // (`EXPR-10.2.3`). Sequence operators have their own null rules, so this null-to-UNKNOWN
  // table belongs to the value aggregates alone.
  it.each(['sum', 'avg', 'median', 'mode'] as const)(
    '%s answers UNKNOWN for a null element, never a partial fold',
    (op) => {
      expect(applyBuiltin(op, [[1, null]])).toBe(UNKNOWN);
    },
  );

  it('keeps null as a decided value in distinct, not a sentinel', () => {
    expect(applyBuiltin('distinct', [[1, null, null]])).toEqual([1, null]);
  });

  it.each(aggregates)('%s propagates an undetermined list operand', (op) => {
    expect(applyBuiltin(op, [DEFERRED])).toBe(DEFERRED);
    expect(applyBuiltin(op, [UNKNOWN])).toBe(UNKNOWN);
  });

  it('lets a later UNKNOWN beat an earlier DEFERRED in a value aggregate', () => {
    expect(applyBuiltin('sum', [[1, DEFERRED, UNKNOWN]])).toBe(UNKNOWN);
  });

  it('slice folds list and element sentinels like the other list copies', () => {
    expect(applyBuiltin('slice', [[1, UNKNOWN, DEFERRED], 0, 3])).toBe(UNKNOWN);
    expect(applyBuiltin('slice', [[1, DEFERRED, 2], 0, 3])).toBe(DEFERRED);
    expect(applyBuiltin('slice', [DEFERRED, 0, 3])).toBe(DEFERRED);
    expect(applyBuiltin('slice', [UNKNOWN, 0, 3])).toBe(UNKNOWN);
  });

  it('slice propagates undetermined and empty index operands', () => {
    expect(applyBuiltin('slice', [[1, 2], UNKNOWN, 1])).toBe(UNKNOWN);
    expect(applyBuiltin('slice', [[1, 2], 0, UNKNOWN])).toBe(UNKNOWN);
    expect(applyBuiltin('slice', [[1, 2], DEFERRED, 1])).toBe(DEFERRED);
    expect(applyBuiltin('slice', [[1, 2], 0, DEFERRED])).toBe(DEFERRED);
    expect(applyBuiltin('slice', [[1, 2], null, 1])).toBe(UNKNOWN);
    expect(applyBuiltin('slice', [[1, 2], 0, null])).toBe(UNKNOWN);
    // An unknown index must beat a deferred list or element, wherever either appears.
    expect(applyBuiltin('slice', [DEFERRED, UNKNOWN, 1])).toBe(UNKNOWN);
    expect(applyBuiltin('slice', [[1, DEFERRED], UNKNOWN, 1])).toBe(UNKNOWN);
    // Precedence also crosses the two indices, and a deferred index cannot mask an unknown element.
    expect(applyBuiltin('slice', [[1, 2], DEFERRED, UNKNOWN])).toBe(UNKNOWN);
    expect(applyBuiltin('slice', [[1, UNKNOWN], DEFERRED, 1])).toBe(UNKNOWN);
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

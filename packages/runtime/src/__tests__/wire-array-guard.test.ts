import { describe, expect, it } from 'vitest';
import { isWireValueArray } from '../model/values.js';

/**
 * The honest `unknown` array guard beside `isWireValue`.
 *
 * `isWireArray` now takes a `WireValue`, so it can only refine a value the wire contract already
 * admits. A caller holding untrusted JSON needs the walk, and these cases are the difference
 * between "is an array" and "is a list of canonical wire values".
 */
describe('isWireValueArray', () => {
  it('admits an array whose every element is a wire value', () => {
    expect(
      isWireValueArray(['a', 1, null, true, { minor: '1050', currency: 'AUD', scale: 2 }]),
    ).toBe(true);
  });

  it('refuses a value that is not an array', () => {
    for (const value of ['a', 1, null, { a: 1 }, undefined, () => 1]) {
      expect(isWireValueArray(value)).toBe(false);
    }
  });

  it('refuses an array carrying a value outside the wire profile', () => {
    const date = new Date('2026-01-01T00:00:00.000Z');
    // A plain `Array.isArray` would admit every one of these, then assert the elements are wire
    // values. Each case is a distinct way the profile refuses, so one rule decides all of them.
    for (const value of [[date], [undefined], [1.5], [{ nested: undefined }], [Symbol('x')]]) {
      expect(isWireValueArray(value)).toBe(false);
    }
  });

  it('refuses a sparse array, as canonicalisation does', () => {
    // `every` skips holes, which is why the guard walks the index set rather than trusting it.
    const sparse = new Array<unknown>(2);
    expect(isWireValueArray(sparse)).toBe(false);
  });

  it('refuses a cycle instead of recursing without bound', () => {
    const cycle: unknown[] = [];
    cycle.push(cycle);
    expect(isWireValueArray(cycle)).toBe(false);
  });
});

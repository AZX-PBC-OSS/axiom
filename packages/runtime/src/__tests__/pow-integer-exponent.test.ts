import { describe, expect, it } from 'vitest';
import { applyBuiltin } from '@azx-pbc/axiom-runtime';

/**
 * `pow` chooses the exact repeated-squaring path from the exponent's *value*, not from the
 * JavaScript type it arrived in.
 *
 * A declared `decimal` arrives as canonical text, so `pow(x, decimal "2")` used to take the
 * working-precision path and round a result `pow(x, 2)` refuses. Both spellings now answer the
 * same.
 */

/** A 34-significant-digit base whose square needs 67. */
const BASE = '1.000000000000000000000000000000001';

describe('pow reads an integer exponent by value', () => {
  it('an integer exponent spelled as decimal takes the exact path', () => {
    expect(() => applyBuiltin('pow', [BASE, 2])).toThrow(
      /exact result carries more than 34 significant digits/,
    );
    expect(() => applyBuiltin('pow', [BASE, '2'])).toThrow(
      /exact result carries more than 34 significant digits/,
    );
  });

  it('answers the same result for the two spellings below the budget', () => {
    expect(applyBuiltin('pow', ['1.5', '2'])).toBe('2.25');
    expect(applyBuiltin('pow', ['1.5', 2])).toBe('2.25');
    expect(applyBuiltin('pow', ['2', '10'])).toBe('1024');
    expect(applyBuiltin('pow', ['2', 10])).toBe('1024');
  });

  it('leaves a fractional exponent on the working-precision path', () => {
    expect(applyBuiltin('pow', ['4', '0.5'])).toBe('2');
    expect(applyBuiltin('pow', ['2', '3.3'])).toBe('9.849155306759330275995144553341945');
  });
});

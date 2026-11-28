import { describe, expect, it } from 'vitest';
import { asDecimalString, exactAverageDecimalTexts } from '@azx-pbc/axiom-runtime';

/**
 * An exact mean is bounded by its significant digits, not by the width of its fraction run.
 *
 * The reduced denominator's powers of two and five say how many fraction digits the exact
 * quotient needs, and that count may pass 34 while the value still carries at most 34
 * significant digits: a small mean with many leading fractional zeros is exactly that shape.
 * It has a finite spelling the language carries, so it is a value, not `UNKNOWN`.
 */

describe('an exact mean is bounded by significant digits', () => {
  it('returns an exact mean whose fraction run exceeds 34 digits', () => {
    const mean = exactAverageDecimalTexts([
      asDecimalString('0'),
      asDecimalString('0.00000000002910383045673370361328125'),
    ]);
    // 26 significant digits, 36 fraction digits: the old denominator-width guard answered
    // `UNKNOWN` for it.
    expect(mean).toBe('0.000000000014551915228366851806640625');
    expect(mean?.split('.')[1]).toHaveLength(36);
  });

  it('still answers undefined for a mean with no finite decimal spelling', () => {
    expect(
      exactAverageDecimalTexts([asDecimalString('1'), asDecimalString('2'), asDecimalString('2')]),
    ).toBeUndefined();
  });

  it('still answers undefined for a mean whose rendered text exceeds the exponent budget', () => {
    // `1e-4096 / 2` is `5e-4097`: 4,097 fraction digits, which the operand budget refuses. The
    // caller answers `UNKNOWN` rather than raising an engine error.
    expect(
      exactAverageDecimalTexts([asDecimalString(`0.${'0'.repeat(4095)}1`), asDecimalString('0')]),
    ).toBeUndefined();
  });
});

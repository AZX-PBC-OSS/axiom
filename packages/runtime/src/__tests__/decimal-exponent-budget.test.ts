import { describe, expect, it } from 'vitest';
import {
  AxiomDecimal,
  asDecimalString,
  canonicalDecimal,
  medianDecimalTexts,
  multiplyDecimalTexts,
  tryDecimalString,
} from '@azx-pbc/axiom-runtime';

/**
 * The decimal exponent budget bounds the *rendered text*, and the leading digit's exponent is
 * not that bound.
 *
 * A value whose significant digits sit far from the decimal point keeps a leading-digit
 * exponent inside `-4096 <= e <= 4095` while its fraction run grows past 4,096 digits. The
 * operand reader (`tryDecimalString`, `toScaledInteger`) refuses that text, so a product the
 * renderer answered that way was a value `+`, `round` and `parse_decimal` could not read back.
 */

const ZEROS_TO_POINT = 4095;
const WIDE_FRACTION = 32;

describe('the decimal exponent budget bounds rendered text', () => {
  it("a product's rendered text stays inside the operand budget", () => {
    // `1e-4096 * (1 + 1e-33)` has exponent -4096, which the pre-render guard admits, but its
    // last significant digit renders 4,129 places after the point.
    const left = asDecimalString(`0.${'0'.repeat(ZEROS_TO_POINT)}1`);
    const right = asDecimalString(`1.${'0'.repeat(WIDE_FRACTION)}1`);
    const wouldBeProduct = `0.${'0'.repeat(ZEROS_TO_POINT)}1${'0'.repeat(WIDE_FRACTION)}1`;
    // The operand reader refuses precisely that spelling: 34 significant digits, but a
    // 4,129-digit fraction run.
    expect(wouldBeProduct.slice(wouldBeProduct.indexOf('.') + 1)).toHaveLength(4129);
    expect(tryDecimalString(wouldBeProduct)).toBeUndefined();
    // So the multiplication refuses instead of returning text the reader would refuse.
    expect(() => multiplyDecimalTexts(left, right)).toThrow(
      /decimal magnitude exceeds 4096 digits before or after the point/,
    );
  });

  it('refuses the same over-wide text when a decimal is rendered directly', () => {
    // `canonicalDecimal` is the renderer `pow` and the explicit rounding paths use; it holds the
    // same bound as the scaled-integer renderer.
    const overWide = `0.${'0'.repeat(ZEROS_TO_POINT)}1${'0'.repeat(WIDE_FRACTION)}1`;
    expect(() => canonicalDecimal(new AxiomDecimal(overWide))).toThrow(
      /decimal magnitude exceeds 4096 digits before or after the point/,
    );
  });

  it('keeps a product whose rendered text fits the budget', () => {
    expect(multiplyDecimalTexts(asDecimalString('0.5'), asDecimalString('1.5'))).toBe('0.75');
    expect(tryDecimalString('0.75')).toBe('0.75');
  });

  it('keeps the widest fraction run the reader admits', () => {
    const widest = asDecimalString(`0.${'0'.repeat(ZEROS_TO_POINT)}1`);
    expect(multiplyDecimalTexts(widest, asDecimalString('1'))).toBe(widest);
    expect(tryDecimalString(widest)).toBe(widest);
  });

  it('answers undefined when a midpoint would render past the budget', () => {
    const zero = asDecimalString('0');
    const smallest = asDecimalString(`0.${'0'.repeat(ZEROS_TO_POINT)}1`);
    // The midpoint is `5e-4097`: a 4,097-digit fraction run no operand reader carries. The
    // median callers answer `UNKNOWN`, so the renderer's refusal is a miss here, not an error.
    expect(medianDecimalTexts([zero, smallest])).toBeUndefined();
    expect(medianDecimalTexts([smallest, zero])).toBeUndefined();
  });
});

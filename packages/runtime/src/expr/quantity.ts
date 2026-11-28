import { AxiomError } from '../model/errors.js';
import { isRecord } from '../model/guards.js';
import type { DecimalString } from '../model/types.js';
import { UNIT_CODE_PATTERN } from '../model/types.js';
import {
  asDecimalString,
  asWireDecimalString,
  compareDecimalTexts,
  subtractDecimalTexts,
  sumDecimalTexts,
} from './decimal.js';

/** A measured quantity: canonical decimal text and the unit it is measured in, `MODEL-2.1.21`. */
export interface QuantityLike {
  readonly value: DecimalString;
  readonly unit: string;
}

/** The one decimal reader a quantity shape uses, so the authoring and wire doors differ only there. */
type DecimalReader = (text: string, path: string) => DecimalString;

/**
 * The quantity shape, read once for both doors.
 *
 * The member set, the unit code and the canonical-decimal rule are one implementation: the
 * engine's reader reaches it with the authoring decimal constructor and the wire reader with the
 * value-free one, so the two cannot disagree about a shape while only one of them echoes a
 * submitted value.
 */
function readQuantity(value: unknown, path: string, readDecimal: DecimalReader): QuantityLike {
  if (!isRecord(value)) {
    throw new AxiomError('ENGINE_ERROR', 'quantity must be an object', path);
  }
  const memberKeys = Object.keys(value).sort();
  if (memberKeys.length !== 2 || memberKeys.join(',') !== 'unit,value') {
    throw new AxiomError('ENGINE_ERROR', 'quantity must declare exactly value and unit', path);
  }
  const amount = value['value'];
  const unit = value['unit'];
  if (typeof amount !== 'string') {
    throw new AxiomError('ENGINE_ERROR', 'quantity value must be canonical decimal text', path);
  }
  if (typeof unit !== 'string' || !UNIT_CODE_PATTERN.test(unit)) {
    throw new AxiomError('ENGINE_ERROR', 'quantity unit must be a lower-case unit code', path);
  }
  return { value: readDecimal(amount, path), unit };
}

/**
 * Reads a quantity value from a value the engine produced.
 *
 * The wire reader has already checked a captured value against its declaration; this reads the
 * shape and the canonical spelling, so an operation on two quantities never compares a float or
 * a spelling that is not canonical. It does not enforce a field's scale: a computed quantity is
 * exact, and `round(q.value, …)` is the author's explicit reduction.
 */
export function toQuantityValue(value: unknown, path = ''): QuantityLike {
  return readQuantity(value, path, asDecimalString);
}

/**
 * Reads a quantity value from untrusted input, with the value-free refusal `asWireDecimalString`
 * gives. The shape rules are `readQuantity`'s, so the wire check is not a second implementation.
 */
export function toWireQuantityValue(value: unknown, path: string): QuantityLike {
  return readQuantity(value, path, asWireDecimalString);
}

function assertSameUnit(left: QuantityLike, right: QuantityLike, path: string): void {
  if (left.unit !== right.unit) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `quantity operands differ in unit: ${left.unit} and ${right.unit}; v1 defines no unit conversion`,
      path,
    );
  }
}

/** The exact sum of two quantities of one unit. */
export function quantityAdd(left: QuantityLike, right: QuantityLike, path = ''): QuantityLike {
  const a = toQuantityValue(left, path);
  const b = toQuantityValue(right, path);
  assertSameUnit(a, b, path);
  return { value: sumDecimalTexts([a.value, b.value], path), unit: a.unit };
}

/** The exact difference of two quantities of one unit. */
export function quantitySub(left: QuantityLike, right: QuantityLike, path = ''): QuantityLike {
  const a = toQuantityValue(left, path);
  const b = toQuantityValue(right, path);
  assertSameUnit(a, b, path);
  return { value: subtractDecimalTexts(a.value, b.value, path), unit: a.unit };
}

/** The order of two quantities of one unit; a mixed pair is refused rather than compared. */
export function compareQuantities(left: unknown, right: unknown, path = ''): number {
  const a = toQuantityValue(left, path);
  const b = toQuantityValue(right, path);
  assertSameUnit(a, b, path);
  return compareDecimalTexts(a.value, b.value, path);
}

/** The zero of one unit, for `sum` over a single-unit quantity list. */
export function quantityZero(unit: string): QuantityLike {
  return { value: asDecimalString('0'), unit };
}

/** The amount as canonical decimal text: `q.value` is the decimal and this is the same read. */
export function quantityAmount(quantity: QuantityLike, path = ''): DecimalString {
  return toQuantityValue(quantity, path).value;
}

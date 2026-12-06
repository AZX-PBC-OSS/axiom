import { isRecord } from '@azx-pbc/axiom-runtime';
import type { Primitive } from '@azx-pbc/axiom-runtime';
import { isInstantString } from './format/date.js';
import { isDecimalString } from './format/number.js';

/**
 * The direction a value's own text runs in, independent of the sentence around it.
 *
 * Digits, a decimal point, a sign, a currency's ISO code and an instant's punctuation are read
 * left to right in every script, so inside an Arabic or Hebrew sentence they are isolated as a
 * left-to-right run. Without the isolation the strongly-directional characters beside them
 * reorder the value's own ends: an amount's sign migrates to the wrong side of its digits. A
 * date, a clock reading, a duration's unit word and a timeslot's host-supplied label are read as
 * words in the sentence's direction, so they keep it.
 *
 * Every surface that paints a value asks here: a control's read-only output, a summary card's
 * readout, and a summary card's live field. One policy is what stops two halves of one card from
 * disagreeing about a value they both show.
 */
const LEFT_TO_RIGHT_PRIMITIVES: ReadonlySet<Primitive> = new Set([
  'integer',
  'decimal',
  'money',
  'instant',
  'coordinate',
]);

/**
 * The direction for one value.
 *
 * A declaration answers when the caller has one. A summary readout is evaluated in the
 * presentation channel and arrives without a declaration, so its own shape answers instead: a
 * number, canonical decimal text, a money amount's minor units, a canonical instant and a
 * coordinate's two decimals are exactly the runs a declaration would have named. No other text
 * is guessed at, because a plain string is the reader's own words and a date is read as a date.
 */
export function valueDirection(value: unknown, primitive?: Primitive): 'ltr' | undefined {
  if (primitive !== undefined) {
    return LEFT_TO_RIGHT_PRIMITIVES.has(primitive) ? 'ltr' : undefined;
  }
  if (typeof value === 'number') return 'ltr';
  if (typeof value === 'string') {
    return isDecimalString(value) || isInstantString(value) ? 'ltr' : undefined;
  }
  if (isRecord(value)) {
    if (typeof value['minor'] === 'string') return 'ltr';
    if (typeof value['latitude'] === 'string' && typeof value['longitude'] === 'string') {
      return 'ltr';
    }
  }
  return undefined;
}

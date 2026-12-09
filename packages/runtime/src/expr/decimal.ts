import { Decimal } from 'decimal.js';
import { AxiomError } from '../model/errors.js';
import { isSafeInteger } from '../model/integer.js';
import type { DecimalString, RoundingMode } from '../model/types.js';
import { DECIMAL_TEXT_PATTERN, INTEGER_TEXT_PATTERN } from '../model/types.js';
import { workingDecimal } from './decimal-precision.js';

/** Significant digits an exact decimal carries. */
export const DECIMAL_PRECISION = 34;

/**
 * The fractional digits a canonical decimal value carries, `MODEL-2.1.27`.
 *
 * Canonical text admits no trailing fractional zero (`1.50` is refused as a non-canonical
 * spelling of `1.5`), so this is the scale the value states: `1.25` is two and `1.5` is one.
 * The two equal numbers that differ here are `1.5` and `1.50` as *authored text*, and only the
 * canonical one is a value; the count is still what a `maxScale` bound judges.
 */
export function fractionalDigitCount(text: DecimalString): number {
  const point = text.indexOf('.');
  return point === -1 ? 0 : text.length - point - 1;
}

/**
 * The decimal exponent range the runtime will render. Canonical text has
 * no exponent form, so a magnitude beyond this needs more integer (or leading fractional)
 * digits than the language's other text caps, and is refused rather than materialised. A
 * small authored expression can otherwise ask `pow` for a value whose text is petabytes
 * long: `2` raised to the largest canonical integer exponent is finite in decimal.js.
 *
 * Exported because a message count is admitted to the same budget before plural selection:
 * arithmetic and message rendering must not disagree about how wide a value the engine carries.
 */
export const MAX_DECIMAL_EXPONENT = 4096;

/**
 * The runtime's own decimal constructor. Cloning keeps Axiom's precision and output
 * format out of the global `Decimal` configuration a host may already have changed,
 * and disabling exponent output keeps text canonical without a second formatting pass.
 */
export const AxiomDecimal: Decimal.Constructor = Decimal.clone({
  precision: DECIMAL_PRECISION,
  toExpNeg: -9e15,
  toExpPos: 9e15,
});

const ROUNDING_MODES = {
  up: Decimal.ROUND_UP,
  down: Decimal.ROUND_DOWN,
  ceiling: Decimal.ROUND_CEIL,
  floor: Decimal.ROUND_FLOOR,
  half_up: Decimal.ROUND_HALF_UP,
  half_even: Decimal.ROUND_HALF_EVEN,
} as const satisfies Record<RoundingMode, Decimal.Rounding>;

/**
 * Significant digits: the digits that carry the value, so the trailing
 * zeros of `10^34` and the fractional zeros of a padded amount are not counted. Canonical
 * text never carries trailing *fractional* zeros, but an integer such as
 * `10000000000000000000000000000000000` carries 34 of them and is one digit wide.
 *
 * A single scan: the digits that carry the value sit between the first and last non-zero
 * digit, so only their positions matter. Successive `replace` passes allocated four
 * intermediate strings for every comparison in the evaluator.
 */
function significantDigits(text: string): number {
  let first = -1;
  let last = -1;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 49 || code > 57) continue; // skip the sign, the point and zeros
    if (first === -1) first = index;
    last = index;
  }
  if (first === -1) return 1;
  let digits = 0;
  for (let index = first; index <= last; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 48 && code <= 57) digits += 1;
  }
  return digits;
}

/**
 * Whether `text` is canonical decimal text: the shape pattern, less the one spelling (`-0`) the
 * pattern admits and the language refuses. Every entry below asks this function, so the brand has
 * one accept rule rather than a copy of it in each door.
 *
 * The `typeof` guard is what makes the predicate total. A JavaScript caller can hand a number
 * where the brand is expected, and `RegExp#test` would coerce `3` to `"3"` and return the
 * *number* carrying the brand: a value that is not text, which every later `startsWith` or
 * `charCodeAt` would read as one. A `DecimalString` is text or it is not one.
 */
function isCanonicalDecimalText(text: unknown): text is DecimalString {
  return typeof text === 'string' && text !== '-0' && DECIMAL_TEXT_PATTERN.test(text);
}

/**
 * The authoring constructor of the `DecimalString` brand. Text that is not already canonical
 * decimal text is refused rather than normalised, because two spellings of one amount must not
 * be two values.
 *
 * The refusal repeats the text because its caller is an author reading a diagnostic about a
 * literal they just wrote, and seeing the spelling is what makes the fix obvious. A value a
 * person *submitted* is a different caller: `asWireDecimalString` is that door.
 */
export function asDecimalString(text: string, path = ''): DecimalString {
  if (!isCanonicalDecimalText(text)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `not canonical decimal text: ${String(text)}`,
      path,
      'not canonical decimal text',
    );
  }
  return text;
}

/**
 * The wire constructor of the `DecimalString` brand: canonical decimal text as a submission
 * states it, refused with the path and the cause but never with the text.
 *
 * Both constructors accept exactly the same text; only the refusal differs. `asDecimalString`
 * echoes the value to the author who typed it, while this entry's caller is the wire reader
 * holding a value someone submitted — possibly for a field the artifact hides — and its
 * refusal is data: `evaluateSubmission` returns it as `detail`, which a backend may relay. The
 * path already names the seat the value was read from; repeating the text would add nothing an
 * operator can act on and everything a hidden field must not disclose.
 *
 * The path is required. A refusal about an untrusted value at no stated place is a refusal an
 * operator cannot trace, and the wire reader always knows the path it read.
 */
export function asWireDecimalString(text: string, path: string): DecimalString {
  if (!isCanonicalDecimalText(text)) {
    throw new AxiomError('ENGINE_ERROR', 'not canonical decimal text', path);
  }
  return text;
}

/**
 * Fixed-decimal text: a sign, a whole run without leading zeros, and at least one fraction digit
 * when a point is stated. This is the spelling a device API or a geocoder emits, before the
 * trailing fractional zeros of its fixed precision are removed.
 */
const FIXED_DECIMAL_TEXT_PATTERN: RegExp = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

/**
 * Total wire-canonical normalisation for fixed-decimal text: strips trailing fractional zeros
 * (removing the decimal point when all fractional digits are zero, as in `'10.00'` to `'10'`)
 * and normalises `-0`, `-0.0`, `-0.00` to `'0'`. Returns `undefined` for any input that is not
 * fixed-decimal text (empty text, whitespace, `+`, leading integer zeros, scientific notation,
 * a bare trailing decimal point such as `'12.'`, a leading point such as `'.5'`, non-finite
 * spellings, or non-strings).
 *
 * Normalising is purely textual, not numeric: `decimal.js` rounds at its working precision and
 * admits exponent notation, a leading `+` and leading zeros, so it would both lose digits a host
 * supplied and accept spellings this contract refuses. This helper is for host and UI boundaries
 * preparing fixed-precision text before wire submission; wire readers (`toWireValue`), ingestion
 * and canonical hashing never call it.
 */
export function normalizeDecimalString(text: string): DecimalString | undefined {
  if (typeof text !== 'string' || !FIXED_DECIMAL_TEXT_PATTERN.test(text)) {
    return undefined;
  }
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const point = unsigned.indexOf('.');
  const whole = point === -1 ? unsigned : unsigned.slice(0, point);
  const fraction = point === -1 ? '' : unsigned.slice(point + 1).replace(/0+$/, '');
  const canonical =
    fraction === ''
      ? // The whole run is `0` or a run starting with a non-zero digit, so this is the only zero.
        whole === '0'
        ? '0'
        : negative
          ? `-${whole}`
          : whole
      : negative
        ? `-${whole}.${fraction}`
        : `${whole}.${fraction}`;
  return isCanonicalDecimalText(canonical) ? canonical : undefined;
}

/**
 * The host-boundary constructor of the `DecimalString` brand: normalises fixed-decimal text a
 * device API or a geocoder states into the one canonical spelling, then refuses what cannot be a
 * value.
 *
 * Delegates to `normalizeDecimalString` and refuses anything outside fixed-decimal text with
 * `AxiomError`. The refusal states the path but never echoes the text, because a coordinate may
 * be a person's own location.
 */
export function canonicalizeDecimalText(text: string, path = ''): DecimalString {
  const normalized = normalizeDecimalString(text);
  if (normalized === undefined) {
    throw new AxiomError('ENGINE_ERROR', 'not fixed decimal text', path);
  }
  return normalized;
}

/**
 * Whether text's integer and fractional runs are both inside the exponent budget.
 *
 * The budget is a count of digits in the rendered text: at most `MAX_DECIMAL_EXPONENT` integer
 * digits and at most `MAX_DECIMAL_EXPONENT` fraction digits. In terms of the leading digit's
 * exponent that is `-MAX_DECIMAL_EXPONENT <= e <= MAX_DECIMAL_EXPONENT - 1`, which is the same
 * bound `exponentFitsRenderedText` applies to a decimal.js value. The same predicate decides
 * the refusal and the miss, so `parse_decimal` cannot answer a value the arithmetic cannot
 * carry: a value the renderers admit is a value every operand reader admits.
 */
function exponentWithinBudget(text: string): boolean {
  const unsigned = text.startsWith('-') ? text.slice(1) : text;
  const point = unsigned.indexOf('.');
  const whole = point === -1 ? unsigned.length : point;
  const fraction = point === -1 ? 0 : unsigned.length - point - 1;
  return whole <= MAX_DECIMAL_EXPONENT && fraction <= MAX_DECIMAL_EXPONENT;
}

/**
 * Whether a leading-digit exponent renders inside the budget.
 *
 * A decimal with exponent `e` has `e + 1` integer digits when `e >= 0`, and `-e` fraction digits
 * when `e < 0` (there is a single `0` before the point). So the text bound above is exactly
 * `e <= MAX_DECIMAL_EXPONENT - 1` and `e >= -MAX_DECIMAL_EXPONENT`. Checking this before
 * rendering is what keeps `pow(10, 4096)` from producing the 4,097-digit text `+`, `round` and
 * `parse_decimal` all refuse (`EXPR-11.1.2`).
 */
function exponentFitsRenderedText(exponent: number): boolean {
  return exponent <= MAX_DECIMAL_EXPONENT - 1 && exponent >= -MAX_DECIMAL_EXPONENT;
}

/** The one refusal for a value whose rendered text exceeds the exponent budget. */
function magnitudeExceeded(path: string): AxiomError {
  return new AxiomError(
    'ENGINE_ERROR',
    `decimal magnitude exceeds ${String(MAX_DECIMAL_EXPONENT)} digits before or after the point`,
    path,
  );
}

/**
 * Refuses text whose integer or fractional run is longer than the exponent budget, so a scale
 * that would make the scaling multiply enormous is refused before the arithmetic starts.
 */
function assertExponentWithinBudget(text: string, path: string): void {
  if (exponentWithinBudget(text)) return;
  throw magnitudeExceeded(path);
}

/**
 * Canonical decimal text the numeric budget can carry, or `undefined` when the text is
 * not one. `parse_decimal` answers from this rather than from a thrown refusal, so text a
 * caller typed is an ordinary `null` result and never an engine error
 *
 */
export function tryDecimalString(text: string): DecimalString | undefined {
  if (!isCanonicalDecimalText(text)) return undefined;
  if (!exponentWithinBudget(text)) return undefined;
  if (significantDigits(text) > DECIMAL_PRECISION) return undefined;
  return text;
}

/**
 * Parses text the brand already proved canonical, holding it to the literal budget.
 *
 * `parseDecimal` is the literal reader: the compiler uses it to refuse a literal the language
 * cannot carry. Arithmetic operands are different: a stored value the wire accepted must be
 * rounded or divided as the value it is, so those paths parse at a working precision derived
 * from the operand and apply the budget to the result instead.
 */
function parseCanonicalDecimal(text: DecimalString, path: string): Decimal {
  if (significantDigits(text) > DECIMAL_PRECISION) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `decimal carries more than ${DECIMAL_PRECISION} significant digits: ${text}`,
      path,
      `decimal carries more than ${String(DECIMAL_PRECISION)} significant digits`,
    );
  }
  // A literal is read by the same budget every operand reader applies, so the compiler cannot
  // admit a spelling arithmetic would later refuse (`tryDecimalString` and `toScaledInteger`).
  assertExponentWithinBudget(text, path);
  return new AxiomDecimal(text);
}

/** Parses canonical decimal text as a literal, refusing anything the literal budget cannot carry. */
export function parseDecimal(text: string, path = ''): Decimal {
  return parseCanonicalDecimal(asDecimalString(text, path), path);
}

/** Renders a finite decimal as canonical text, normalising `-0` to `0`. */
export function canonicalDecimal(value: Decimal, path = ''): DecimalString {
  if (!value.isFinite()) {
    throw new AxiomError('ENGINE_ERROR', 'decimal is not finite', path);
  }
  // The exponent is checked before rendering: `toFixed` on an out-of-range magnitude
  // would build the text this bound exists to refuse. The bound is the same one
  // `exponentWithinBudget` applies to canonical text, so this value is a valid operand.
  if (!exponentFitsRenderedText(value.e)) {
    throw magnitudeExceeded(path);
  }
  // Decimal#toFixed never uses exponential notation and drops trailing zeros.
  const text = value.isZero() ? '0' : value.toFixed();
  // The leading digit's exponent does not bound the fraction run: significant digits far from
  // the point render a run longer than the budget (a product of two wide operands is the case
  // that found this). The operand reader would refuse that text, so the renderer must too.
  if (!exponentWithinBudget(text)) {
    throw magnitudeExceeded(path);
  }
  // A result that needs more than 34 significant digits has no exact spelling in this
  // language, so it fails rather than being silently rounded to the working precision.
  // `round` and the explicit division path apply the same budget through `fromScaledInteger`; `pow` renders
  // through here.
  if (significantDigits(text) > DECIMAL_PRECISION) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `decimal result carries more than ${String(DECIMAL_PRECISION)} significant digits`,
      path,
    );
  }
  return asDecimalString(text, path);
}

const ROUNDING_MODE_NAMES: readonly RoundingMode[] = [
  'up',
  'down',
  'ceiling',
  'floor',
  'half_up',
  'half_even',
];

/**
 * Rounds a positive magnitude held as `quotient + remainder/divisor` to an integer under
 * `mode`. `negative` is the sign of the exact value; the caller has already shown the
 * remainder is below one unit and is non-zero.
 *
 * The six modes are decided over integers, so a result exactly at a tie is known rather than
 * inferred from a truncated decimal expansion.
 */
function roundMagnitude(
  quotient: bigint,
  remainder: bigint,
  divisor: bigint,
  mode: RoundingMode,
  negative: boolean,
): bigint {
  if (remainder === 0n) return quotient;
  const twice = remainder * 2n;
  switch (mode) {
    // Away from zero: the magnitude grows whatever the sign.
    case 'up':
      return quotient + 1n;
    // Toward zero: the truncated magnitude stands.
    case 'down':
      return quotient;
    case 'ceiling':
      return negative ? quotient : quotient + 1n;
    case 'floor':
      return negative ? quotient + 1n : quotient;
    case 'half_up':
      return twice >= divisor ? quotient + 1n : quotient;
    case 'half_even':
      if (twice > divisor) return quotient + 1n;
      if (twice < divisor) return quotient;
      return quotient % 2n === 0n ? quotient : quotient + 1n;
  }
}

/**
 * Rounds a decimal to `scale` fraction digits and renders the canonical result. An
 * unknown mode is refused rather than defaulted: a silent `half_up` would be a rounding
 * policy the artifact never declared.
 *
 * The operand is rounded as the exact integer it is, so a stored value above the result
 * budget is accepted and only the rendered result is held to 34 significant digits.
 */
export function roundDecimal(
  value: DecimalString,
  scale: number,
  mode: RoundingMode,
  path = '',
): DecimalString {
  if (!Number.isInteger(scale) || scale < 0 || scale > DECIMAL_PRECISION) {
    throw new AxiomError('ENGINE_ERROR', `scale out of range: ${String(scale)}`, path);
  }
  if (!ROUNDING_MODE_NAMES.includes(mode)) {
    throw new AxiomError('ENGINE_ERROR', `unknown rounding mode: ${String(mode)}`, path);
  }
  const { units, scale: current } = toScaledInteger(value, path);
  if (current <= scale) {
    // Fewer fraction digits than the target scale: the value is already that exact, and the
    // canonical render drops the padding.
    return fromScaledInteger({ units: units * 10n ** BigInt(scale - current), scale }, path);
  }
  const divisor = 10n ** BigInt(current - scale);
  const magnitude = units < 0n ? -units : units;
  const rounded = roundMagnitude(
    magnitude / divisor,
    magnitude % divisor,
    divisor,
    mode,
    units < 0n,
  );
  return fromScaledInteger({ units: units < 0n ? -rounded : rounded, scale }, path);
}

/**
 * The order of two digits strings of the same length: code-unit order is digit order.
 */
function compareDigitRuns(left: string, right: string): number {
  for (let index = 0; index < left.length; index += 1) {
    const a = left.charCodeAt(index);
    const b = right.charCodeAt(index);
    if (a !== b) return a < b ? -1 : 1;
  }
  return 0;
}

/**
 * Compares two unsigned canonical decimals by their digits. The integer run decides first
 * because canonical text has no leading zeros beyond `0` itself, so the longer run is the
 * larger magnitude; equal runs then compare digit by digit, and the fraction is compared as
 * a zero-padded run because a missing digit is a zero.
 */
function compareMagnitudes(left: string, right: string): number {
  const leftPoint = left.indexOf('.');
  const rightPoint = right.indexOf('.');
  const leftWhole = leftPoint === -1 ? left : left.slice(0, leftPoint);
  const rightWhole = rightPoint === -1 ? right : right.slice(0, rightPoint);
  if (leftWhole.length !== rightWhole.length) {
    return leftWhole.length < rightWhole.length ? -1 : 1;
  }
  const wholeOrder = compareDigitRuns(leftWhole, rightWhole);
  if (wholeOrder !== 0) return wholeOrder;
  const leftFraction = leftPoint === -1 ? '' : left.slice(leftPoint + 1);
  const rightFraction = rightPoint === -1 ? '' : right.slice(rightPoint + 1);
  const width = Math.max(leftFraction.length, rightFraction.length);
  for (let index = 0; index < width; index += 1) {
    const a = index < leftFraction.length ? leftFraction.charCodeAt(index) : 48;
    const b = index < rightFraction.length ? rightFraction.charCodeAt(index) : 48;
    if (a !== b) return a < b ? -1 : 1;
  }
  return 0;
}

/**
 * Exact comparison of two canonical decimals: negative when `a` sorts first, zero when they
 * are the same value, positive otherwise.
 *
 * Comparison is not arithmetic, so it applies no significant-digit budget: a canonical value
 * the wire accepted is compared as the digits it carries, and `x == x` holds for a value longer
 * than the 34-digit arithmetic result budget. The text is still validated, so a spelling the
 * brand never produced cannot be read as a value.
 */
export function compareDecimalTexts(a: DecimalString, b: DecimalString, path = ''): number {
  const left = asDecimalString(a, path);
  const right = asDecimalString(b, path);
  if (left === right) return 0;
  const leftNegative = left.startsWith('-');
  const rightNegative = right.startsWith('-');
  if (leftNegative !== rightNegative) return leftNegative ? -1 : 1;
  const order = compareMagnitudes(
    leftNegative ? left.slice(1) : left,
    rightNegative ? right.slice(1) : right,
  );
  return leftNegative ? -order : order;
}

interface ScaledInteger {
  readonly units: bigint;
  readonly scale: number;
}

/**
 * Splits canonical decimal text into an exact integer and its decimal scale. The text is
 * checked first: `BigInt('01')` would read as `1`, silently normalising a value whose
 * spelling is not canonical.
 */
function toScaledInteger(text: DecimalString, path: string): ScaledInteger {
  asDecimalString(text, path);
  // The bound is applied here, before any bigint exists: a value with 200 000 fraction digits
  // carries one significant digit, so the precision check admits it, and summing it against an
  // ordinary amount would then compute `10n ** 200000` per element.
  assertExponentWithinBudget(text, path);
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const point = unsigned.indexOf('.');
  const whole = point === -1 ? unsigned : unsigned.slice(0, point);
  const fraction = point === -1 ? '' : unsigned.slice(point + 1);
  const units = BigInt(`${whole}${fraction}`);
  return { units: negative ? -units : units, scale: fraction.length };
}

/**
 * Renders a scaled integer as canonical decimal text inside the exponent budget, or `undefined`
 * when the text would exceed it.
 *
 * The magnitude bound is a bound on the spelling rather than on the arithmetic, so the miss is
 * distinct from the 34-significant-digit result budget: an operation that answers `UNKNOWN` for
 * an over-budget result (`avg`, `median`) can ask whether the spelling fits instead of turning
 * that answer into an engine error.
 */
function renderScaledIntegerWithinBudget(
  { units, scale }: ScaledInteger,
  path = '',
): DecimalString | undefined {
  if (units === 0n) return asDecimalString('0', path);
  const negative = units < 0n;
  const magnitude = (negative ? -units : units).toString();
  const exponent = magnitude.length - scale - 1;
  if (!exponentFitsRenderedText(exponent)) return undefined;
  const digits = magnitude.padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale).replace(/0+$/, '');
  const text = fraction === '' ? whole : `${whole}.${fraction}`;
  const rendered = negative ? `-${text}` : text;
  // The pre-render guard checks the leading digit, which does not bound a fraction run whose
  // last significant digit sits far from the point. `+`, `*` and `-` render through here, so
  // without this a result could be text no operand reader accepts.
  if (!exponentWithinBudget(rendered)) return undefined;
  return asDecimalString(rendered, path);
}

/** Renders a scaled integer, refusing text that exceeds the exponent budget. */
function renderScaledInteger(scaled: ScaledInteger, path = ''): DecimalString {
  const text = renderScaledIntegerWithinBudget(scaled, path);
  if (text === undefined) throw magnitudeExceeded(path);
  return text;
}

function fromScaledInteger(scaled: ScaledInteger, path = ''): DecimalString {
  const text = renderScaledInteger(scaled, path);
  if (significantDigits(text) > DECIMAL_PRECISION) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `exact result carries more than ${DECIMAL_PRECISION} significant digits`,
      path,
    );
  }
  return text;
}

/**
 * Sums canonical decimals exactly, as an unreduced scaled integer.
 *
 * This is the *arithmetic*: no significant-digit budget is applied, because the budget belongs
 * to a result rather than to a total an operation later divides. `avg` over two 34-digit
 * decimals has a 35-digit total whose exact mean fits 34 digits; rendering the total here
 * would refuse a legal answer. The exponent bound still applies per operand.
 */
function sumScaledIntegers(values: readonly DecimalString[], path: string): ScaledInteger {
  let scale = 0;
  const scaled = values.map((value) => {
    const item = toScaledInteger(value, path);
    scale = Math.max(scale, item.scale);
    return item;
  });
  let total = 0n;
  for (const item of scaled) {
    total += item.units * 10n ** BigInt(scale - item.scale);
  }
  return { units: total, scale };
}

/**
 * Sums canonical decimals exactly. Accumulation is integer arithmetic over a common
 * scale rather than `Decimal#plus`, because the 34-digit constructor rounds mid-sum
 * and requires a budget overflow to fail instead of rounding.
 */
export function sumDecimalTexts(values: readonly DecimalString[], path = ''): DecimalString {
  return fromScaledInteger(sumScaledIntegers(values, path), path);
}

/** `-value` in canonical text, with negative zero normalised to `0`. */
export function negateDecimalText(value: DecimalString, path = ''): DecimalString {
  if (value === '0') return value;
  return asDecimalString(value.startsWith('-') ? value.slice(1) : `-${value}`, path);
}

/** `a - b` in canonical text: exact, so a 34-digit overflow fails rather than rounds. */
export function subtractDecimalTexts(
  minuend: DecimalString,
  subtrahend: DecimalString,
  path = '',
): DecimalString {
  return sumDecimalTexts([minuend, negateDecimalText(subtrahend, path)], path);
}

/** `a * b` in canonical text, exactly, through the same scaled-integer path as `+`/`-`. */
export function multiplyDecimalTexts(
  left: DecimalString,
  right: DecimalString,
  path = '',
): DecimalString {
  const a = toScaledInteger(left, path);
  const b = toScaledInteger(right, path);
  return fromScaledInteger({ units: a.units * b.units, scale: a.scale + b.scale }, path);
}

/** The decimal digit count of a positive bigint, one for zero. */
function digitCount(value: bigint): number {
  return value === 0n ? 1 : value.toString().length;
}

/**
 * `a / b` at the language's 34 significant digits, rounded once with `half_even`.
 *
 * The quotient is decided over the operands' exact scaled integers, so a repeating expansion
 * is rounded from the exact rational rather than from an already-rounded intermediate. The
 * operands are not rounded to the result budget before the division: only the rendered result
 * is held to 34 significant digits, exactly as `+`, `-` and `*` hold their results.
 *
 * This is the `/` operator's arithmetic. A stated number of fraction digits is a composition:
 * `round(a / b, places)`, or one of its named siblings.
 */
export function divideDecimalTexts(
  dividend: DecimalString,
  divisor: DecimalString,
  path = '',
): DecimalString {
  const a = toScaledInteger(dividend, path);
  const b = toScaledInteger(divisor, path);
  if (b.units === 0n) {
    throw new AxiomError('ENGINE_ERROR', '/ divisor is zero', path);
  }
  const numerator = a.units * 10n ** BigInt(b.scale);
  const denominator = b.units * 10n ** BigInt(a.scale);
  const negative = numerator < 0n !== denominator < 0n;
  const magnitudeNumerator = numerator < 0n ? -numerator : numerator;
  const magnitudeDenominator = denominator < 0n ? -denominator : denominator;
  if (magnitudeNumerator === 0n) return asDecimalString('0', path);
  // The leading digit's exponent, from digit counts rather than a binary float: the quotient
  // sits in [10^(e-1), 10^e), so one exact comparison fixes which side of the estimate it is on.
  let exponent = digitCount(magnitudeNumerator) - digitCount(magnitudeDenominator);
  const compareToEstimate =
    exponent >= 0
      ? magnitudeNumerator >= magnitudeDenominator * 10n ** BigInt(exponent)
      : magnitudeNumerator * 10n ** BigInt(-exponent) >= magnitudeDenominator;
  if (!compareToEstimate) exponent -= 1;
  const divideAt = (shift: number): bigint => {
    const scaledNumerator =
      shift >= 0 ? magnitudeNumerator * 10n ** BigInt(shift) : magnitudeNumerator;
    const scaledDenominator =
      shift >= 0 ? magnitudeDenominator : magnitudeDenominator * 10n ** BigInt(-shift);
    return roundMagnitude(
      scaledNumerator / scaledDenominator,
      scaledNumerator % scaledDenominator,
      scaledDenominator,
      'half_even',
      false,
    );
  };
  let shift = DECIMAL_PRECISION - 1 - exponent;
  let rounded = divideAt(shift);
  // Rounding 9.99… up to 10.0… carries one digit, so the exponent moves with it.
  if (rounded >= 10n ** BigInt(DECIMAL_PRECISION)) {
    exponent += 1;
    shift -= 1;
    rounded = divideAt(shift);
  }
  const signed = negative ? -rounded : rounded;
  const trailingExponent = exponent - DECIMAL_PRECISION + 1;
  if (trailingExponent >= 0) {
    return fromScaledInteger({ units: signed * 10n ** BigInt(trailingExponent), scale: 0 }, path);
  }
  return fromScaledInteger({ units: signed, scale: -trailingExponent }, path);
}

/**
 * `pow(a, b)` for a non-negative integer exponent: repeated multiplication through the same
 * exact path `*` uses. An intermediate or final result beyond 34 significant digits is
 * `ENGINE_ERROR`, exactly as the equivalent chain of `*` would be.
 */
export function powDecimalTexts(base: DecimalString, exponent: number, path = ''): DecimalString {
  if (!Number.isInteger(exponent) || exponent < 0) {
    throw new AxiomError('ENGINE_ERROR', 'pow requires a non-negative integer exponent', path);
  }
  if (exponent === 0) return asDecimalString('1', path);
  let result = asDecimalString('1', path);
  let factor = base;
  let remaining = exponent;
  while (remaining > 0) {
    if (remaining % 2 === 1) result = multiplyDecimalTexts(result, factor, path);
    remaining = Math.floor(remaining / 2);
    if (remaining > 0) factor = multiplyDecimalTexts(factor, factor, path);
  }
  return result;
}

/**
 * `a / b`, rounded to `scale` with `mode`; a zero divisor is `ENGINE_ERROR`.
 *
 * The operands are scaled integers, so the quotient is decided with integer division and the
 * remainder: no working precision, no double rounding. That keeps the exact-rational guarantee
 * for every operand the wire admits, and only the rendered result is held to the 34-digit
 * result budget.
 */
export function divideRoundDecimal(
  dividend: DecimalString,
  divisor: DecimalString,
  scale: number,
  mode: RoundingMode,
  path = '',
): DecimalString {
  if (!ROUNDING_MODE_NAMES.includes(mode)) {
    throw new AxiomError('ENGINE_ERROR', `unknown rounding mode: ${String(mode)}`, path);
  }
  if (!Number.isInteger(scale) || scale < 0 || scale > DECIMAL_PRECISION) {
    throw new AxiomError('ENGINE_ERROR', `scale out of range: ${String(scale)}`, path);
  }
  const a = toScaledInteger(dividend, path);
  const b = toScaledInteger(divisor, path);
  if (b.units === 0n) {
    throw new AxiomError('ENGINE_ERROR', 'divisor is zero', path);
  }
  // (A / 10^sa) / (B / 10^sb) * 10^scale = A * 10^(sb + scale) / (B * 10^sa).
  const numerator = a.units * 10n ** BigInt(b.scale + scale);
  const denominator = b.units * 10n ** BigInt(a.scale);
  const negative = numerator < 0n !== denominator < 0n;
  const magnitudeNumerator = numerator < 0n ? -numerator : numerator;
  const magnitudeDenominator = denominator < 0n ? -denominator : denominator;
  const rounded = roundMagnitude(
    magnitudeNumerator / magnitudeDenominator,
    magnitudeNumerator % magnitudeDenominator,
    magnitudeDenominator,
    mode,
    negative,
  );
  return fromScaledInteger({ units: negative ? -rounded : rounded, scale }, path);
}

/** A non-integer exponent must round inside six fraction digits. */
export const POW_EXPONENT_SCALE_LIMIT = 6;

/**
 * The working precision for one arithmetic operand: never below the result budget, and high
 * enough to hold every significant digit the wire admitted. An operand is not rounded down to
 * the result budget before it is used; only the rendered result is held to that budget.
 */
function operandPrecision(text: DecimalString): number {
  return Math.max(DECIMAL_PRECISION, significantDigits(text));
}

/**
 * Parses an arithmetic operand exactly at `precision`, refusing only a magnitude the exponent
 * bound cannot carry. The working precision is at least the operand's significant digits, so
 * the value is not rounded before the operation runs.
 *
 * The constructor comes from `decimal-precision.ts`, which caps what it keeps: the widths a
 * stored decimal can name are bounded only by the exponent budget, so a per-width cache is a
 * process-global map an untrusted record can grow.
 */
function parseWorkingDecimal(text: DecimalString, precision: number, path: string): Decimal {
  asDecimalString(text, path);
  assertExponentWithinBudget(text, path);
  const Working = workingDecimal(precision, DECIMAL_PRECISION, AxiomDecimal);
  return new Working(text);
}

/**
 * `x ^ y` computed at a working precision that holds the operands, then always rounded to
 * `scale` before it is returned. For operands inside the 34-digit budget this is the 34-digit
 * internal precision; a wider stored operand raises the working precision rather than being
 * rounded down. A negative base with a fractional exponent and a zero base with a negative
 * exponent have no exact decimal value, so they are `ENGINE_ERROR` rather than a silent `NaN`
 * or `Infinity`.
 */
export function powDecimal(
  base: DecimalString,
  exponent: DecimalString,
  scale: number,
  mode: RoundingMode,
  path = '',
): DecimalString {
  if (!ROUNDING_MODE_NAMES.includes(mode)) {
    throw new AxiomError('ENGINE_ERROR', `unknown rounding mode: ${String(mode)}`, path);
  }
  if (!Number.isInteger(scale) || scale < 0 || scale > DECIMAL_PRECISION) {
    throw new AxiomError('ENGINE_ERROR', `scale out of range: ${String(scale)}`, path);
  }
  // Each operand is held exactly, at its own width. The power is computed at the base's
  // working precision, so a wide exponent does not inflate the arithmetic.
  const power = parseWorkingDecimal(exponent, operandPrecision(exponent), path);
  if (!power.isInteger() && scale > POW_EXPONENT_SCALE_LIMIT) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `pow with a fractional exponent requires a scale of at most ${String(POW_EXPONENT_SCALE_LIMIT)}`,
      path,
    );
  }
  const result = parseWorkingDecimal(base, operandPrecision(base), path).pow(power);
  if (!result.isFinite()) {
    throw new AxiomError('ENGINE_ERROR', 'pow has no exact decimal result', path);
  }
  return canonicalDecimal(result.toDecimalPlaces(scale, ROUNDING_MODES[mode]), path);
}

/**
 * `pow(a, b)` when the exponent is fractional or negative: the power at the language's
 * arithmetic precision, rounded once to 34 significant digits with `half_even`.
 */
export function powToPrecisionDecimal(
  base: DecimalString,
  exponent: DecimalString,
  path = '',
): DecimalString {
  const power = parseWorkingDecimal(exponent, operandPrecision(exponent), path);
  const value = parseWorkingDecimal(base, operandPrecision(base), path).pow(power);
  if (!value.isFinite()) {
    throw new AxiomError('ENGINE_ERROR', 'pow has no exact decimal result', path);
  }
  return canonicalDecimal(
    value.toSignificantDigits(DECIMAL_PRECISION, ROUNDING_MODES.half_even),
    path,
  );
}

/**
 * `abs(x)`: the magnitude of a canonical decimal, exactly. Negating text is a sign flip, not an
 * arithmetic operation, so no digit is touched and a 34-digit operand stays 34 digits.
 */
export function absDecimalText(value: DecimalString, path = ''): DecimalString {
  asDecimalString(value, path);
  return value.startsWith('-') ? asDecimalString(value.slice(1), path) : value;
}

/**
 * `ceil(x)` / `floor(x)` at scale zero, as a canonical integer.
 *
 * The modes are the language's own: `ceiling` is toward positive infinity and `floor` toward
 * negative infinity, so `ceil(-2.1)` is `-2` and `floor(-2.1)` is `-3` (`EXPR-11.1.11`,
 * `EXPR-11.1.12`). `roundDecimal` already decides both over integers, so this is the one
 * rounding implementation with a domain cast on top: a result outside the canonical integer
 * range is an engine error rather than a lossy `Number`.
 */
function integralRounded(value: DecimalString, op: 'ceil' | 'floor', path: string): number {
  const rounded = roundDecimal(value, 0, op === 'ceil' ? 'ceiling' : 'floor', path);
  if (!INTEGER_TEXT_PATTERN.test(rounded)) {
    // Rounding at scale zero always renders an integer; a fraction here is a contract
    // violation in `roundDecimal`, not a value the caller can act on.
    throw new AxiomError('ENGINE_ERROR', `${op} produced a non-integer result`, path);
  }
  const result = Number(rounded);
  if (!isSafeInteger(result)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${op} result is outside the canonical integer range`,
      path,
    );
  }
  return result;
}

/** `ceil(x)`: the least integer not below `x`, toward positive infinity. */
export function ceilDecimal(value: DecimalString, path = ''): number {
  return integralRounded(asDecimalString(value, path), 'ceil', path);
}

/** `floor(x)`: the greatest integer not above `x`, toward negative infinity. */
export function floorDecimal(value: DecimalString, path = ''): number {
  return integralRounded(asDecimalString(value, path), 'floor', path);
}

/** Euclid's algorithm over the magnitudes the scaled-integer paths produce. */
function greatestCommonDivisor(left: bigint, right: bigint): bigint {
  let a = left < 0n ? -left : left;
  let b = right;
  while (b !== 0n) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a;
}

/**
 * `sum(values) / values.length` as exact decimal text, or `undefined` when the quotient has no
 * finite base-10 expansion the language can carry: a reduced denominator with a prime factor
 * other than `2` or `5`, the exponent budget, or the 34-significant-digit result budget.
 * The language carries exact decimals, so an average that cannot be written down exactly is
 * undecided rather than rounded: `avg([1, 2, 2])` is `UNKNOWN`, and an author who wants a
 * stated precision writes `round(sum(xs) / count(xs), places)` (`EXPR-10.2.7`). The
 * test is arithmetic on the reduced fraction, not a float approximation: the denominator of
 * an exact decimal may divide only by `2` and `5`.
 *
 * An empty list has no count to divide by, so the caller answers `UNKNOWN` before this runs.
 */
export function exactAverageDecimalTexts(
  values: readonly DecimalString[],
  path = '',
): DecimalString | undefined {
  if (values.length === 0) return undefined;
  // The total is an intermediate: it may carry one more digit than the 34-digit result
  // budget and still have an exact mean inside it (`999…9` twice has `1999…8` as its total
  // and `999…9` as its mean). Only the rendered quotient meets the budget.
  const { units, scale } = sumScaledIntegers(values, path);
  if (units === 0n) return asDecimalString('0', path);
  let numerator = units;
  let denominator = BigInt(values.length) * 10n ** BigInt(scale);
  const divisor = greatestCommonDivisor(numerator, denominator);
  numerator /= divisor;
  denominator /= divisor;
  // The reduced denominator is what the render divides by; the factor walk below consumes its
  // copy to learn how many fraction digits it needs, so the original is kept.
  const reducedDenominator = denominator;
  let twos = 0;
  let fives = 0;
  while (denominator % 2n === 0n) {
    denominator /= 2n;
    twos += 1;
  }
  while (denominator % 5n === 0n) {
    denominator /= 5n;
    fives += 1;
  }
  // Any other prime factor repeats forever in base 10, so no decimal spelling exists.
  if (denominator !== 1n) return undefined;
  const digits = Math.max(twos, fives);
  // `10^digits` carries enough powers of both primes, so this division is exact. The fraction
  // run may exceed 34 digits while the significant digits fit — a small mean with many leading
  // fractional zeros is the case that found this — so only the rendered value's significant
  // digits and exponent budget decide the answer.
  const rendered = renderScaledIntegerWithinBudget(
    {
      units: (numerator * 10n ** BigInt(digits)) / reducedDenominator,
      scale: digits,
    },
    path,
  );
  if (rendered === undefined) return undefined;
  return significantDigits(rendered) > DECIMAL_PRECISION ? undefined : rendered;
}

/**
 * `(a + b) / 2`, exactly. Halving appends one fraction digit and multiplies the magnitude by
 * five, so a midpoint always terminates; `undefined` when the midpoint's rendered text exceeds
 * the exponent budget or needs more than the 34-digit result budget (`EXPR-10.2.8`), which the
 * caller answers as `UNKNOWN` rather than an engine error. The sum is an intermediate and
 * carries no budget of its own.
 */
function midpointDecimalTexts(
  first: DecimalString,
  second: DecimalString,
  path = '',
): DecimalString | undefined {
  const total = sumScaledIntegers([first, second], path);
  if (total.units === 0n) return asDecimalString('0', path);
  const rendered = renderScaledIntegerWithinBudget(
    { units: total.units * 5n, scale: total.scale + 1 },
    path,
  );
  if (rendered === undefined) return undefined;
  return significantDigits(rendered) > DECIMAL_PRECISION ? undefined : rendered;
}

/**
 * `median(values)`: the middle value of the canonical decimal order, or the exact midpoint of
 * the two middle values for an even count.
 *
 * Ordering is `compareDecimalTexts`, the exact decimal comparison `==` and `<` already use, so
 * no value passes through a binary float and two spellings of one amount cannot split a list.
 * An empty list has no element to choose, so the caller answers `UNKNOWN`.
 */
export function medianDecimalTexts(
  values: readonly DecimalString[],
  path = '',
): DecimalString | undefined {
  if (values.length === 0) return undefined;
  const ordered = [...values].sort((left, right) => compareDecimalTexts(left, right, path));
  const middle = Math.floor(ordered.length / 2);
  if (ordered.length % 2 === 1) return ordered[middle];
  const lower = ordered[middle - 1];
  const upper = ordered[middle];
  if (lower === undefined || upper === undefined) return undefined;
  return midpointDecimalTexts(lower, upper, path);
}

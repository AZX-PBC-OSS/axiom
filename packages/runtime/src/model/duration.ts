import { AxiomError } from './errors.js';
import { isSafeInteger } from './integer.js';
import { isRecord } from './guards.js';
import type { DurationUnit } from './types.js';
import { DURATION_UNITS, isDurationUnit } from './types.js';

/**
 * A length of time, `spec/semantics/model-v1.md` `MODEL-2.1.24`.
 *
 * The value carries its unit, so every operation either proves both operands name one unit or
 * refuses. v1 defines no conversion between minutes, hours and seconds: the two explicit
 * conversions are `duration_minutes` and `duration_seconds`, and `add`/`sum`/comparison do not
 * convert.
 */

/** A duration value the engine has read and checked. */
export interface DurationLike {
  readonly amount: number;
  readonly unit: DurationUnit;
}

/** The canonical duration value, read from a value the engine produced. */
export function toDurationValue(value: unknown, path = ''): DurationLike {
  if (!isRecord(value)) {
    throw new AxiomError('ENGINE_ERROR', 'duration must be an object', path);
  }
  const missing = ['amount', 'unit'].filter((member) => !Object.hasOwn(value, member));
  if (missing.length > 0) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `duration is missing required member \`${missing[0] ?? ''}\``,
      path,
    );
  }
  const extra = Object.keys(value)
    .filter((member) => member !== 'amount' && member !== 'unit')
    .sort()[0];
  if (extra !== undefined) {
    throw new AxiomError('ENGINE_ERROR', `duration declares undeclared member \`${extra}\``, path);
  }
  const amount = value['amount'];
  if (typeof amount !== 'number' || !isSafeInteger(amount) || amount < 0) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'duration amount must be a whole number at least zero',
      path,
    );
  }
  const unit = value['unit'];
  if (!isDurationUnit(unit)) {
    const choices = `${DURATION_UNITS.slice(0, -1).join(', ')} or ${DURATION_UNITS.at(-1) ?? ''}`;
    throw new AxiomError('ENGINE_ERROR', `duration unit must be ${choices}`, path);
  }
  return { amount, unit };
}

/** Whether two durations name one unit, refusing a mix rather than converting it. */
function assertSameDurationUnit(left: DurationLike, right: DurationLike, path: string): void {
  if (left.unit !== right.unit) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `duration operands differ in unit: ${left.unit} and ${right.unit}; v1 defines no unit conversion`,
      path,
    );
  }
}

/** The exact sum of two durations of one unit. */
export function durationAdd(left: DurationLike, right: DurationLike, path = ''): DurationLike {
  const a = toDurationValue(left, path);
  const b = toDurationValue(right, path);
  assertSameDurationUnit(a, b, path);
  const amount = a.amount + b.amount;
  if (!Number.isSafeInteger(amount)) {
    throw new AxiomError('ENGINE_ERROR', 'duration sum overflows the canonical range', path);
  }
  return { amount, unit: a.unit };
}

/** The exact difference of two durations of one unit; a negative length is refused. */
export function durationSub(left: DurationLike, right: DurationLike, path = ''): DurationLike {
  const a = toDurationValue(left, path);
  const b = toDurationValue(right, path);
  assertSameDurationUnit(a, b, path);
  const amount = a.amount - b.amount;
  if (amount < 0) {
    throw new AxiomError('ENGINE_ERROR', 'a duration cannot be negative', path);
  }
  return { amount, unit: a.unit };
}

/** The order of two durations of one unit; a mixed pair is refused rather than compared. */
export function compareDurations(left: unknown, right: unknown, path = ''): number {
  const a = toDurationValue(left, path);
  const b = toDurationValue(right, path);
  assertSameDurationUnit(a, b, path);
  if (a.amount === b.amount) return 0;
  return a.amount < b.amount ? -1 : 1;
}

/**
 * One amount multiplied into the integer domain, or a refusal.
 *
 * A duration amount is a safe integer and the conversion factor is exact, so the product is
 * computed in BigInt: a `number` product above `2^53` rounds silently, and a rounded minute count
 * is a plausible wrong answer in the report rather than a refusal. `EXPR-11.1.2` asks for the
 * refusal.
 */
function scaledAmount(amount: number, factor: number, path: string, operation: string): number {
  const product = BigInt(amount) * BigInt(factor);
  if (product > MAX_SAFE || product < MIN_SAFE) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${operation} is outside the integer domain: ${String(amount)} x ${String(factor)}`,
      path,
    );
  }
  return Number(product);
}

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);

/** The amount as a whole number of minutes; an explicit conversion, never an implicit one. */
export function durationMinutes(value: unknown, path = ''): number {
  const duration = toDurationValue(value, path);
  switch (duration.unit) {
    case 'minutes':
      return duration.amount;
    case 'hours':
      return scaledAmount(duration.amount, 60, path, 'duration_minutes');
    case 'seconds': {
      const remainder = duration.amount % 60;
      if (remainder !== 0) {
        const wholeMinutes = (duration.amount - remainder) / 60;
        throw new AxiomError(
          'ENGINE_ERROR',
          `duration_minutes cannot state ${String(duration.amount)} seconds as a whole number of minutes; ${String(duration.amount)} seconds is ${String(wholeMinutes)} ${wholeMinutes === 1 ? 'minute' : 'minutes'} and ${String(remainder)} ${remainder === 1 ? 'second' : 'seconds'}`,
          path,
        );
      }
      return duration.amount / 60;
    }
  }
}

/** The amount as a whole number of seconds; an explicit conversion, never an implicit one. */
export function durationSeconds(value: unknown, path = ''): number {
  const duration = toDurationValue(value, path);
  switch (duration.unit) {
    case 'seconds':
      return duration.amount;
    case 'minutes':
      return scaledAmount(duration.amount, 60, path, 'duration_seconds');
    case 'hours':
      return scaledAmount(duration.amount, 3600, path, 'duration_seconds');
  }
}

/** Whole minutes from `from` to `to`, `to - from`; the pair must name one unit. */
export function minutesBetweenDurations(from: unknown, to: unknown, path = ''): number {
  const a = toDurationValue(from, path);
  const b = toDurationValue(to, path);
  assertSameDurationUnit(a, b, path);
  // Exact in BigInt: the difference and the hour scale can both leave the safe range, and BigInt
  // division truncates toward zero, which is the whole-minute answer `minutes_between` declares.
  const delta = BigInt(b.amount) - BigInt(a.amount);
  const scaled = a.unit === 'seconds' ? delta / 60n : a.unit === 'hours' ? delta * 60n : delta;
  if (scaled > MAX_SAFE || scaled < MIN_SAFE) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `minutes_between is outside the integer domain: ${String(a.amount)} to ${String(b.amount)}`,
      path,
    );
  }
  const minutes = Number(scaled);
  // `Math.trunc` on a negative fraction yields `-0`, which is outside `WireValue` and seals a
  // report the runtime's own reader refuses. Zero is zero.
  return minutes === 0 ? 0 : minutes;
}

/** The zero of one unit, for `sum` over a single-unit duration list. */
export function durationZero(unit: DurationUnit): DurationLike {
  return { amount: 0, unit };
}

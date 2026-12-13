import { AxiomError, assertNever } from '../model/errors.js';
import type {
  DecimalString,
  ExprOperator,
  LiteralDomain,
  MoneyValue,
  RoundingMode,
  Undetermined,
} from '../model/types.js';
import { INTEGER_TEXT_PATTERN, isUndetermined, UNKNOWN } from '../model/types.js';
import { addMinutesToTime, minutesBetweenTimes, TIME_PATTERN } from '../model/time.js';
import { durationMinutes, durationSeconds, minutesBetweenDurations } from '../model/duration.js';
import { isRecord, isSafeInteger, wireMembers } from '../model/values.js';
import { compareByDomain, equalByDomain } from './ordering.js';
import type { DomainedValue } from './ordering.js';
import { distinctElements, reverseElements, sliceElements, sortElements } from './sequences.js';
import type { SequenceAlgebra, SequenceElement } from './sequences.js';
import {
  absDecimalText,
  asDecimalString,
  ceilDecimal,
  floorDecimal,
  powDecimalTexts,
  powToPrecisionDecimal,
  roundDecimal,
  tryDecimalString,
} from './decimal.js';
import { isE164PhoneNumber, isEmailAddress, isHttpUrl } from './validation.js';
import {
  addMinutesToInstant,
  civilDateOfInstant,
  minutesBetweenInstants,
  parseInstant,
  startOfDayInstant,
} from './instant.js';
import { sumDecimals } from './logic.js';
import { moneyAmountText, moneyFromMinor, moneyMinor, toMoneyValue } from './money.js';
import { compilePattern, matchCompiledPattern } from './pattern.js';
import {
  asciiLower,
  asciiUpper,
  codePointLength,
  indexOfCodePoints,
  replaceAllLiteral,
  splitLiteral,
  substringCodePoints,
  trimAsciiWhitespace,
} from './strings.js';
import { averageValue, firstValue, lastValue, medianValue, modeValue } from './reduce.js';
import { matchRegex, regexRefusalError } from './regex.js';
import {
  addDays,
  addMonths,
  addYears,
  daysBetween,
  daysFromCivil,
  formatPlainDate,
  monthsBetween,
  parsePlainDate,
} from './plain-date.js';

import type { RuntimeValue } from './runtime-value.js';
export type { RuntimeValue } from './runtime-value.js';

/**
 * Whether a runtime value is a list.
 *
 * The elements may each be one of the two sentinels: a list node folds an absent member to
 * `UNKNOWN`, and a documentation example may write a sentinel item. The refinement therefore
 * stays `RuntimeValue`, where `isWireArray` would claim every element had already passed the
 * wire contract.
 */
function isRuntimeList(value: RuntimeValue): value is readonly RuntimeValue[] {
  return Array.isArray(value);
}

/**
 * The built-ins this module answers from evaluated arguments alone. The compiled language
 * defines more (`BuiltinOperator`): the evaluator answers the aggregates, `present`,
 * `is_relevant`, `is_unique`, `digest`, the dataset lookups and the gate-only built-ins
 * itself, because each needs something an argument value does not carry — a member's
 * declared domain, the list a key path is read inside, or the identity of a covered
 * target.
 *
 * The tuple is the single source: the union is derived from it, the set used by
 * `isImplementedOperator` is derived from it, and `applyBuiltin` ends with `assertNever`,
 * so a name added here without a case is a compile error rather than a runtime refusal.
 */
export const IMPLEMENTED_OPERATORS = [
  'len',
  'lower',
  'upper',
  'trim',
  'starts_with',
  'ends_with',
  'contains',
  'ascii_match',
  'is_email',
  'is_phone',
  'is_url',
  'empty',
  'between',
  'sum',
  'to_decimal',
  'to_string',
  'parse_integer',
  'parse_decimal',
  'round',
  'round_up',
  'round_down',
  'round_even',
  'pow',
  'money_minor',
  'money_from_minor',
  'money_currency',
  'money_scale',
  'add_days',
  'add_months',
  'add_minutes',
  'days_between',
  'months_between',
  'minutes_between',
  'duration_minutes',
  'duration_seconds',
  'rule_ok_in',
  'no_blocking_in',
  'required_in',
  'abs',
  'ceil',
  'floor',
  'avg',
  'median',
  'first',
  'last',
  'replace',
  'split',
  'join',
  'substring',
  'index_of',
  'add_years',
  'start_of_day',
  'civil_date',
  'matches',
  'mode',
  'concat',
  'year',
  'month',
  'day',
  'weekday',
  'parse_date',
  'parse_instant',
  'sort',
  'slice',
  'distinct',
  'reverse',
] as const;

export type ImplementedOperator = (typeof IMPLEMENTED_OPERATORS)[number];

const IMPLEMENTED_OPERATOR_SET: ReadonlySet<string> = new Set(IMPLEMENTED_OPERATORS);

/** Whether the evaluator answers this operator from its argument values alone. */
export function isImplementedOperator(op: string): op is ImplementedOperator {
  return IMPLEMENTED_OPERATOR_SET.has(op);
}

const ROUNDING_MODES: readonly RoundingMode[] = [
  'up',
  'down',
  'ceiling',
  'floor',
  'half_up',
  'half_even',
];

/** An integer power by repeated squaring: exact until the canonical range is left. */
export function integerPower(base: number, exponent: number, path = ''): number {
  if (!Number.isInteger(exponent) || exponent < 0) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'pow requires a non-negative integer exponent; write `round(a / b, places)` for a negative power',
      path,
    );
  }
  if (!isSafeInteger(base)) {
    throw new AxiomError('ENGINE_ERROR', 'pow requires an exact integer base', path);
  }
  let result = 1n;
  let factor = BigInt(base);
  const boundary = BigInt(Number.MAX_SAFE_INTEGER);
  const outside = (value: bigint): boolean => value > boundary || value < -boundary;
  let remaining = exponent;
  while (remaining > 0) {
    if (remaining % 2 === 1) {
      result *= factor;
      if (outside(result)) {
        throw new AxiomError(
          'ENGINE_ERROR',
          'pow integer result overflows the canonical range',
          path,
        );
      }
    }
    remaining = Math.floor(remaining / 2);
    if (remaining > 0) {
      factor *= factor;
      if (outside(factor)) {
        throw new AxiomError(
          'ENGINE_ERROR',
          'pow integer result overflows the canonical range',
          path,
        );
      }
    }
  }
  return Number(result);
}

/**
 * The non-negative integer an exponent names, or `undefined` when it names none.
 *
 * An exponent the artifact declares `decimal` arrives as canonical text even when its value is
 * a whole number. It takes the same repeated-squaring path a JavaScript number takes, so
 * `pow(1.000…1, 2)` refuses an inexact result whether the `2` was spelled as an integer or as
 * decimal text. Text that is not a canonical integer, a negative integer, and an integer
 * outside the safe range all take the working-precision path.
 */
function integerExponentOf(exponent: number | string): number | undefined {
  if (typeof exponent === 'number') {
    return Number.isInteger(exponent) && exponent >= 0 ? exponent : undefined;
  }
  if (!INTEGER_TEXT_PATTERN.test(exponent)) return undefined;
  const value = Number(exponent);
  return isSafeInteger(value) && value >= 0 ? value : undefined;
}

/**
 * `pow(a, b)` at the language's arithmetic precision: an integer base stays an integer, a
 * decimal base stays exact decimal text, and both follow the multiplication rule `*` uses.
 */
export function numericPower(
  base: number | string,
  exponent: number | string,
  path = '',
): number | string {
  const integerExponent = integerExponentOf(exponent);
  if (integerExponent !== undefined) {
    if (typeof base === 'number') return integerPower(base, integerExponent, path);
    return powDecimalTexts(asDecimalString(base, path), integerExponent, path);
  }
  return powToPrecisionDecimal(
    asDecimalString(typeof base === 'number' ? String(base) : base, path),
    asDecimalString(typeof exponent === 'number' ? String(exponent) : exponent, path),
    path,
  );
}

function ensureArity(
  op: ExprOperator,
  args: readonly unknown[],
  arity: number,
  path: string,
): void {
  if (args.length !== arity) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${op} takes ${String(arity)} arguments but received ${String(args.length)}`,
      path,
    );
  }
}

/**
 * One undetermined operand already decided the result ( "propagates"),
 * with `UNKNOWN` winning over `DEFERRED`. A `null` operand is the empty
 * value, which these built-ins lift to `UNKNOWN` rather than substituting zero or text
 * and an empty local reading wins over a deferred one for the same
 * reason.
 */
function propagated(args: readonly RuntimeValue[]): Undetermined | undefined {
  let deferred: Undetermined | undefined;
  for (const arg of args) {
    if (arg === null) return UNKNOWN;
    if (!isUndetermined(arg)) continue;
    if (arg.undetermined === 'UNKNOWN') return arg;
    deferred = arg;
  }
  return deferred;
}

/**
 * A canonical integer parsed from text, or `null` when the text is not one.
 *
 * `INTEGER_TEXT_PATTERN` is the one authority for the spelling — no leading `+`, no leading
 * zeros beyond `0`, never `-0` — so a text the operand reader accepts is exactly a text this
 * parse names. A value outside `EXPR-5.1.2`'s range is an ordinary miss, never a raised error.
 */
function parseIntegerText(text: string): number | null {
  if (!INTEGER_TEXT_PATTERN.test(text)) return null;
  const value = Number(text);
  return isSafeInteger(value) ? value : null;
}

function decimalArgument(value: RuntimeValue, op: ExprOperator, path: string): DecimalString {
  if (typeof value === 'number') {
    if (!isSafeInteger(value)) {
      throw new AxiomError('ENGINE_ERROR', `${op} requires an exact decimal operand`, path);
    }
    return asDecimalString(String(value), path);
  }
  if (typeof value === 'string') return asDecimalString(value, path);
  throw new AxiomError('ENGINE_ERROR', `${op} requires a decimal operand`, path);
}

function integerArgument(value: RuntimeValue, op: ExprOperator, path: string): number {
  if (typeof value === 'number' && isSafeInteger(value)) return value;
  if (typeof value === 'string' && INTEGER_TEXT_PATTERN.test(value)) {
    const parsed = Number(value);
    if (isSafeInteger(parsed)) return parsed;
  }
  throw new AxiomError('ENGINE_ERROR', `${op} requires an integer operand`, path);
}

/**
 * Whether a runtime value has the duration shape. The built-in dispatching `minutes_between` has
 * no declared domain, so the value's own shape selects the family: two duration records are a
 * length pair, two clock strings are a time pair, and anything else is an instant pair.
 */
function isDurationShaped(value: RuntimeValue): boolean {
  if (isUndetermined(value)) return false;
  const members = wireMembers(value);
  return (
    members !== undefined &&
    typeof members['amount'] === 'number' &&
    typeof members['unit'] === 'string'
  );
}

function stringArgument(value: RuntimeValue, op: ExprOperator, path: string): string {
  if (typeof value !== 'string') {
    throw new AxiomError('ENGINE_ERROR', `${op} requires a text operand`, path);
  }
  return value;
}

function roundingModeArgument(value: RuntimeValue, path: string): RoundingMode {
  const mode = ROUNDING_MODES.find((candidate) => candidate === value);
  if (mode === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `rounding mode must be one of ${ROUNDING_MODES.join(', ')}`,
      path,
    );
  }
  return mode;
}

function moneyArgument(value: RuntimeValue, op: ExprOperator, path: string): MoneyValue {
  if (!isRecord(value)) {
    throw new AxiomError('ENGINE_ERROR', `${op} requires a money operand`, path);
  }
  return toMoneyValue(value, path);
}

/** Reads a decimal-typed element of an aggregate operand. */
function elementArgument(value: RuntimeValue, op: ExprOperator, path: string): DecimalString {
  if (isUndetermined(value)) {
    throw new AxiomError('ENGINE_ERROR', `${op} reached an undetermined element`, path);
  }
  return decimalArgument(value, op, path);
}

/** The declared domains a value-only call may know about its arguments. */
export interface BuiltinOperandDomains {
  /** The declared domain of each argument, where the caller holds one. */
  readonly domains?: readonly (LiteralDomain | undefined)[];
  /**
   * The declared domain of each element of a list argument. A documentation example states
   * its literals, so `sort([decimal "9", decimal "10"])` orders numerically there exactly as
   * the compiled evaluator does with the list's element domains.
   */
  readonly elementDomains?: readonly (LiteralDomain | undefined)[];
}

/**
 * The elements of a list operand for `sort`, `slice`, `distinct` and `reverse`.
 *
 * An element this device cannot decide aborts the whole answer with that sentinel: a list
 * missing one member is not a sorted, deduplicated or reversed form of the input. Each kept
 * element carries the declared element domain the caller stated, which is what makes a
 * decimal list order numerically in the value-only door too.
 */
function sequenceOperand(
  op: ImplementedOperator,
  args: readonly RuntimeValue[],
  operandDomains: BuiltinOperandDomains,
  path: string,
): readonly SequenceElement[] | Undetermined {
  ensureArity(op, args, op === 'slice' ? 3 : 1, path);
  const operand = args[0];
  if (operand === undefined || operand === null) return UNKNOWN;
  if (isUndetermined(operand)) return operand;
  if (!isRuntimeList(operand)) {
    throw new AxiomError('ENGINE_ERROR', `${op} requires a list`, path);
  }
  const elements: SequenceElement[] = [];
  let deferred: Undetermined | undefined;
  for (const [index, element] of operand.entries()) {
    if (isUndetermined(element)) {
      if (element.undetermined === 'UNKNOWN') return element;
      deferred ??= element;
      continue;
    }
    elements.push({ value: element, domain: operandDomains.elementDomains?.[index] });
  }
  if (deferred !== undefined) return deferred;
  return elements;
}

/**
 * The ISO 8601 weekday of a civil date: Monday is 1 and Sunday is 7.
 *
 * The derivation is a day count, not a host `Date`: `daysFromCivil` puts 1970-01-01 (a
 * Thursday) at zero, so adding three and taking the residue names Thursday as 4.
 */
function weekdayOf(date: {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}): number {
  const sinceEpoch = daysFromCivil(date.year, date.month, date.day);
  return ((((sinceEpoch + 3) % 7) + 7) % 7) + 1;
}

/**
 * Applies one built-in to already-evaluated arguments. This is the single place the
 * walking-skeleton operators are implemented: `evaluate` dispatches compiled `call`
 * nodes here, and a docs example executor reaches the same behaviour rather than a
 * second copy of it.
 *
 * `operandDomains` is the caller's statement of what it knows: a compiled artifact passes
 * the domains its declarations pin, and a documentation example passes its literals'. A
 * caller that states nothing gets the value-only reading, never a guess that a string is a
 * number.
 */
export function applyBuiltin(
  op: ImplementedOperator,
  args: readonly RuntimeValue[],
  path = '',
  operandDomains: BuiltinOperandDomains = {},
): RuntimeValue {
  switch (op) {
    case 'sum': {
      ensureArity(op, args, 1, path);
      const operand = args[0];
      if (operand === undefined)
        throw new AxiomError('ENGINE_ERROR', `${op} requires a list`, path);
      if (isUndetermined(operand)) return operand;
      if (operand === null) return UNKNOWN;
      if (!isRuntimeList(operand)) {
        throw new AxiomError('ENGINE_ERROR', `${op} requires a list`, path);
      }
      return sumDecimals(
        operand.map((element) =>
          isUndetermined(element)
            ? element
            : element === null
              ? UNKNOWN
              : elementArgument(element, op, path),
        ),
        path,
      );
    }
    case 'between': {
      // Arity first: a call with the wrong width is refused even when an operand is
      // undetermined, because the shape is wrong whatever the value would have been.
      ensureArity(op, args, 3, path);
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      const value = args[0];
      const low = args[1];
      const high = args[2];
      if (value === undefined || low === undefined || high === undefined) {
        throw new AxiomError('ENGINE_ERROR', 'between requires three operands', path);
      }
      if (value === null || low === null || high === null) return UNKNOWN;
      const domains = operandDomains.domains;
      const at = (index: number, argument: RuntimeValue): DomainedValue => ({
        value: argument,
        domain: domains?.[index],
      });
      // The language's own order (`EXPR-6.1.14`), stated once in `ordering.ts`: numeric across
      // integer/decimal, money by currency and scale, quantity by unit, text and dates by code
      // point. Comparing the canonical spellings as JavaScript text answered `false` for
      // `between(decimal "10", decimal "9", decimal "20")` and refused a money operand the
      // compiler had admitted.
      const lower = compareByDomain(at(1, low), at(0, value), path);
      const upper = compareByDomain(at(0, value), at(2, high), path);
      if (lower === undefined || upper === undefined) {
        throw new AxiomError('ENGINE_ERROR', 'between requires comparable operands', path);
      }
      return lower <= 0 && upper <= 0;
    }
    case 'len': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      const operand = args[0] ?? null;
      if (typeof operand === 'string') return codePointLength(operand);
      if (isRuntimeList(operand)) return operand.length;
      throw new AxiomError('ENGINE_ERROR', 'len requires a text or list operand', path);
    }
    case 'lower':
    case 'upper': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      const text = stringArgument(args[0] ?? null, op, path);
      return op === 'lower' ? asciiLower(text) : asciiUpper(text);
    }
    case 'trim': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      return trimAsciiWhitespace(stringArgument(args[0] ?? null, op, path));
    }
    case 'is_email':
    case 'is_phone':
    case 'is_url': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      const text = stringArgument(args[0] ?? null, op, path);
      if (op === 'is_email') return isEmailAddress(text);
      return op === 'is_phone' ? isE164PhoneNumber(text) : isHttpUrl(text);
    }
    case 'empty': {
      ensureArity(op, args, 1, path);
      const operand = args[0];
      // `empty` asks whether a value has content. An explicit `null`, empty text and an
      // empty list have none; a zero and a false are values the author recorded, so answering
      // `true` for them would make a meaningful `0` indistinguishable from nothing. A sentinel
      // decides the question rather than answering `false`; absence is a property of a path, so
      // that answer — and the access refusal — belong to the evaluator.
      if (isUndetermined(operand)) return operand;
      return operand === null || operand === '' || (Array.isArray(operand) && operand.length === 0);
    }
    case 'to_decimal': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      return decimalArgument(args[0] ?? null, op, path);
    }
    case 'to_string': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      const operand = args[0] ?? null;
      // A decimal, a date and an instant are already canonical text on the wire, so the
      // cast renders the domains that are not text and passes text through. Money renders
      // its amount at its declared scale through the one display formatter.
      if (typeof operand === 'string') return operand;
      if (typeof operand === 'boolean') return operand ? 'true' : 'false';
      if (typeof operand === 'number' && isSafeInteger(operand)) {
        return String(operand);
      }
      if (operand !== null && typeof operand === 'object' && !isRuntimeList(operand)) {
        const members = operand as Readonly<Record<string, unknown>>;
        if ('minor' in members || 'currency' in members || 'scale' in members) {
          const money = toMoneyValue(members, path);
          const text = moneyAmountText(money.minor, money.scale);
          if (text === undefined) {
            throw new AxiomError('ENGINE_ERROR', 'money amount is not canonical', path);
          }
          return text;
        }
      }
      throw new AxiomError('ENGINE_ERROR', 'to_string requires a scalar operand', path);
    }
    case 'parse_integer': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      return parseIntegerText(stringArgument(args[0] ?? null, op, path));
    }
    case 'parse_decimal': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      return tryDecimalString(stringArgument(args[0] ?? null, op, path)) ?? null;
    }
    case 'starts_with':
    case 'ends_with': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      const text = stringArgument(args[0] ?? null, op, path);
      const prefix = stringArgument(args[1] ?? null, op, path);
      return op === 'starts_with' ? text.startsWith(prefix) : text.endsWith(prefix);
    }
    case 'contains': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      // The list form is answered by the evaluator, which keeps each member's declared
      // domain; this path is the literal substring test of.
      const text = stringArgument(args[0] ?? null, op, path);
      const part = stringArgument(args[1] ?? null, op, path);
      return text.includes(part);
    }
    case 'ascii_match': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      const subject = stringArgument(args[0] ?? null, op, path);
      const source = stringArgument(args[1] ?? null, op, path);
      // A pattern the compiler could not see (it arrived as a value) is still refused
      // before matching, and as a runtime failure the report can carry.
      let pattern;
      try {
        pattern = compilePattern(source);
      } catch (error) {
        if (!(error instanceof AxiomError)) throw error;
        // The operator is not a location: the report names the path the call was reached
        // from (empty when the evaluator has none), never `ascii_match` itself.
        throw new AxiomError(
          'ENGINE_ERROR',
          `pattern is outside the supported subset: ${error.message}`,
          path,
        );
      }
      return matchCompiledPattern(pattern, subject);
    }
    case 'round':
    case 'round_up':
    case 'round_down':
    case 'round_even': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      const mode =
        op === 'round'
          ? 'half_up'
          : op === 'round_up'
            ? 'up'
            : op === 'round_down'
              ? 'down'
              : 'half_even';
      return roundDecimal(
        decimalArgument(args[0] ?? null, op, path),
        integerArgument(args[1] ?? null, op, path),
        mode,
        path,
      );
    }
    case 'rule_ok_in':
    case 'no_blocking_in':
    case 'required_in':
      // These read fellow rules of an evaluation, so an example notation with no rule host
      // has nothing to fold: it answers undecided, the same answer an absent capability gives.
      ensureArity(op, args, 1, path);
      return UNKNOWN;
    case 'pow': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      const base = args[0];
      const exponent = args[1];
      if (typeof base !== 'number' && typeof base !== 'string') {
        throw new AxiomError('ENGINE_ERROR', 'pow requires an integer or decimal base', path);
      }
      if (typeof exponent !== 'number' && typeof exponent !== 'string') {
        throw new AxiomError('ENGINE_ERROR', 'pow requires an integer or decimal exponent', path);
      }
      return numericPower(base, exponent, path);
    }
    case 'money_minor':
    case 'money_from_minor':
    case 'money_currency':
    case 'money_scale': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      if (op === 'money_minor') {
        ensureArity(op, args, 1, path);
        return moneyMinor(moneyArgument(args[0] ?? null, op, path), path);
      }
      if (op === 'money_currency' || op === 'money_scale') {
        ensureArity(op, args, 1, path);
        const money = moneyArgument(args[0] ?? null, op, path);
        return op === 'money_currency' ? money.currency : money.scale;
      }
      ensureArity(op, args, 4, path);
      const [minor, currency, scale, mode] = args;
      return moneyFromMinor(
        decimalArgument(minor ?? null, op, path),
        stringArgument(currency ?? null, op, path),
        integerArgument(scale ?? null, op, path),
        roundingModeArgument(mode ?? null, path),
        path,
      );
    }
    case 'add_days':
    case 'add_months': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      const date = parsePlainDate(stringArgument(args[0] ?? null, op, path), path);
      const amount = integerArgument(args[1] ?? null, op, path);
      return formatPlainDate(
        op === 'add_days' ? addDays(date, amount, path) : addMonths(date, amount, path),
        path,
      );
    }
    case 'add_minutes': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      const first = stringArgument(args[0] ?? null, op, path);
      const amount = integerArgument(args[1] ?? null, op, path);
      // A `time` is a clock reading, so its arithmetic wraps inside the day; an instant is a UTC
      // point, so its arithmetic continues into the next one. The spelling, not a declaration,
      // distinguishes them because the function is total over both domains.
      if (TIME_PATTERN.test(first)) return addMinutesToTime(first, amount, path);
      return addMinutesToInstant(parseInstant(first, path), amount, path);
    }
    case 'days_between':
    case 'months_between': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      const from = parsePlainDate(stringArgument(args[0] ?? null, op, path), path);
      const to = parsePlainDate(stringArgument(args[1] ?? null, op, path), path);
      return op === 'days_between' ? daysBetween(from, to) : monthsBetween(from, to);
    }
    case 'minutes_between': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      const first = args[0] ?? null;
      const second = args[1] ?? null;
      if (typeof first === 'string' && typeof second === 'string' && TIME_PATTERN.test(first)) {
        return minutesBetweenTimes(first, second, path);
      }
      if (isDurationShaped(first) && isDurationShaped(second)) {
        return minutesBetweenDurations(first, second, path);
      }
      return minutesBetweenInstants(
        stringArgument(first, op, path),
        stringArgument(second, op, path),
        path,
      );
    }
    case 'duration_minutes':
    case 'duration_seconds': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      const value = args[0] ?? null;
      return op === 'duration_minutes'
        ? durationMinutes(value, path)
        : durationSeconds(value, path);
    }
    case 'abs': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      const operand = args[0] ?? null;
      // Money keeps its currency and scale: the magnitude is the minor amount's, never a
      // rescale or a re-spelling through the rendered amount.
      if (isRecord(operand)) {
        const money = moneyArgument(operand, op, path);
        const minor = BigInt(money.minor);
        return { ...money, minor: (minor < 0n ? -minor : minor).toString() };
      }
      if (typeof operand === 'number') {
        if (!isSafeInteger(operand)) {
          throw new AxiomError('ENGINE_ERROR', 'abs requires an exact decimal operand', path);
        }
        // `Math.abs` of a safe integer is a safe integer, and `-0` cannot survive it.
        return Math.abs(operand);
      }
      if (typeof operand === 'string') return absDecimalText(asDecimalString(operand, path), path);
      throw new AxiomError('ENGINE_ERROR', 'abs requires a number, decimal or money operand', path);
    }
    case 'ceil':
    case 'floor': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      const decimal = decimalArgument(args[0] ?? null, op, path);
      // `ceiling` is toward positive infinity and `floor` toward negative infinity, so the
      // negative cases are the ones a careless "away from zero" would get wrong.
      return op === 'ceil' ? ceilDecimal(decimal, path) : floorDecimal(decimal, path);
    }
    case 'avg':
    case 'median': {
      ensureArity(op, args, 1, path);
      const operand = args[0];
      if (isUndetermined(operand)) return operand;
      if (operand === null || operand === undefined) return UNKNOWN;
      if (!isRuntimeList(operand)) {
        throw new AxiomError('ENGINE_ERROR', `${op} requires a list`, path);
      }
      const values: RuntimeValue[] = [];
      let deferred: Undetermined | undefined;
      for (const element of operand) {
        // `null` is the empty value and a missing reading, not a zero, so it decides the
        // aggregate rather than being skipped (`EXPR-10.2.3`).
        if (element === null) return UNKNOWN;
        if (isUndetermined(element)) {
          if (element.undetermined === 'UNKNOWN') return UNKNOWN;
          deferred ??= element;
          continue;
        }
        values.push(element);
      }
      // No partial result: a deferred element could belong to any class, so the answer waits.
      if (deferred !== undefined) return deferred;
      return op === 'avg' ? averageValue(values, path) : medianValue(values, path);
    }
    case 'first':
    case 'last': {
      ensureArity(op, args, 1, path);
      const operand = args[0];
      if (isUndetermined(operand)) return operand;
      if (operand === null || operand === undefined) return UNKNOWN;
      if (!isRuntimeList(operand)) {
        throw new AxiomError('ENGINE_ERROR', `${op} requires a list`, path);
      }
      // An empty list is the empty value `null`, the binder's own convention for a boundary
      // with no neighbour (`EXPR-10.1.2`).
      return op === 'first' ? firstValue(operand) : lastValue(operand);
    }
    case 'replace': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 3, path);
      const text = stringArgument(args[0] ?? null, op, path);
      const find = stringArgument(args[1] ?? null, op, path);
      // An empty needle has no occurrence rule that is not degenerate, so it is refused here
      // for a computed needle exactly as the checker refuses a literal one.
      if (find === '') {
        throw new AxiomError('ENGINE_ERROR', 'replace requires a non-empty find operand', path);
      }
      return replaceAllLiteral(text, find, stringArgument(args[2] ?? null, op, path));
    }
    case 'split': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      const text = stringArgument(args[0] ?? null, op, path);
      const separator = stringArgument(args[1] ?? null, op, path);
      if (separator === '') {
        throw new AxiomError('ENGINE_ERROR', 'split requires a non-empty separator operand', path);
      }
      return splitLiteral(text, separator);
    }
    case 'join': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      const list = args[0] ?? null;
      const separator = stringArgument(args[1] ?? null, op, path);
      // `propagated` lifts a `null` list to UNKNOWN, so a non-array here is a value the list
      // signature does not admit.
      if (!isRuntimeList(list)) {
        throw new AxiomError('ENGINE_ERROR', 'join requires a list of text', path);
      }
      const parts: string[] = [];
      for (const item of list) {
        if (typeof item !== 'string') {
          throw new AxiomError('ENGINE_ERROR', 'join requires a list of text', path);
        }
        parts.push(item);
      }
      return parts.join(separator);
    }
    case 'substring': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 3, path);
      const text = stringArgument(args[0] ?? null, op, path);
      const start = integerArgument(args[1] ?? null, op, path);
      const length = integerArgument(args[2] ?? null, op, path);
      if (start < 0 || length < 0) {
        throw new AxiomError(
          'ENGINE_ERROR',
          'substring requires a non-negative start and length',
          path,
        );
      }
      return substringCodePoints(text, start, length);
    }
    case 'index_of': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      return indexOfCodePoints(
        stringArgument(args[0] ?? null, op, path),
        stringArgument(args[1] ?? null, op, path),
      );
    }
    case 'add_years': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 2, path);
      return formatPlainDate(
        addYears(
          parsePlainDate(stringArgument(args[0] ?? null, op, path), path),
          integerArgument(args[1] ?? null, op, path),
          path,
        ),
        path,
      );
    }
    case 'start_of_day': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      return startOfDayInstant(stringArgument(args[0] ?? null, op, path), path);
    }
    case 'civil_date': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      ensureArity(op, args, 1, path);
      return civilDateOfInstant(stringArgument(args[0] ?? null, op, path), path);
    }
    case 'matches': {
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      if (args.length !== 2 && args.length !== 3) {
        throw new AxiomError(
          'ENGINE_ERROR',
          `matches takes 2 to 3 arguments but received ${String(args.length)}`,
          path,
        );
      }
      const subject = stringArgument(args[0] ?? null, op, path);
      const pattern = stringArgument(args[1] ?? null, op, path);
      const flags = args.length === 3 ? stringArgument(args[2] ?? null, op, path) : '';
      const outcome = matchRegex(subject, pattern, flags);
      if (outcome.kind !== 'tested') throw regexRefusalError(outcome, path);
      return outcome.matched;
    }
    case 'mode': {
      ensureArity(op, args, 1, path);
      const operand = args[0];
      if (isUndetermined(operand)) return operand;
      if (operand === null || operand === undefined) return UNKNOWN;
      if (!isRuntimeList(operand)) {
        throw new AxiomError('ENGINE_ERROR', 'mode requires a list', path);
      }
      const values: RuntimeValue[] = [];
      let deferred: Undetermined | undefined;
      for (const element of operand) {
        if (element === null) return UNKNOWN;
        if (isUndetermined(element)) {
          if (element.undetermined === 'UNKNOWN') return UNKNOWN;
          deferred ??= element;
          continue;
        }
        values.push(element);
      }
      if (deferred !== undefined) return deferred;
      return modeValue(values, undefined, path);
    }
    case 'year':
    case 'month':
    case 'day':
    case 'weekday': {
      ensureArity(op, args, 1, path);
      const operand = args[0];
      if (operand === undefined) {
        throw new AxiomError('ENGINE_ERROR', `${op} requires a date operand`, path);
      }
      // `EXPR-13.1.12` is the clause `EXPR-8.1.7` excepts: a component of an undetermined
      // date answers `UNKNOWN`, so both sentinels fold here rather than propagating. The empty
      // value lifts to `UNKNOWN` too, because `year(null)` is not the year zero.
      if (operand === null || isUndetermined(operand)) return UNKNOWN;
      const date = parsePlainDate(stringArgument(operand, op, path), path);
      switch (op) {
        case 'year':
          return date.year;
        case 'month':
          return date.month;
        case 'day':
          return date.day;
        case 'weekday':
          return weekdayOf(date);
      }
    }
    case 'parse_date': {
      ensureArity(op, args, 1, path);
      const operand = args[0];
      if (operand === undefined) {
        throw new AxiomError('ENGINE_ERROR', 'parse_date requires a text operand', path);
      }
      if (isUndetermined(operand)) return operand;
      if (operand === null) return null;
      if (typeof operand !== 'string') {
        throw new AxiomError('ENGINE_ERROR', 'parse_date requires a text operand', path);
      }
      try {
        return formatPlainDate(parsePlainDate(operand, path));
      } catch {
        // A miss is the empty value, never an error: the text a caller typed is data, and a
        // calendar day that does not exist (`2026-02-30`) is a miss like any other.
        return null;
      }
    }
    case 'parse_instant': {
      ensureArity(op, args, 1, path);
      const operand = args[0];
      if (operand === undefined) {
        throw new AxiomError('ENGINE_ERROR', 'parse_instant requires a text operand', path);
      }
      if (isUndetermined(operand)) return operand;
      if (operand === null) return null;
      if (typeof operand !== 'string') {
        throw new AxiomError('ENGINE_ERROR', 'parse_instant requires a text operand', path);
      }
      try {
        return parseInstant(operand, path);
      } catch {
        return null;
      }
    }
    case 'sort':
    case 'distinct':
    case 'reverse':
    case 'slice': {
      const read = sequenceOperand(op, args, operandDomains, path);
      if (read === UNKNOWN) return read;
      // A deferred list or element still yields to an unknown index; an unknown list or element
      // has already returned above, so a deferred index cannot mask it.
      const indexUndetermined = op === 'slice' ? propagated(args.slice(1)) : undefined;
      if (indexUndetermined === UNKNOWN) return indexUndetermined;
      if (isUndetermined(read)) return read;
      if (indexUndetermined !== undefined) return indexUndetermined;
      const algebra: SequenceAlgebra = {
        compare: (left, right, operandPath) => compareByDomain(left, right, operandPath),
        equal: (left, right, operandPath) => equalByDomain(left, right, operandPath),
      };
      switch (op) {
        case 'sort':
          return sortElements(read, algebra, path).map((element) => element.value);
        case 'distinct':
          return distinctElements(read, algebra, path).map((element) => element.value);
        case 'reverse':
          return reverseElements(read).map((element) => element.value);
        case 'slice': {
          const start = integerArgument(args[1] ?? null, op, path);
          const count = integerArgument(args[2] ?? null, op, path);
          return sliceElements(read, start, count, path).map((element) => element.value);
        }
      }
    }
    case 'concat': {
      // Variadic with the signature's bound; the compiler refuses a count outside it, and this
      // is the refusal a hand-built artifact meets. An undetermined operand propagates with
      // `UNKNOWN` beating `DEFERRED`, the same fold the fixed-arity operators use.
      if (args.length < 2 || args.length > 32) {
        throw new AxiomError(
          'ENGINE_ERROR',
          `concat takes 2 to 32 arguments but received ${String(args.length)}`,
          path,
        );
      }
      const undetermined = propagated(args);
      if (undetermined !== undefined) return undetermined;
      // One pass, one accumulator: the common call allocates no intermediate list.
      let text = '';
      for (const [index, argument] of args.entries()) {
        if (typeof argument !== 'string') {
          throw new AxiomError(
            'ENGINE_ERROR',
            `concat argument ${String(index + 1)} requires a text operand, got ${argument === null ? 'null' : typeof argument}`,
            path,
          );
        }
        text += argument;
      }
      return text;
    }
    default:
      return assertNever(op);
  }
}

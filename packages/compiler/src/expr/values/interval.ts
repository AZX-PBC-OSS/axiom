import {
  asDecimalString,
  canonicalDecimal,
  civilFromDays,
  compareDecimalTexts,
  daysBetween,
  daysFromCivil,
  instantToEpochMilliseconds,
  isRecord,
  minutesBetweenInstants,
  minutesBetweenTimes,
  monthsBetween,
  parseClockTime,
  parseDecimal,
  parsePlainDate,
  secondsSinceMidnight,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  DecimalString,
  ExprNode,
  ExpressionDeclarations,
  Primitive,
} from '@azx-pbc/axiom-runtime';
import { codePointIndexOf, codePointLength } from './code-points.js';

/**
 * A bounded interval domain beside the static type checker.
 *
 * The type checker answers "what kind of value is this?"; this pass answers the smaller
 * question a compiler can still prove without a solver: "which values can this expression
 * take?". A literal is a constant, arithmetic and the built-ins below propagate an interval,
 * and anything the pass cannot bound is `top` — the lattice's "cannot say", never "fine".
 *
 * The domain is deliberately bounded. There is no relational algebra beyond one field's
 * direct comparison, no cross-rule assumption, no unbounded arithmetic and no satisfiability
 * proof outside the intervals. The abstract values are the language's ordered primitives:
 * `integer`, `decimal` (including a quantity amount), `money` minor units, `date`, `instant`,
 * `time` and `duration` amounts, plus `len` and the integer-valued temporal accessors.
 */

type Family = 'integer' | 'decimal' | 'money' | 'duration' | 'date' | 'instant' | 'time';

interface IntegerBound {
  readonly kind: 'integer';
  readonly value: bigint;
}

interface DecimalBound {
  readonly kind: 'decimal';
  readonly value: DecimalString;
}

interface ScalarBound {
  readonly kind: 'scalar';
  readonly value: number;
}

type Bound = IntegerBound | DecimalBound | ScalarBound;

interface Range {
  readonly kind: 'range';
  readonly family: Family;
  readonly min: Bound | null;
  readonly minInclusive: boolean;
  readonly max: Bound | null;
  readonly maxInclusive: boolean;
}

interface Empty {
  readonly kind: 'empty';
  readonly family: Family;
}

type Interval = Range | Empty;

/** An interval, or the lattice's top: no fact can be stated. */
type AbstractValue = Interval | { readonly kind: 'top' };

/** A branch fact environment: direct comparisons narrow these paths only. */
type Environment = Map<string, Interval>;

type Truth = 'true' | 'false' | 'unknown';

/** What the pass proved about one expression slot. */
export interface ValueAnalysis {
  readonly truth: Truth;
  /** Whether a comparison or interval operation produced the truth, rather than a literal. */
  readonly derived: boolean;
  /** The top-level connector, so a caller can name the right warning. */
  readonly shape: 'comparison' | 'connector' | 'other';
  /**
   * A constant expression that cannot produce any value, with the cause to report. The
   * caller turns this into `INVALID_CONSTANT_EXPRESSION`; it is not a warning.
   */
  readonly invalidConstant?: string;
}

const MAX_SAFE_INTEGER = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_INTEGER = -MAX_SAFE_INTEGER;

const TOP: AbstractValue = { kind: 'top' };

function integerBound(value: bigint): IntegerBound {
  return { kind: 'integer', value };
}

function decimalBound(value: string): DecimalBound {
  return { kind: 'decimal', value: asDecimalString(value) };
}

function scalarBound(value: number): ScalarBound {
  return { kind: 'scalar', value };
}

function boundOf(family: Family, value: bigint | DecimalString | number): Bound {
  switch (family) {
    case 'integer':
    case 'money':
    case 'duration':
      return integerBound(BigInt(value));
    case 'decimal':
      return decimalBound(String(value));
    case 'date':
    case 'instant':
    case 'time':
      return scalarBound(Number(value));
  }
}

function familyOfPrimitive(primitive: Primitive): Family | undefined {
  switch (primitive) {
    case 'integer':
      return 'integer';
    case 'decimal':
    case 'quantity':
      return 'decimal';
    case 'money':
      return 'money';
    case 'duration':
      return 'duration';
    case 'date':
      return 'date';
    case 'instant':
      return 'instant';
    case 'time':
      return 'time';
    default:
      return undefined;
  }
}

function range(
  family: Family,
  min: Bound | null,
  max: Bound | null,
  minInclusive = true,
  maxInclusive = true,
): Interval {
  if (min !== null && max !== null) {
    const order = compareBounds(min, max);
    if (order === undefined) return { kind: 'empty', family };
    if (order > 0 || (order === 0 && (!minInclusive || !maxInclusive))) {
      return { kind: 'empty', family };
    }
  }
  return { kind: 'range', family, min, minInclusive, max, maxInclusive };
}

function constant(family: Family, value: bigint | DecimalString | number): Interval {
  const bound = boundOf(family, value);
  return range(family, bound, bound);
}

function unbounded(family: Family): Interval {
  return range(family, null, null);
}

function compareBounds(left: Bound, right: Bound): number | undefined {
  if (left.kind === 'integer' && right.kind === 'integer') {
    if (left.value === right.value) return 0;
    return left.value < right.value ? -1 : 1;
  }
  if (left.kind === 'decimal' && right.kind === 'decimal') {
    return compareDecimalTexts(left.value, right.value);
  }
  if (left.kind === 'scalar' && right.kind === 'scalar') {
    if (left.value === right.value) return 0;
    return left.value < right.value ? -1 : 1;
  }
  return undefined;
}

function sameBound(left: Bound, right: Bound): boolean {
  return compareBounds(left, right) === 0;
}

function greaterBound(left: Bound | null, right: Bound | null): Bound | null {
  if (left === null) return right;
  if (right === null) return left;
  return compareBounds(left, right) === -1 ? right : left;
}

function lesserBound(left: Bound | null, right: Bound | null): Bound | null {
  if (left === null) return right;
  if (right === null) return left;
  return compareBounds(left, right) === 1 ? right : left;
}

function isConstant(value: AbstractValue): value is Range {
  return (
    value.kind === 'range' &&
    value.min !== null &&
    value.max !== null &&
    sameBound(value.min, value.max)
  );
}

function intersect(left: AbstractValue, right: AbstractValue): AbstractValue {
  if (left.kind === 'top') return right;
  if (right.kind === 'top') return left;
  if (left.kind === 'empty') return left;
  if (right.kind === 'empty') return right;
  if (left.family !== right.family) return TOP;
  const lower =
    left.min === null
      ? { bound: right.min, inclusive: right.minInclusive }
      : right.min === null
        ? { bound: left.min, inclusive: left.minInclusive }
        : compareBounds(left.min, right.min) === -1
          ? { bound: right.min, inclusive: right.minInclusive }
          : compareBounds(left.min, right.min) === 1
            ? { bound: left.min, inclusive: left.minInclusive }
            : { bound: left.min, inclusive: left.minInclusive && right.minInclusive };
  const upper =
    left.max === null
      ? { bound: right.max, inclusive: right.maxInclusive }
      : right.max === null
        ? { bound: left.max, inclusive: left.maxInclusive }
        : compareBounds(left.max, right.max) === 1
          ? { bound: right.max, inclusive: right.maxInclusive }
          : compareBounds(left.max, right.max) === -1
            ? { bound: left.max, inclusive: left.maxInclusive }
            : { bound: left.max, inclusive: left.maxInclusive && right.maxInclusive };
  return range(left.family, lower.bound, upper.bound, lower.inclusive, upper.inclusive);
}

function unite(left: AbstractValue, right: AbstractValue): AbstractValue {
  if (left.kind === 'top' || right.kind === 'top') return TOP;
  if (left.kind === 'empty') return right;
  if (right.kind === 'empty') return left;
  if (left.family !== right.family) return TOP;
  const lower = lesserBound(left.min, right.min);
  const upper = greaterBound(left.max, right.max);
  const minInclusive =
    left.min !== null &&
    right.min !== null &&
    sameBound(left.min, right.min) &&
    left.minInclusive &&
    right.minInclusive;
  const maxInclusive =
    left.max !== null &&
    right.max !== null &&
    sameBound(left.max, right.max) &&
    left.maxInclusive &&
    right.maxInclusive;
  return range(left.family, lower, upper, minInclusive, maxInclusive);
}

function toDecimal(value: AbstractValue): AbstractValue {
  if (value.kind === 'top' || value.kind === 'empty') return value;
  if (value.family === 'decimal') return value;
  if (value.family !== 'integer') return TOP;
  const min = value.min?.kind === 'integer' ? decimalBound(value.min.value.toString()) : null;
  const max = value.max?.kind === 'integer' ? decimalBound(value.max.value.toString()) : null;
  return range('decimal', min, max, value.minInclusive, value.maxInclusive);
}

function addBounds(left: Bound | null, right: Bound | null, family: Family): Bound | null {
  if (left === null || right === null) return null;
  try {
    if (family === 'integer' || family === 'money' || family === 'duration') {
      if (left.kind !== 'integer' || right.kind !== 'integer') return null;
      const sum = left.value + right.value;
      return sum > MAX_SAFE_INTEGER || sum < MIN_SAFE_INTEGER ? null : integerBound(sum);
    }
    if (family === 'decimal') {
      if (left.kind !== 'decimal' || right.kind !== 'decimal') return null;
      return decimalBound(
        canonicalDecimal(parseDecimal(left.value).plus(parseDecimal(right.value))),
      );
    }
    if (left.kind !== 'scalar' || right.kind !== 'scalar') return null;
    return scalarBound(left.value + right.value);
  } catch {
    return null;
  }
}

function negateInterval(value: AbstractValue): AbstractValue {
  if (value.kind === 'top' || value.kind === 'empty') return value;
  if (value.family === 'integer' || value.family === 'money' || value.family === 'duration') {
    if (value.family !== 'integer') return TOP;
    const min =
      value.max?.kind === 'integer'
        ? value.max.value === MIN_SAFE_INTEGER
          ? undefined
          : integerBound(-value.max.value)
        : null;
    const max =
      value.min?.kind === 'integer'
        ? value.min.value === MIN_SAFE_INTEGER
          ? undefined
          : integerBound(-value.min.value)
        : null;
    if (min === undefined || max === undefined) return TOP;
    return range(value.family, min, max, value.maxInclusive, value.minInclusive);
  }
  if (value.family === 'decimal') {
    if (value.min?.kind === 'decimal') {
      const max = decimalBound(canonicalDecimal(parseDecimal(value.min.value).negated()));
      const min =
        value.max?.kind === 'decimal'
          ? decimalBound(canonicalDecimal(parseDecimal(value.max.value).negated()))
          : null;
      return range('decimal', min, max, value.maxInclusive, value.minInclusive);
    }
    return TOP;
  }
  return TOP;
}

function multiplyIntervals(left: AbstractValue, right: AbstractValue): AbstractValue {
  if (left.kind === 'top' || right.kind === 'top') return TOP;
  if (left.kind === 'empty') return left;
  if (right.kind === 'empty') return right;
  if (left.family !== right.family) return TOP;
  const family = left.family;
  if (family !== 'integer' && family !== 'decimal') return TOP;
  if (left.min === null || left.max === null || right.min === null || right.max === null)
    return TOP;
  const leftBounds = [left.min, left.max] as const;
  const rightBounds = [right.min, right.max] as const;
  const products: Bound[] = [];
  try {
    for (const a of leftBounds) {
      for (const b of rightBounds) {
        if (family === 'integer') {
          if (a.kind !== 'integer' || b.kind !== 'integer') return TOP;
          const product = a.value * b.value;
          if (product > MAX_SAFE_INTEGER || product < MIN_SAFE_INTEGER) return TOP;
          products.push(integerBound(product));
        } else {
          if (a.kind !== 'decimal' || b.kind !== 'decimal') return TOP;
          products.push(
            decimalBound(canonicalDecimal(parseDecimal(a.value).times(parseDecimal(b.value)))),
          );
        }
      }
    }
  } catch {
    return TOP;
  }
  let min = products[0];
  let max = products[0];
  if (min === undefined || max === undefined) return TOP;
  for (const product of products.slice(1)) {
    if (compareBounds(product, min) === -1) min = product;
    if (compareBounds(product, max) === 1) max = product;
  }
  return range(family, min, max);
}

function arithmeticIntervals(
  op: '+' | '-' | '*' | '/',
  args: readonly AbstractValue[],
): AbstractValue {
  if (args.some((arg) => arg.kind === 'top')) return TOP;
  if (args.length === 0) return TOP;
  if (op === '/') {
    if (args.length !== 2) return TOP;
    return divideIntervals(args[0] ?? TOP, args[1] ?? TOP);
  }
  if (op === '*') {
    return args.reduce<AbstractValue>(
      (left, right) => multiplyIntervals(left, right),
      args[0] ?? TOP,
    );
  }
  if (op === '-' && args.length === 1) return negateInterval(args[0] ?? TOP);
  const families = args.flatMap((arg) =>
    arg.kind === 'empty' || arg.kind === 'top' ? [] : [arg.family],
  );
  if (families.length === 0) return TOP;
  const hasDecimal = families.includes('decimal');
  const hasInteger = families.includes('integer');
  if (families.every((family) => family === 'money')) {
    return combineRanges('money', args, op);
  }
  if (families.every((family) => family === 'duration')) {
    return combineRanges('duration', args, op);
  }
  if (hasDecimal || hasInteger) {
    return combineRanges('decimal', args.map(toDecimal), op);
  }
  return TOP;
}

/** One bound's exact scaled integer, or `undefined` when the bound is not a numeric one. */
interface IntervalScaled {
  readonly units: bigint;
  readonly scale: number;
}

function scaledBound(bound: Bound): IntervalScaled | undefined {
  if (bound.kind === 'scalar') return undefined;
  const text = bound.kind === 'integer' ? bound.value.toString() : bound.value;
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const point = unsigned.indexOf('.');
  const whole = point === -1 ? unsigned : unsigned.slice(0, point);
  const fraction = point === -1 ? '' : unsigned.slice(point + 1);
  const units = BigInt(`${whole}${fraction}`);
  return { units: negative ? -units : units, scale: fraction.length };
}

function positiveFactors(value: bigint, factor: bigint): number {
  let count = 0;
  let rest = value;
  while (rest % factor === 0n) {
    rest /= factor;
    count += 1;
  }
  return count;
}

/**
 * The exact quotient of two bounds as canonical decimal text, or `undefined` when the quotient
 * has no finite decimal spelling or leaves the 34-digit result budget.
 *
 * The interval pass never rounds a bound: a rounded endpoint could exclude a value the
 * expression really produces, which is a claim rather than a range. A quotient that does not
 * terminate therefore leaves the result `top`.
 */
function exactQuotient(dividend: Bound, divisor: Bound): DecimalString | undefined {
  if (dividend.kind === 'scalar' || divisor.kind === 'scalar') return undefined;
  const a = scaledBound(dividend);
  const b = scaledBound(divisor);
  if (a === undefined || b === undefined || b.units === 0n) return undefined;
  let numerator = a.units * 10n ** BigInt(b.scale);
  let denominator = b.units * 10n ** BigInt(a.scale);
  if (numerator === 0n) return asDecimalString('0');
  if (denominator < 0n) {
    numerator = -numerator;
    denominator = -denominator;
  }
  const common = greatestCommonFactor(numerator, denominator);
  numerator /= common;
  denominator /= common;
  const twos = positiveFactors(denominator, 2n);
  const rest = denominator / 2n ** BigInt(twos);
  const fives = positiveFactors(rest, 5n);
  if (rest / 5n ** BigInt(fives) !== 1n) return undefined;
  const digits = Math.max(twos, fives);
  if (digits > 34) return undefined;
  const units = (numerator * 10n ** BigInt(digits)) / denominator;
  return renderIntervalScaled(units, digits);
}

function greatestCommonFactor(left: bigint, right: bigint): bigint {
  let a = left < 0n ? -left : left;
  let b = right;
  while (b !== 0n) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a;
}

function renderIntervalScaled(units: bigint, scale: number): DecimalString | undefined {
  if (units === 0n) return asDecimalString('0');
  const negative = units < 0n;
  let magnitude = (negative ? -units : units).toString();
  while (scale > 0 && magnitude.endsWith('0')) {
    magnitude = magnitude.slice(0, -1);
    scale -= 1;
  }
  const digits = magnitude.padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale).replace(/0+$/, '');
  const text = fraction === '' ? whole : `${whole}.${fraction}`;
  const signed = negative ? `-${text}` : text;
  const significant = signed
    .replace('-', '')
    .replace('.', '')
    .replace(/^0+/, '')
    .replace(/0+$/, '');
  return significant.length > 34 ? undefined : asDecimalString(signed);
}

/**
 * `/` over intervals. A divisor interval that contains zero answers `top`: no quotient bound
 * can be stated when the divisor may be zero, and "cannot say" is the only honest answer.
 */
function divideIntervals(left: AbstractValue, right: AbstractValue): AbstractValue {
  if (left.kind === 'top' || right.kind === 'top') return TOP;
  if (left.kind === 'empty') return left;
  if (right.kind === 'empty') return right;
  if (left.family !== 'integer' && left.family !== 'decimal') return TOP;
  if (right.family !== 'integer' && right.family !== 'decimal') return TOP;
  const dividend = toDecimal(left);
  const divisor = toDecimal(right);
  if (dividend.kind !== 'range' || divisor.kind !== 'range') return TOP;
  if (
    dividend.min === null ||
    dividend.max === null ||
    divisor.min === null ||
    divisor.max === null
  ) {
    return TOP;
  }
  const zero = decimalBound('0');
  if (compareBounds(divisor.min, zero) !== 1 && compareBounds(divisor.max, zero) !== -1) {
    return TOP;
  }
  const quotients = [
    exactQuotient(dividend.min, divisor.min),
    exactQuotient(dividend.min, divisor.max),
    exactQuotient(dividend.max, divisor.min),
    exactQuotient(dividend.max, divisor.max),
  ];
  if (quotients.some((quotient) => quotient === undefined)) return TOP;
  const bounds = quotients.map((quotient) => decimalBound(quotient ?? '0'));
  let min = bounds[0];
  let max = bounds[0];
  if (min === undefined || max === undefined) return TOP;
  for (const bound of bounds.slice(1)) {
    if (compareBounds(bound, min) === -1) min = bound;
    if (compareBounds(bound, max) === 1) max = bound;
  }
  return range('decimal', min, max);
}

function combineRanges(
  family: Family,
  args: readonly AbstractValue[],
  op: '+' | '-',
): AbstractValue {
  let lower: Bound | null = null;
  let upper: Bound | null = null;
  let first = true;
  for (const arg of args) {
    if (arg.kind !== 'range') return TOP;
    const min = op === '-' && !first ? arg.max : arg.min;
    const max = op === '-' && !first ? arg.min : arg.max;
    if (first) {
      lower = min;
      upper = max;
      first = false;
      continue;
    }
    lower = addBounds(lower, min, family);
    upper = addBounds(upper, max, family);
    if (lower === null || upper === null) return TOP;
  }
  if (family === 'duration' && lower !== null && lower.kind === 'integer' && lower.value < 0n) {
    return TOP;
  }
  return range(family, lower, upper);
}

function fieldAtPath(
  declarations: ExpressionDeclarations,
  path: string,
  itemFieldId: string | undefined,
): CompiledField | undefined {
  const [head, ...rest] = path.split('.');
  if (head === undefined) return undefined;
  if (head.startsWith('$')) {
    if (itemFieldId === undefined || rest.length === 0) return undefined;
    const array = declarations.fields?.find((field) => field.fieldId === itemFieldId);
    if (array === undefined) return undefined;
    return findMember(array, rest);
  }
  const top = declarations.fields?.find((field) => field.fieldId === head);
  if (top === undefined) return undefined;
  return findMember(top, rest);
}

function findMember(field: CompiledField, path: readonly string[]): CompiledField | undefined {
  let current = field;
  for (const segment of path) {
    const member = current.fields?.find((candidate) => candidate.fieldId === segment);
    if (member === undefined) return undefined;
    current = member;
  }
  return current;
}

function boundFromHint(family: Family, value: number | string): Bound {
  switch (family) {
    case 'integer':
    case 'money':
    case 'duration':
      return integerBound(BigInt(value));
    case 'decimal':
      return decimalBound(String(value));
    case 'date':
      return scalarBound(daysFromCivilValue(String(value)));
    case 'instant':
      return scalarBound(instantToEpochMilliseconds(String(value)));
    case 'time':
      return scalarBound(secondsSinceMidnight(parseClockTime(String(value))));
  }
}

function fieldInterval(field: CompiledField): AbstractValue {
  const family = familyOfPrimitive(field.primitive);
  if (family === undefined) return TOP;
  const min = field.minimum;
  const max = field.maximum;
  if (min === undefined && max === undefined) return TOP;
  try {
    const minBound = min === undefined ? null : boundFromHint(family, min);
    const maxBound = max === undefined ? null : boundFromHint(family, max);
    return range(family, minBound, maxBound);
  } catch {
    return TOP;
  }
}

function intervalOf(
  node: ExprNode,
  declarations: ExpressionDeclarations,
  environment: Environment,
  itemFieldId: string | undefined,
): AbstractValue {
  switch (node.kind) {
    case 'literal':
      return literalInterval(node);
    case 'path': {
      const narrowed = environment.get(node.path);
      if (narrowed !== undefined) return narrowed;
      const field = fieldAtPath(declarations, node.path, itemFieldId);
      return field === undefined ? TOP : fieldInterval(field);
    }
    case 'list':
      return TOP;
    case 'and':
    case 'or':
    case 'not':
    case 'compare':
    case 'if':
    case 'coalesce':
    case 'comprehension':
      return TOP;
    case 'call':
      return callInterval(node, declarations, environment, itemFieldId);
  }
}

function literalInterval(node: Extract<ExprNode, { kind: 'literal' }>): AbstractValue {
  switch (node.domain) {
    case 'integer':
      return typeof node.value === 'number' && Number.isSafeInteger(node.value)
        ? constant('integer', BigInt(node.value))
        : TOP;
    case 'decimal':
      return typeof node.value === 'string'
        ? constant('decimal', asDecimalString(node.value))
        : TOP;
    case 'money': {
      const raw: unknown = node.value;
      if (!isRecord(raw)) return TOP;
      return typeof raw['minor'] === 'string' ? constant('money', BigInt(raw['minor'])) : TOP;
    }
    case 'quantity': {
      const raw: unknown = node.value;
      if (!isRecord(raw)) return TOP;
      return typeof raw['value'] === 'string'
        ? constant('decimal', asDecimalString(raw['value']))
        : TOP;
    }
    case 'duration': {
      const raw: unknown = node.value;
      if (!isRecord(raw)) return TOP;
      return typeof raw['amount'] === 'number' && Number.isSafeInteger(raw['amount'])
        ? constant('duration', BigInt(raw['amount']))
        : TOP;
    }
    case 'date':
      return typeof node.value === 'string'
        ? constant('date', daysFromCivilValue(node.value))
        : TOP;
    case 'instant':
      return typeof node.value === 'string'
        ? constant('instant', instantToEpochMilliseconds(node.value))
        : TOP;
    case 'time':
      return typeof node.value === 'string'
        ? constant('time', secondsSinceMidnight(parseClockTime(node.value)))
        : TOP;
    default:
      return TOP;
  }
}

function daysFromCivilValue(text: string): number {
  const date = parsePlainDate(text);
  return daysFromCivil(date.year, date.month, date.day);
}

function callInterval(
  node: Extract<ExprNode, { kind: 'call' }>,
  declarations: ExpressionDeclarations,
  environment: Environment,
  itemFieldId: string | undefined,
): AbstractValue {
  if (node.op === '+' || node.op === '-' || node.op === '*' || node.op === '/') {
    return arithmeticIntervals(
      node.op,
      node.args.map((arg) => intervalOf(arg, declarations, environment, itemFieldId)),
    );
  }
  switch (node.op) {
    case 'len': {
      const [operand] = node.args;
      if (operand?.kind === 'list') return constant('integer', BigInt(operand.items.length));
      if (operand?.kind === 'literal' && typeof operand.value === 'string') {
        return constant('integer', BigInt(codePointLength(operand.value)));
      }
      if (operand?.kind === 'path') {
        const field = fieldAtPath(declarations, operand.path, itemFieldId);
        if (field?.primitive === 'array') {
          return range(
            'integer',
            field.minItems === undefined ? null : integerBound(BigInt(field.minItems)),
            field.maxItems === undefined ? null : integerBound(BigInt(field.maxItems)),
          );
        }
      }
      return TOP;
    }
    case 'index_of': {
      const [haystack, needle] = node.args;
      if (
        haystack?.kind === 'literal' &&
        typeof haystack.value === 'string' &&
        needle?.kind === 'literal' &&
        typeof needle.value === 'string'
      ) {
        return constant('integer', BigInt(codePointIndexOf(haystack.value, needle.value)));
      }
      if (haystack?.kind === 'literal' && typeof haystack.value === 'string') {
        return range(
          'integer',
          integerBound(-1n),
          integerBound(BigInt(codePointLength(haystack.value) - 1)),
        );
      }
      return TOP;
    }
    case 'year':
    case 'month':
    case 'day':
    case 'weekday': {
      const value = intervalOf(
        node.args[0] ?? { kind: 'literal', domain: 'null', value: null },
        declarations,
        environment,
        itemFieldId,
      );
      return temporalPartInterval(node.op, value);
    }
    case 'days_between': {
      const left = intervalOf(
        node.args[0] ?? { kind: 'literal', domain: 'null', value: null },
        declarations,
        environment,
        itemFieldId,
      );
      const right = intervalOf(
        node.args[1] ?? { kind: 'literal', domain: 'null', value: null },
        declarations,
        environment,
        itemFieldId,
      );
      if (isConstant(left) && isConstant(right)) {
        const a = left.min;
        const b = right.min;
        if (a?.kind === 'scalar' && b?.kind === 'scalar') {
          const aDate = civilOfDays(a.value);
          const bDate = civilOfDays(b.value);
          return constant('integer', BigInt(daysBetween(aDate, bDate)));
        }
      }
      return TOP;
    }
    case 'months_between': {
      const left = intervalOf(
        node.args[0] ?? { kind: 'literal', domain: 'null', value: null },
        declarations,
        environment,
        itemFieldId,
      );
      const right = intervalOf(
        node.args[1] ?? { kind: 'literal', domain: 'null', value: null },
        declarations,
        environment,
        itemFieldId,
      );
      if (isConstant(left) && isConstant(right)) {
        const a = left.min;
        const b = right.min;
        if (a?.kind === 'scalar' && b?.kind === 'scalar') {
          const aDate = civilOfDays(a.value);
          const bDate = civilOfDays(b.value);
          return constant('integer', BigInt(monthsBetween(aDate, bDate)));
        }
      }
      return TOP;
    }
    case 'minutes_between': {
      const left = intervalOf(
        node.args[0] ?? { kind: 'literal', domain: 'null', value: null },
        declarations,
        environment,
        itemFieldId,
      );
      const right = intervalOf(
        node.args[1] ?? { kind: 'literal', domain: 'null', value: null },
        declarations,
        environment,
        itemFieldId,
      );
      if (left.kind === 'range' && right.kind === 'range') {
        if (
          left.family === 'instant' &&
          right.family === 'instant' &&
          isConstant(left) &&
          isConstant(right) &&
          left.min?.kind === 'scalar' &&
          right.min?.kind === 'scalar'
        ) {
          return constant(
            'integer',
            BigInt(
              minutesBetweenInstants(civilInstant(left.min.value), civilInstant(right.min.value)),
            ),
          );
        }
        if (
          left.family === 'time' &&
          right.family === 'time' &&
          isConstant(left) &&
          isConstant(right) &&
          left.min?.kind === 'scalar' &&
          right.min?.kind === 'scalar'
        ) {
          return constant(
            'integer',
            BigInt(minutesBetweenTimes(clockText(left.min.value), clockText(right.min.value))),
          );
        }
      }
      return TOP;
    }
    case 'duration_minutes':
    case 'duration_seconds': {
      const value = intervalOf(
        node.args[0] ?? { kind: 'literal', domain: 'null', value: null },
        declarations,
        environment,
        itemFieldId,
      );
      return durationConversion(value, node.op === 'duration_minutes' ? 1n : 60n);
    }
    case 'money_minor': {
      const value = intervalOf(
        node.args[0] ?? { kind: 'literal', domain: 'null', value: null },
        declarations,
        environment,
        itemFieldId,
      );
      return moneyMinorInterval(value);
    }
    case 'abs': {
      return absoluteInterval(
        intervalOf(
          node.args[0] ?? { kind: 'literal', domain: 'null', value: null },
          declarations,
          environment,
          itemFieldId,
        ),
      );
    }
    case 'sum':
    case 'min':
    case 'max':
      return aggregateInterval(node.op, node.args[0], declarations, environment, itemFieldId);
    default:
      return TOP;
  }
}

function civilOfDays(days: number): { year: number; month: number; day: number } {
  const date = civilFromDays(days);
  return { year: date.year, month: date.month, day: date.day };
}

function civilInstant(milliseconds: number): string {
  const days = Math.floor(milliseconds / 86_400_000);
  let rest = milliseconds - days * 86_400_000;
  const date = civilFromDays(days);
  const pad = (value: number, width: number): string => String(value).padStart(width, '0');
  const hour = Math.floor(rest / 3_600_000);
  rest -= hour * 3_600_000;
  const minute = Math.floor(rest / 60_000);
  rest -= minute * 60_000;
  const second = Math.floor(rest / 1_000);
  rest -= second * 1_000;
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}T${pad(hour, 2)}:${pad(minute, 2)}:${pad(second, 2)}.${pad(rest, 3)}Z`;
}

function clockText(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}${
    remainder === 0 ? '' : `:${String(remainder).padStart(2, '0')}`
  }`;
}

function temporalPartInterval(
  op: 'year' | 'month' | 'day' | 'weekday',
  value: AbstractValue,
): AbstractValue {
  if (op === 'weekday') {
    return value.kind === 'range' && value.family === 'date'
      ? range('integer', integerBound(1n), integerBound(7n))
      : TOP;
  }
  if (value.kind !== 'range' || value.family !== 'date') return TOP;
  if (isConstant(value) && value.min?.kind === 'scalar') {
    const date = civilOfDays(value.min.value);
    return constant(
      'integer',
      BigInt(op === 'year' ? date.year : op === 'month' ? date.month : date.day),
    );
  }
  if (op === 'month') return range('integer', integerBound(1n), integerBound(12n));
  if (op === 'day') return range('integer', integerBound(1n), integerBound(31n));
  if (value.min?.kind !== 'scalar' || value.max?.kind !== 'scalar') return TOP;
  const first = civilOfDays(value.min.value);
  const last = civilOfDays(value.max.value);
  return range('integer', integerBound(BigInt(first.year)), integerBound(BigInt(last.year)));
}

function durationConversion(value: AbstractValue, factor: bigint): AbstractValue {
  if (value.kind !== 'range' || value.family !== 'duration') return TOP;
  const convert = (bound: Bound | null): Bound | null => {
    if (bound === null) return null;
    if (bound.kind !== 'integer') return null;
    const product = bound.value * factor;
    return product > MAX_SAFE_INTEGER || product < MIN_SAFE_INTEGER ? null : integerBound(product);
  };
  return range(
    'integer',
    convert(value.min),
    convert(value.max),
    value.minInclusive,
    value.maxInclusive,
  );
}

function moneyMinorInterval(value: AbstractValue): AbstractValue {
  if (value.kind !== 'range' || value.family !== 'money') return TOP;
  const convert = (bound: Bound | null): Bound | null =>
    bound?.kind === 'integer' ? decimalBound(bound.value.toString()) : null;
  return range(
    'decimal',
    convert(value.min),
    convert(value.max),
    value.minInclusive,
    value.maxInclusive,
  );
}

function absoluteInterval(value: AbstractValue): AbstractValue {
  if (value.kind !== 'range' || (value.family !== 'integer' && value.family !== 'decimal')) {
    return TOP;
  }
  if (value.min === null || value.max === null) return TOP;
  const zero = value.family === 'integer' ? integerBound(0n) : decimalBound('0');
  const lower = compareBounds(value.min, zero) === 1 ? value.min : zero;
  const upperCandidate = compareBounds(value.max, zero) === -1 ? negateBound(value.max) : value.max;
  if (upperCandidate === undefined) return TOP;
  return range(value.family, lower, upperCandidate);
}

function negateBound(bound: Bound): Bound | undefined {
  if (bound.kind === 'integer') {
    return bound.value === MIN_SAFE_INTEGER ? undefined : integerBound(-bound.value);
  }
  if (bound.kind === 'decimal') {
    return decimalBound(canonicalDecimal(parseDecimal(bound.value).negated()));
  }
  return scalarBound(-bound.value);
}

function aggregateInterval(
  op: 'sum' | 'min' | 'max',
  operand: ExprNode | undefined,
  declarations: ExpressionDeclarations,
  environment: Environment,
  itemFieldId: string | undefined,
): AbstractValue {
  if (operand?.kind !== 'list' || operand.items.length === 0) return TOP;
  const items = operand.items.map((item) =>
    intervalOf(item, declarations, environment, itemFieldId),
  );
  if (items.some((item) => item.kind === 'top' || item.kind === 'empty')) return TOP;
  if (op === 'min' || op === 'max') {
    const ranges = items.filter((item): item is Range => item.kind === 'range');
    if (ranges.length !== items.length) return TOP;
    const numeric = ranges.every(
      (range) => range.family === 'integer' || range.family === 'decimal',
    );
    const normalized = numeric ? ranges.map(toDecimal) : ranges;
    const normalizedRanges = normalized.filter((item): item is Range => item.kind === 'range');
    if (normalizedRanges.length !== normalized.length) return TOP;
    const family = normalizedRanges[0]?.family;
    if (family === undefined || normalizedRanges.some((range) => range.family !== family)) {
      return TOP;
    }
    if (normalizedRanges.every((range) => range.min === null || range.max === null)) return TOP;
    const lower =
      op === 'min'
        ? normalizedRanges.reduce<Bound | null>(
            (chosen, range) => lesserBound(chosen, range.min),
            null,
          )
        : normalizedRanges.reduce<Bound | null>(
            (chosen, range) => greaterBound(chosen, range.min),
            null,
          );
    const upper =
      op === 'min'
        ? normalizedRanges.reduce<Bound | null>(
            (chosen, range) => lesserBound(chosen, range.max),
            null,
          )
        : normalizedRanges.reduce<Bound | null>(
            (chosen, range) => greaterBound(chosen, range.max),
            null,
          );
    return range(family, lower, upper);
  }
  const numeric = items.map(toDecimal);
  if (numeric.some((item) => item.kind !== 'range')) return TOP;
  let lower: Bound | null = decimalBound('0');
  let upper: Bound | null = decimalBound('0');
  for (const item of numeric) {
    if (item.kind !== 'range') return TOP;
    lower = addBounds(lower, item.min, 'decimal');
    upper = addBounds(upper, item.max, 'decimal');
    if (lower === null || upper === null) return TOP;
  }
  return range('decimal', lower, upper);
}

function truthOfLiteral(node: ExprNode | undefined): Truth | undefined {
  // The analyzer is called from untyped caller code as well as from the checker; a missing node
  // is "cannot say", never a property read on `undefined`.
  if (node === undefined) return undefined;
  if (node.kind !== 'literal' || node.domain !== 'boolean') return undefined;
  return node.value === true ? 'true' : 'false';
}

function comparisonTruth(
  op: '==' | '!=' | '<' | '<=' | '>' | '>=',
  left: AbstractValue,
  right: AbstractValue,
): Truth {
  if (left.kind === 'top' || right.kind === 'top') return 'unknown';
  if (left.kind === 'empty' || right.kind === 'empty') return 'unknown';
  if (left.family !== right.family) return 'unknown';
  if (op === '==') {
    if (isConstant(left) && isConstant(right)) {
      if (left.min === null || right.min === null) return 'unknown';
      return sameBound(left.min, right.min) ? 'true' : 'false';
    }
    return 'unknown';
  }
  if (op === '!=') {
    if (isConstant(left) && isConstant(right)) {
      if (left.min === null || right.min === null) return 'unknown';
      return sameBound(left.min, right.min) ? 'false' : 'true';
    }
    if (left.max !== null && right.min !== null) {
      const order = compareBounds(left.max, right.min);
      if (order === -1 || (order === 0 && (!left.maxInclusive || !right.minInclusive))) {
        return 'true';
      }
    }
    if (left.min !== null && right.max !== null) {
      const order = compareBounds(left.min, right.max);
      if (order === 1 || (order === 0 && (!left.minInclusive || !right.maxInclusive))) {
        return 'true';
      }
    }
    return 'unknown';
  }
  return orderTruth(op, left, right);
}

function orderTruth(op: '<' | '<=' | '>' | '>=', left: Range, right: Range): Truth {
  if (op === '>') return orderTruth('<', right, left);
  if (op === '>=') return orderTruth('<=', right, left);
  if (op === '<') {
    if (left.max !== null && right.min !== null) {
      const order = compareBounds(left.max, right.min);
      if (order === -1) return 'true';
      if (order === 0 && (!left.maxInclusive || !right.minInclusive)) return 'true';
      // `left.max > right.min` proves only that the comparison is not always true: two
      // overlapping ranges satisfy it and still hold for some pair of values. "Always false"
      // is the second block's question, where `left.min` meets `right.max`.
    }
    if (left.min !== null && right.max !== null) {
      const order = compareBounds(left.min, right.max);
      if (order === 1) return 'false';
      if (order === 0 && (!left.minInclusive || !right.maxInclusive)) return 'false';
    }
    return 'unknown';
  }
  if (left.max !== null && right.min !== null) {
    const order = compareBounds(left.max, right.min);
    if (order === -1) return 'true';
    if (order === 0) return 'true';
  }
  if (left.min !== null && right.max !== null) {
    const order = compareBounds(left.min, right.max);
    if (order === 1) return 'false';
    if (order === 0 && (!left.minInclusive || !right.maxInclusive)) return 'false';
  }
  return 'unknown';
}

function compareIntervals(
  op: '==' | '!=' | '<' | '<=' | '>' | '>=',
  left: AbstractValue,
  right: AbstractValue,
): Truth {
  if (left.kind === 'top' || right.kind === 'top') return 'unknown';
  if (left.kind === 'empty' || right.kind === 'empty') return 'unknown';
  if (left.family !== right.family) {
    const numeric = (family: Family): boolean => family === 'integer' || family === 'decimal';
    if (!numeric(left.family) || !numeric(right.family)) return 'unknown';
    return compareIntervals(op, toDecimal(left), toDecimal(right));
  }
  if (op === '==' || op === '!=') return comparisonTruth(op, left, right);
  if (op === '<' || op === '<=') return orderTruth(op, left, right);
  return orderTruth(op, left, right);
}

interface Facts {
  readonly truth: Truth;
  readonly derived: boolean;
  readonly environment: Environment;
}

function conditionFacts(
  node: ExprNode | undefined,
  declarations: ExpressionDeclarations,
  environment: Environment,
  itemFieldId: string | undefined,
): Facts {
  if (node === undefined) return { truth: 'unknown', derived: false, environment };
  const literal = truthOfLiteral(node);
  if (literal !== undefined) {
    return { truth: literal, derived: false, environment };
  }
  switch (node.kind) {
    case 'not': {
      const child = conditionFacts(
        node.args[0] ?? { kind: 'literal', domain: 'null', value: null },
        declarations,
        environment,
        itemFieldId,
      );
      return {
        truth: child.truth === 'true' ? 'false' : child.truth === 'false' ? 'true' : 'unknown',
        derived: child.derived,
        environment,
      };
    }
    case 'and': {
      let current = environment;
      let unknown = false;
      let derived = false;
      for (const arg of node.args) {
        const child = conditionFacts(arg, declarations, current, itemFieldId);
        derived = derived || child.derived;
        if (child.truth === 'false') {
          return { truth: 'false', derived, environment: current };
        }
        if (child.truth === 'unknown') unknown = true;
        current = child.environment;
      }
      return { truth: unknown ? 'unknown' : 'true', derived, environment: current };
    }
    case 'or': {
      let unknown = false;
      let derived = false;
      let merged: Environment | undefined;
      for (const arg of node.args) {
        const child = conditionFacts(arg, declarations, environment, itemFieldId);
        derived = derived || child.derived;
        if (child.truth === 'true') {
          return { truth: 'true', derived, environment };
        }
        if (child.truth === 'unknown') unknown = true;
        if (merged === undefined) merged = child.environment;
        else {
          const union = new Map<string, Interval>();
          for (const [path, interval] of merged) {
            const other = child.environment.get(path);
            if (other === undefined) continue;
            const united = unite(interval, other);
            if (united.kind === 'range' || united.kind === 'empty') union.set(path, united);
          }
          merged = union;
        }
      }
      return { truth: unknown ? 'unknown' : 'false', derived, environment: merged ?? environment };
    }
    case 'compare': {
      const [leftNode, rightNode] = node.args;
      if (leftNode === undefined || rightNode === undefined) {
        return { truth: 'unknown', derived: false, environment };
      }
      const left = intervalOf(leftNode, declarations, environment, itemFieldId);
      const right = intervalOf(rightNode, declarations, environment, itemFieldId);
      const truth = node.op === 'in' ? 'unknown' : compareIntervals(node.op, left, right);
      const narrowed = narrowComparison(node.op, leftNode, rightNode, left, right, environment);
      return { truth, derived: true, environment: narrowed };
    }
    case 'call': {
      if (node.op === 'between') return betweenFacts(node, declarations, environment, itemFieldId);
      return { truth: 'unknown', derived: false, environment };
    }
    default:
      return { truth: 'unknown', derived: false, environment };
  }
}

function narrowComparison(
  op: '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in',
  leftNode: ExprNode,
  rightNode: ExprNode,
  left: AbstractValue,
  right: AbstractValue,
  environment: Environment,
): Environment {
  if (op === 'in') return environment;
  if (leftNode.kind !== 'path' && rightNode.kind !== 'path') return environment;
  const next = new Map(environment);
  if (leftNode.kind === 'path' && right.kind === 'range') {
    next.set(leftNode.path, narrowByComparison(op, left, right));
  }
  if (rightNode.kind === 'path' && left.kind === 'range') {
    const inverted =
      op === '<' ? '>' : op === '<=' ? '>=' : op === '>' ? '<' : op === '>=' ? '<=' : op;
    next.set(rightNode.path, narrowByComparison(inverted, right, left));
  }
  return next;
}

function narrowByComparison(
  op: '==' | '!=' | '<' | '<=' | '>' | '>=',
  current: AbstractValue,
  other: Range,
): Interval {
  const existing = current.kind === 'range' ? current : unbounded(other.family);
  const lower =
    op === '>' || op === '>='
      ? range(other.family, other.min, null, op === '>=' ? true : false)
      : op === '=='
        ? range(other.family, other.min, other.max, other.minInclusive, other.maxInclusive)
        : unbounded(other.family);
  const upper =
    op === '<' || op === '<='
      ? range(other.family, null, other.max, true, op === '<=' ? true : false)
      : unbounded(other.family);
  const narrowed = op === '==' ? lower : intersect(lower, upper);
  const result = intersect(existing, narrowed);
  return result.kind === 'range'
    ? result
    : result.kind === 'empty'
      ? result
      : unbounded(other.family);
}

function betweenFacts(
  node: Extract<ExprNode, { kind: 'call' }>,
  declarations: ExpressionDeclarations,
  environment: Environment,
  itemFieldId: string | undefined,
): Facts {
  const [valueNode, lowNode, highNode] = node.args;
  if (valueNode === undefined || lowNode === undefined || highNode === undefined) {
    return { truth: 'unknown', derived: false, environment };
  }
  const value = intervalOf(valueNode, declarations, environment, itemFieldId);
  const low = intervalOf(lowNode, declarations, environment, itemFieldId);
  const high = intervalOf(highNode, declarations, environment, itemFieldId);
  if (isConstant(low) && isConstant(high) && low.min !== null && high.min !== null) {
    if (compareBounds(low.min, high.min) === 1) {
      return { truth: 'false', derived: true, environment };
    }
  }
  if (value.kind !== 'range' || low.kind !== 'range' || high.kind !== 'range') {
    return { truth: 'unknown', derived: true, environment };
  }
  const lowerTruth = compareIntervals('>=', value, low);
  const upperTruth = compareIntervals('<=', value, high);
  if (lowerTruth === 'false' || upperTruth === 'false') {
    return { truth: 'false', derived: true, environment };
  }
  if (lowerTruth === 'true' && upperTruth === 'true') {
    const next = new Map(environment);
    if (valueNode.kind === 'path') {
      const narrowed = intersect(
        value,
        range(value.family, low.min, high.max, low.minInclusive, high.maxInclusive),
      );
      if (narrowed.kind === 'range') next.set(valueNode.path, narrowed);
    }
    return { truth: 'true', derived: true, environment: next };
  }
  return { truth: 'unknown', derived: true, environment };
}

function shapeOf(node: ExprNode): ValueAnalysis['shape'] {
  if (node.kind === 'compare') return 'comparison';
  if (node.kind === 'and' || node.kind === 'or') return 'connector';
  if (node.kind === 'not') {
    const [child] = node.args;
    if (child?.kind === 'compare') return 'comparison';
  }
  if (node.kind === 'call' && node.op === 'between') return 'comparison';
  return 'other';
}

function invalidConstant(
  node: ExprNode,
  declarations: ExpressionDeclarations,
  environment: Environment,
  itemFieldId: string | undefined,
): string | undefined {
  switch (node.kind) {
    case 'call': {
      if (node.op === 'between') {
        const [valueNode, lowNode, highNode] = node.args;
        if (valueNode !== undefined && lowNode !== undefined && highNode !== undefined) {
          const low = intervalOf(lowNode, declarations, environment, itemFieldId);
          const high = intervalOf(highNode, declarations, environment, itemFieldId);
          if (isConstant(low) && isConstant(high) && low.min !== null && high.min !== null) {
            if (compareBounds(low.min, high.min) === 1) {
              return '`between` states a low bound above its high bound, so the expression is false for every value; write `between(x, low, high)` with `low <= high`';
            }
          }
        }
      }
      for (const arg of node.args) {
        const found = invalidConstant(arg, declarations, environment, itemFieldId);
        if (found !== undefined) return found;
      }
      return undefined;
    }
    case 'literal':
    case 'path':
      return undefined;
    case 'list': {
      for (const item of node.items) {
        const found = invalidConstant(item, declarations, environment, itemFieldId);
        if (found !== undefined) return found;
      }
      return undefined;
    }
    case 'comprehension': {
      const source = invalidConstant(node.source, declarations, environment, itemFieldId);
      if (source !== undefined) return source;
      if (node.valueExpr !== undefined) {
        const value = invalidConstant(node.valueExpr, declarations, environment, itemFieldId);
        if (value !== undefined) return value;
      }
      if (node.predicate !== undefined) {
        return invalidConstant(node.predicate, declarations, environment, itemFieldId);
      }
      return undefined;
    }
    default: {
      for (const arg of node.args) {
        const found = invalidConstant(arg, declarations, environment, itemFieldId);
        if (found !== undefined) return found;
      }
      return undefined;
    }
  }
}

/** Analyse one expression against its declarations, without assuming any other rule's outcome. */
export function analyzeExpression(
  declarations: ExpressionDeclarations,
  node: ExprNode,
  itemFieldId?: string,
): ValueAnalysis {
  const environment: Environment = new Map();
  const facts = conditionFacts(node, declarations, environment, itemFieldId);
  const invalid = invalidConstant(node, declarations, environment, itemFieldId);
  return {
    truth: facts.truth,
    derived: facts.derived,
    shape: shapeOf(node),
    ...(invalid === undefined ? {} : { invalidConstant: invalid }),
  };
}

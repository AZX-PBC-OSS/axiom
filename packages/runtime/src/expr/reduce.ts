import { AxiomError, assertNever } from '../model/errors.js';
import type { DecimalString, LiteralDomain, Undetermined } from '../model/types.js';
import { DEFERRED, isUndetermined, UNKNOWN } from '../model/types.js';
import { isRecord, isSafeInteger } from '../model/values.js';
import type { RuntimeValue } from './runtime-value.js';
import {
  asDecimalString,
  compareDecimalTexts,
  exactAverageDecimalTexts,
  medianDecimalTexts,
} from './decimal.js';
import { compareCodePoints } from './strings.js';

/**
 * The value folds the list aggregates share between the two evaluation doors.
 *
 * A compiled artifact reaches `avg`, `median`, `first` and `last` through the evaluator, which
 * knows each element's declared domain; a documentation example reaches the same operators
 * through `applyBuiltin`, which holds only the values. Both hand the decided elements here, so
 * the arithmetic, the ordering and the empty-list answer are written once (`EXPR-10.2.7` to
 * `EXPR-10.2.10`). The sentinel fold stays with each caller: the evaluator folds a whole
 * sequence, while the example notation folds one list argument.
 */

/** The name a non-numeric element reports, so a refusal says what arrived rather than "not a number". */
function elementSpelling(value: RuntimeValue): string {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'integer';
  if (typeof value === 'string') return 'text';
  if (isRecord(value)) {
    if ('minor' in value || 'currency' in value || 'scale' in value) return 'money';
    if ('value' in value && 'unit' in value) return 'quantity';
    return 'record';
  }
  if (Array.isArray(value)) return 'list';
  return 'null';
}

/**
 * The exact decimal one decided element states.
 *
 * `avg` and `median` are typed over a numeric list, so an element of another domain is a
 * value-stated mismatch: the artifact declared numeric elements and the record produced money,
 * a record or a boolean. It is refused with `ENGINE_ERROR` naming the operator rather than
 * coerced from its spelling, because `"1050"` as a minor unit and `"1050"` as a count are two
 * different readings of the same text.
 */
function numericElement(value: RuntimeValue, op: string, path: string): DecimalString {
  if (typeof value === 'number') {
    if (!isSafeInteger(value)) {
      throw new AxiomError('ENGINE_ERROR', `${op} requires an exact decimal operand`, path);
    }
    return asDecimalString(String(value), path);
  }
  if (typeof value === 'string') return asDecimalString(value, path);
  throw new AxiomError(
    'ENGINE_ERROR',
    `${op} requires numeric elements, got ${elementSpelling(value)}`,
    path,
  );
}

/** `avg(xs)`: the exact mean, or `UNKNOWN` when no finite decimal spells it. */
export function averageValue(values: readonly RuntimeValue[], path = ''): RuntimeValue {
  if (values.length === 0) return UNKNOWN;
  const texts = values.map((value) => numericElement(value, 'avg', path));
  return exactAverageDecimalTexts(texts, path) ?? UNKNOWN;
}

/** `median(xs)`: the middle of the canonical decimal order, an exact midpoint for an even count. */
export function medianValue(values: readonly RuntimeValue[], path = ''): RuntimeValue {
  if (values.length === 0) return UNKNOWN;
  const texts = values.map((value) => numericElement(value, 'median', path));
  return medianDecimalTexts(texts, path) ?? UNKNOWN;
}

/** `first(xs)`: the first element, or `null` for an empty list (`EXPR-10.1.2`). */
export function firstValue(values: readonly RuntimeValue[]): RuntimeValue {
  return values[0] ?? null;
}

/** `last(xs)`: the last element under `EXPR-10.2.10`, or `null` for an empty list. */
export function lastValue(values: readonly RuntimeValue[]): RuntimeValue {
  return lastDecided(values);
}

/**
 * `last(xs)` when the elements may carry the sentinels, `EXPR-10.2.10`.
 *
 * `last` reads every element, because an undetermined element could be the last: an `UNKNOWN`
 * anywhere makes the answer `UNKNOWN` (it beats `DEFERRED`), and `null` is a decided value —
 * the empty value of every domain — so `last([1, null])` is `null` rather than a sentinel.
 * The compiled evaluator already folds this way; the value-only door reaches the same fold
 * here instead of returning an element it cannot prove is last.
 */
export function lastDecided(values: readonly RuntimeValue[]): RuntimeValue {
  let pending: Undetermined | undefined;
  for (const value of values) {
    if (!isUndetermined(value)) continue;
    if (value.undetermined === 'UNKNOWN') pending = UNKNOWN;
    else pending ??= DEFERRED;
  }
  if (pending !== undefined) return pending;
  return values[values.length - 1] ?? null;
}

/**
 * `join(xs, separator)` over elements that may carry the sentinels.
 *
 * A `null` element is the same "no reading" a `null` operand is everywhere else, so it
 * lifts to `UNKNOWN`; an `UNKNOWN` element beats a `DEFERRED` one and no partial string is
 * returned. A non-text element is still a value-stated refusal, because the list's declared
 * element type is text and the store produced something else.
 */
export function joinDecided(
  values: readonly RuntimeValue[],
  separator: string,
  path = '',
): RuntimeValue {
  const parts: string[] = [];
  let deferred: Undetermined | undefined;
  for (const value of values) {
    if (value === null) return UNKNOWN;
    if (isUndetermined(value)) {
      if (value.undetermined === 'UNKNOWN') return UNKNOWN;
      deferred ??= value;
      continue;
    }
    if (typeof value !== 'string') {
      throw new AxiomError('ENGINE_ERROR', 'join requires a list of text', path);
    }
    parts.push(value);
  }
  if (deferred !== undefined) return deferred;
  return parts.join(separator);
}

/** The numeric domains `mode` groups numerically. */
const MODE_NUMERIC: ReadonlySet<LiteralDomain> = new Set(['integer', 'decimal']);

/**
 * The canonical order a `mode` tie compares under: exact decimal value for numerics, code
 * point for text, and `false` before `true` for booleans (`EXPR-10.2.13`). It is a tagged
 * union rather than one text key, because `"n:10" < "n:9"` is exactly the bug the text key
 * caused.
 */
type ModeOrder =
  | { readonly kind: 'numeric'; readonly text: DecimalString }
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'boolean'; readonly value: boolean };

/** One equality class `mode` is counting. */
interface ModeClass {
  readonly value: RuntimeValue;
  readonly order: ModeOrder;
  count: number;
}

/**
 * `mode(xs)`: the most frequent value, with ties broken by the smallest value under the
 * canonical order, `EXPR-10.2.13`.
 *
 * Grouping uses the equality rule the rest of the language uses: two numeric values of the
 * same domain are one class whatever their spelling, and a text value is its own class. The
 * token therefore keeps the declared domain, so `"1"` in a `list<string>` is not the number
 * `1`. The tie-break order is the canonical order the domain already has — exact decimal
 * comparison for numerics, code-point comparison for text, and `false` before `true` for
 * booleans — so the answer is deterministic and does not depend on the order the classes were
 * first seen in.
 *
 * `domain` is the fold's agreed domain (`integer`/`decimal` widen to `decimal`), so a mixed
 * numeric list renders its winner as canonical decimal text rather than leaving the JSON
 * number an integer element arrived as.
 *
 * An empty list is the empty value `null`, like `first`/`last`; `mode` returns an element, not
 * a derived number, so it needs no `UNKNOWN` case of its own.
 */
export function modeValue(
  values: readonly RuntimeValue[],
  domain: LiteralDomain | undefined,
  path = '',
): RuntimeValue {
  if (values.length === 0) return null;
  const classes = new Map<string, ModeClass>();
  for (const value of values) {
    const { token, order, representative } = modeClassOf(value, domain, path);
    const found = classes.get(token);
    if (found === undefined) {
      classes.set(token, { value: representative, order, count: 1 });
      continue;
    }
    found.count += 1;
  }
  let best: ModeClass | undefined;
  for (const candidate of classes.values()) {
    if (best === undefined) {
      best = candidate;
      continue;
    }
    if (candidate.count > best.count) {
      best = candidate;
      continue;
    }
    if (candidate.count === best.count && compareModeOrder(candidate.order, best.order, path) < 0) {
      best = candidate;
    }
  }
  const winner = best?.value ?? null;
  // A mixed integer/decimal list is typed `decimal`, and a decimal result must be canonical
  // text on the wire rather than the JSON number an integer element arrived as.
  if (domain === 'decimal' && typeof winner === 'number') return String(winner);
  return winner;
}

/** An order key that does not match the class it is compared with is a contract violation. */
function orderMismatch(left: ModeOrder, right: ModeOrder, path: string): AxiomError {
  return new AxiomError(
    'ENGINE_ERROR',
    `mode requires one canonical order across its values, got ${left.kind} and ${right.kind}`,
    path,
  );
}

/** The canonical-order comparison `mode` breaks a tie with. */
function compareModeOrder(left: ModeOrder, right: ModeOrder, path: string): number {
  switch (left.kind) {
    case 'numeric':
      if (right.kind !== 'numeric') throw orderMismatch(left, right, path);
      return compareDecimalTexts(left.text, right.text, path);
    case 'text':
      if (right.kind !== 'text') throw orderMismatch(left, right, path);
      return compareCodePoints(left.value, right.value);
    case 'boolean':
      if (right.kind !== 'boolean') throw orderMismatch(left, right, path);
      if (left.value === right.value) return 0;
      return left.value ? 1 : -1;
    default:
      return assertNever(left);
  }
}

/** The domains whose values order by code point, all spelled as text. */
const MODE_TEXT: ReadonlySet<LiteralDomain> = new Set(['string', 'date', 'instant']);

/** The equality token, comparison order and representative value for one element. */
function modeClassOf(
  value: RuntimeValue,
  domain: LiteralDomain | undefined,
  path: string,
): { readonly token: string; readonly order: ModeOrder; readonly representative: RuntimeValue } {
  const numeric = domain === undefined ? typeof value === 'number' : MODE_NUMERIC.has(domain);
  if (numeric) {
    const text = numericElement(value, 'mode', path);
    return { token: `n:${text}`, order: { kind: 'numeric', text }, representative: value };
  }
  if (domain === undefined ? typeof value === 'string' : MODE_TEXT.has(domain)) {
    if (typeof value !== 'string') {
      throw new AxiomError(
        'ENGINE_ERROR',
        `mode requires text elements for the ${domain ?? 'text'} domain, got ${elementSpelling(value)}`,
        path,
      );
    }
    return { token: `t:${value}`, order: { kind: 'text', value }, representative: value };
  }
  if (domain === undefined ? typeof value === 'boolean' : domain === 'boolean') {
    if (typeof value !== 'boolean') {
      throw new AxiomError(
        'ENGINE_ERROR',
        `mode requires boolean elements, got ${elementSpelling(value)}`,
        path,
      );
    }
    return {
      token: `b:${String(value)}`,
      order: { kind: 'boolean', value },
      representative: value,
    };
  }
  throw new AxiomError(
    'ENGINE_ERROR',
    `mode requires scalar elements, got ${elementSpelling(value)}`,
    path,
  );
}

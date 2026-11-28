import type { BuiltinOperator, CallNode, CallOperator } from '@azx-pbc/axiom-runtime';
import type { CheckContext } from './context.js';

/**
 * How many operands one built-in takes.
 *
 * A fixed arity states `min` and `max` together; a variadic operator states `min` and omits
 * `max`. Variadic is a property of an operator's signature, not a general escape hatch: an
 * operator that is n-ary MUST state its upper bound, so a pathological document cannot build
 * a call of unbounded width. Only `concat` is variadic today, with a bound of 32.
 */
export interface Arity {
  /** The fewest operands the signature admits. */
  readonly min: number;
  /** The most it admits, or absent when the operator is variadic. */
  readonly max?: number;
}

const AGGREGATE_ARITY: Arity = { min: 1, max: 1 };

/**
 * The bounds an infix arithmetic call node admits. The source grammar writes `+`, `-` and `*`
 * infix and n-ary, so the compiled node carries at least one operand and has no fixed width;
 * unary `-` is the one-operand spelling. `/` is the exception: it is binary and
 * left-associative, so its node never states a run.
 */
const ARITHMETIC_ARITY: Arity = { min: 1 };
const DIVISION_ARITY: Arity = { min: 2, max: 2 };

/** Per-name arity. */
const ARITY: Record<BuiltinOperator, Arity> = {
  len: { min: 1, max: 1 },
  lower: { min: 1, max: 1 },
  upper: { min: 1, max: 1 },
  trim: { min: 1, max: 1 },
  starts_with: { min: 2, max: 2 },
  ends_with: { min: 2, max: 2 },
  contains: { min: 2, max: 2 },
  between: { min: 3, max: 3 },
  ascii_match: { min: 2, max: 2 },
  is_email: { min: 1, max: 1 },
  is_phone: { min: 1, max: 1 },
  is_url: { min: 1, max: 1 },
  is_unique: { min: 1, max: 2 },
  all: AGGREGATE_ARITY,
  any: AGGREGATE_ARITY,
  present: { min: 1, max: 1 },
  absent: { min: 1, max: 1 },
  empty: { min: 1, max: 1 },
  is_relevant: { min: 1, max: 1 },
  sum: AGGREGATE_ARITY,
  count_where: AGGREGATE_ARITY,
  count_distinct: { min: 1, max: 1 },
  min: AGGREGATE_ARITY,
  max: AGGREGATE_ARITY,
  to_decimal: { min: 1, max: 1 },
  to_string: { min: 1, max: 1 },
  parse_integer: { min: 1, max: 1 },
  parse_decimal: { min: 1, max: 1 },
  round: { min: 2, max: 2 },
  round_up: { min: 2, max: 2 },
  round_down: { min: 2, max: 2 },
  round_even: { min: 2, max: 2 },
  pow: { min: 2, max: 2 },
  money_minor: { min: 1, max: 1 },
  money_from_minor: { min: 4, max: 4 },
  money_currency: { min: 1, max: 1 },
  money_scale: { min: 1, max: 1 },
  add_days: { min: 2, max: 2 },
  add_months: { min: 2, max: 2 },
  add_minutes: { min: 2, max: 2 },
  days_between: { min: 2, max: 2 },
  months_between: { min: 2, max: 2 },
  minutes_between: { min: 2, max: 2 },
  duration_minutes: { min: 1, max: 1 },
  duration_seconds: { min: 1, max: 1 },
  in_set: { min: 2, max: 3 },
  lookup: { min: 2, max: 3 },
  decide_keys: { min: 2, max: 3 },
  digest: { min: 2, max: 2 },
  member: { min: 2, max: 2 },
  keys: { min: 1, max: 1 },
  values: { min: 1, max: 1 },
  has_cap: { min: 1, max: 1 },
  rule_ok: { min: 1, max: 1 },
  no_blocking: { min: 1, max: 1 },
  rule_ok_in: { min: 1, max: 1 },
  no_blocking_in: { min: 1, max: 1 },
  required_in: { min: 1, max: 1 },
  abs: { min: 1, max: 1 },
  ceil: { min: 1, max: 1 },
  floor: { min: 1, max: 1 },
  avg: AGGREGATE_ARITY,
  median: AGGREGATE_ARITY,
  first: AGGREGATE_ARITY,
  last: AGGREGATE_ARITY,
  replace: { min: 3, max: 3 },
  split: { min: 2, max: 2 },
  join: { min: 2, max: 2 },
  substring: { min: 3, max: 3 },
  index_of: { min: 2, max: 2 },
  add_years: { min: 2, max: 2 },
  start_of_day: { min: 1, max: 1 },
  civil_date: { min: 1, max: 1 },
  matches: { min: 2, max: 3 },
  map: AGGREGATE_ARITY,
  filter: AGGREGATE_ARITY,
  mode: AGGREGATE_ARITY,
  concat: { min: 2, max: 32 },
  year: { min: 1, max: 1 },
  month: { min: 1, max: 1 },
  day: { min: 1, max: 1 },
  weekday: { min: 1, max: 1 },
  parse_date: { min: 1, max: 1 },
  parse_instant: { min: 1, max: 1 },
  sort: { min: 1, max: 1 },
  slice: { min: 3, max: 3 },
  distinct: { min: 1, max: 1 },
  reverse: { min: 1, max: 1 },
};

export function arityText(arity: Arity): string {
  if (arity.max === undefined) return `at least ${String(arity.min)} arguments`;
  if (arity.min === arity.max) {
    return `${String(arity.min)} argument${arity.min === 1 ? '' : 's'}`;
  }
  return `${String(arity.min)} to ${String(arity.max)} arguments`;
}

/**
 * The arity one call operator's compiled node admits.
 *
 * One table serves the typechecker and the compiled-node boundary, so a node the boundary
 * admits is one the checker's signature accepts: a metaschema-valid `call` may otherwise state
 * `len` with two operands, and the boundary would pass it to an evaluator whose only defence is
 * a second table. Arithmetic is stated here too, because `call` nodes carry `+`, `-` and `*`.
 */
export function arityOf(op: CallOperator): Arity {
  if (op === '/' || op === '%' || op === '//') return DIVISION_ARITY;
  return op === '+' || op === '-' || op === '*' ? ARITHMETIC_ARITY : ARITY[op];
}

/**
 * The bounds one callable built-in's signature admits, for the frozen-grammar gate.
 *
 * The grammar states each built-in's width; this is the same fact from the table the typechecker
 * enforces, so `test/dsl/grammar-lock.test.ts` can compare the published production with the
 * compiled behaviour. It is on `@azx-pbc/axiom-compiler/testing`, not a host door: a host has no
 * reason to ask, and the signature belongs to the compile it already runs.
 */
export function builtinArity(name: BuiltinOperator): Arity {
  return ARITY[name];
}

/**
 * The source form a short call most likely meant.
 *
 * A missing operand is otherwise reported only as a count, which tells an author that
 * `starts_with(s)` is wrong without naming the operand the signature requires
 * (`EXPR-11.1.4`). Each repair is a complete expression, so the diagnostics-repair gate can
 * parse it.
 */
const SHORT_CALL_REPAIR: Partial<Record<BuiltinOperator, string>> = {
  round: 'round(x, 2)',
  round_up: 'round_up(x, 2)',
  round_down: 'round_down(x, 2)',
  round_even: 'round_even(x, 2)',
  pow: 'pow(x, y)',
  money_from_minor: 'money_from_minor(x, "AUD", 2, "half_up")',
  between: 'between(x, low, high)',
  starts_with: 'starts_with(s, p)',
  ends_with: 'ends_with(s, p)',
  contains: 'contains(s, p)',
};

/** The repair for a call whose extra operand states a rounding the signature does not take. */
const TOO_MANY_REPAIR: Partial<Record<BuiltinOperator, string>> = {
  round:
    'the rounding is the function name: write `round_up(x, 2)`, `round_down(x, 2)` or `round_even(x, 2)`',
  pow: 'a stated scale is a composition: write `round(pow(a, b), places)`',
};

/** Refuses a built-in called with a count outside its signature. */
export function requireArity(ctx: CheckContext, op: BuiltinOperator, node: CallNode): void {
  const arity = ARITY[op];
  const maximum = arity.max;
  if (node.args.length < arity.min || (maximum !== undefined && node.args.length > maximum)) {
    const tooMany = maximum !== undefined && node.args.length > maximum;
    const extra = tooMany ? TOO_MANY_REPAIR[op] : undefined;
    const repair = tooMany
      ? extra
      : SHORT_CALL_REPAIR[op] === undefined
        ? undefined
        : `write \`${SHORT_CALL_REPAIR[op]}\``;
    throw ctx.mismatch(
      node,
      `\`${op}\` takes ${arityText(arity)}, found ${String(node.args.length)}${repair === undefined ? '' : `; ${repair}`}`,
    );
  }
}

/**
 * Documentation registry for runtime built-in functions. Evaluation lives in `builtins.ts`;
 * this module holds only reference metadata used to generate documentation pages, keeping
 * prose updates separate from the evaluator.
 *
 * Normative clause mappings live in `spec/corpus/expr/clause-attribution.json` and join to
 * these records by built-in name and exact example expression.
 */
import type { DiagnosticCode } from '../model/types.js';
import type { ImplementedOperator } from './builtins.js';

export { containsSentinel, evaluateExample, parseExampleExpression } from './example-expression.js';
export type {
  ExampleArithmetic,
  ExampleCall,
  ExampleCompare,
  ExampleList,
  ExampleLiteral,
  ExampleNode,
  ExampleOperator,
  ExampleSentinel,
} from './example-expression.js';

/**
 * A single documented example for a built-in: an expression and its exact expected result.
 * Normative clauses are stored in `spec/corpus/expr/` and joined by built-in name and
 * expression text.
 */
export interface BuiltinExample {
  readonly expr: string;
  readonly expected: string;
}

/**
 * Documentation record for one built-in function. Generated reference pages are built
 * directly from these records so signatures, behavior notes, and examples stay in sync
 * with the implementation.
 */
export interface BuiltinDoc {
  readonly name: ImplementedOperator;
  readonly signature: string;
  readonly summary: string;
  /** Alternative source syntax that lowers to this built-in call. */
  readonly spellings?: readonly string[];
  readonly resultOnUndetermined: string;
  /** Diagnostic codes that a call can raise. */
  readonly errors: readonly DiagnosticCode[];
  readonly examples: readonly BuiltinExample[];
}

/**
 * Documented built-in functions rendered into reference pages. Entries are keyed by
 * `ImplementedOperator` and checked against `IMPLEMENTED_OPERATORS` in tests so every
 * implemented operator ships with documentation.
 *
 * Each entry provides a signature, summary, possible diagnostic codes, and at least two
 * examples (including one with an undetermined input). Clause mappings are stored in
 * `spec/corpus/expr/clause-attribution.json`.
 */
export const WALKING_SKELETON_BUILTINS: readonly BuiltinDoc[] = [
  {
    name: 'between',
    signature: 'between(x: T, low: T, high: T) -> boolean',
    summary:
      'Checks whether `x` falls in the inclusive range `low <= x <= high`. Uses the same ordering rules as `<` without repeating the operand.',
    resultOnUndetermined: 'Returns the undetermined sentinel (`UNKNOWN` or `DEFERRED`).',
    errors: ['ENGINE_ERROR', 'INVALID_CONSTANT_EXPRESSION'],
    examples: [
      { expr: 'between(2, 1, 3)', expected: 'true' },
      { expr: 'between(1, 2, 3)', expected: 'false' },
      { expr: 'between(UNKNOWN, 1, 3)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'rule_ok_in',
    signature: 'rule_ok_in(stepId: string) -> boolean',
    summary:
      'Returns `true` if every rule placed on the specified layout step passes. `stepId` must be a string literal referencing a declared step; an undeclared step raises an engine error.',
    resultOnUndetermined:
      'Folds the admission outcomes of the placed rules with `and`: `FAIL` beats `UNKNOWN`, `UNKNOWN` beats `DEFERRED`. A step whose only undetermined rule is `DEFERRED` returns `DEFERRED`.',
    errors: ['ENGINE_ERROR', 'RULE_REFERENCE', 'UNKNOWN_IDENTIFIER'],
    examples: [
      { expr: 'rule_ok_in("s_details")', expected: 'UNKNOWN' },
      { expr: 'rule_ok_in(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'no_blocking_in',
    signature: 'no_blocking_in(stepId: string) -> boolean',
    summary:
      'Returns `true` when no `block`-severity rule on the specified layout step is blocking. Returns `false` if any `block`-severity rule fails, is `UNKNOWN`, or is `DEFERRED`.',
    resultOnUndetermined:
      'Returns `false` when any placed `block`-severity rule is `UNKNOWN`, `DEFERRED`, or blocking `FAIL`.',
    errors: ['ENGINE_ERROR', 'RULE_REFERENCE', 'UNKNOWN_IDENTIFIER'],
    examples: [
      { expr: 'no_blocking_in("s_details")', expected: 'UNKNOWN' },
      { expr: 'no_blocking_in(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'required_in',
    signature: 'required_in(stepId: string) -> boolean',
    summary:
      'Returns `true` when every active `required` rule on the specified layout step has a value present. Lets a gate check all required fields in a step with a single call.',
    resultOnUndetermined:
      'Folds the requirement outcomes of the step with `and`: `FAIL` beats `UNKNOWN`, `UNKNOWN` beats `DEFERRED`. A step whose only undetermined requirement is `DEFERRED` returns `DEFERRED`.',
    errors: ['ENGINE_ERROR', 'RULE_REFERENCE', 'UNKNOWN_IDENTIFIER'],
    examples: [
      { expr: 'required_in("s_details")', expected: 'UNKNOWN' },
      { expr: 'required_in(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'sum',
    signature:
      'sum(xs: list<decimal | integer | money | quantity | duration>) -> decimal | money | quantity | duration; sum(x in xs: expr) -> decimal | money | quantity | duration',
    summary:
      'Returns the exact total of all elements in a list. An empty list of numbers returns decimal `"0"`. An empty list of money, quantities, or durations returns `UNKNOWN` because it has no currency or unit.',
    resultOnUndetermined:
      'Returns `UNKNOWN` when the list or any element is `UNKNOWN`, `DEFERRED` when the list or an element is `DEFERRED` and none is `UNKNOWN`, and never a partial total.',
    errors: ['ENGINE_ERROR', 'UNDECIDED_AGGREGATE'],
    examples: [
      { expr: 'sum([])', expected: '"0"' },
      { expr: 'sum([decimal "10", decimal "15.5"])', expected: '"25.5"' },
      { expr: 'sum(UNKNOWN)', expected: 'UNKNOWN' },
      {
        expr: 'sum([decimal "10", UNKNOWN])',
        expected: 'UNKNOWN',
      },
      {
        expr: 'sum([decimal "1.5", decimal "2.5"])',
        expected: '"4"',
      },
    ],
  },
  {
    name: 'money_minor',
    signature: 'money_minor(m: money) -> decimal',
    summary:
      'Extracts the minor-unit amount of a money value as an exact decimal. Use this for computed money values where direct member access (`m.minor`) is unavailable; use `money_currency` and `money_scale` for the other fields.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'money_minor(money { "minor": "1050", "currency": "AUD", "scale": 2 })',
        expected: '"1050"',
      },
      { expr: 'money_minor(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'money_from_minor',
    signature:
      'money_from_minor(x: decimal | integer, currency: string, scale: integer, mode: mode) -> money',
    summary:
      'Converts a decimal or integer minor-unit amount into a money value. Requires an explicit rounding mode so fractional minor units are rounded predictably.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'money_from_minor(decimal "13.5", "AUD", 2, "half_up")',
        expected: '{"minor": "14", "currency": "AUD", "scale": 2}',
      },
      {
        expr: 'money_from_minor(decimal "-0.4", "AUD", 0, "half_up")',
        expected: '{"minor": "0", "currency": "AUD", "scale": 0}',
      },
      {
        expr: 'money_from_minor(DEFERRED, "AUD", 2, "half_up")',
        expected: 'DEFERRED',
      },
    ],
  },
  {
    name: 'money_currency',
    signature: 'money_currency(m: money) -> string',
    summary: 'Returns the three-letter ISO currency code of a money value.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'money_currency(money { "minor": "1050", "currency": "AUD", "scale": 2 })',
        expected: '"AUD"',
      },
      { expr: 'money_currency(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'money_scale',
    signature: 'money_scale(m: money) -> integer',
    summary:
      'Returns the decimal scale (number of fractional digits) of a money value. Two money values must have the same currency and scale to be added or subtracted.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'money_scale(money { "minor": "1050", "currency": "AUD", "scale": 2 })',
        expected: '2',
      },
      { expr: 'money_scale(DEFERRED)', expected: 'DEFERRED' },
    ],
  },
  {
    name: 'add_days',
    signature: 'add_days(d: date, n: integer) -> date',
    summary: 'Shifts a civil date by `n` whole days across month and leap-year boundaries.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'add_days(date "2026-01-31", 1)',
        expected: '"2026-02-01"',
      },
      { expr: 'add_days(UNKNOWN, 1)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'add_months',
    signature: 'add_months(d: date, n: integer) -> date',
    summary:
      'Shifts a civil date by `n` whole months, clamping to the last valid day of the target month (for example, `2026-01-31` plus 1 month is `2026-02-28`).',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'add_months(date "2026-01-31", 1)',
        expected: '"2026-02-28"',
      },
      { expr: 'add_months(DEFERRED, 1)', expected: 'DEFERRED' },
    ],
  },
  {
    name: 'add_minutes',
    signature: 'add_minutes(t: instant | time, n: integer) -> instant | time',
    summary:
      'Shifts a UTC instant or wall-clock time by `n` whole minutes. A `time` wraps within the 24-hour clock. An `instant` crosses day boundaries and fails with `ENGINE_ERROR` if the result leaves the four-digit year range.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'add_minutes(instant "2026-01-31T23:30:00.000Z", 45)',
        expected: '"2026-02-01T00:15:00.000Z"',
      },
      { expr: 'add_minutes(UNKNOWN, 45)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'days_between',
    signature: 'days_between(a: date, b: date) -> integer',
    summary: 'Returns the signed number of whole days from date `a` to date `b`.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'days_between(date "2026-01-31", date "2026-03-01")',
        expected: '29',
      },
      {
        expr: 'days_between(UNKNOWN, date "2026-03-01")',
        expected: 'UNKNOWN',
      },
    ],
  },
  {
    name: 'months_between',
    signature: 'months_between(a: date, b: date) -> integer',
    summary:
      'Returns the signed number of whole months from date `a` to date `b`, truncated toward zero.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'months_between(date "2026-01-31", date "2026-04-30")',
        expected: '3',
      },
      {
        expr: 'months_between(UNKNOWN, date "2026-04-30")',
        expected: 'UNKNOWN',
      },
    ],
  },
  {
    name: 'trim',
    signature: 'trim(s: string) -> string',
    summary:
      'Removes leading and trailing ASCII whitespace in a single linear pass. Non-ASCII whitespace is left unchanged so behavior stays identical across platforms.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'trim("  padded  ")', expected: '"padded"' },
      { expr: 'trim("\\t x \\n")', expected: '"x"' },
      { expr: 'trim(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'is_email',
    signature: 'is_email(s: string) -> boolean',
    summary:
      'Returns `true` if `s` is an ASCII email address of at most 254 characters with a dot-atom local part and a domain containing at least two labels.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'is_email("clerk@example.com")', expected: 'true' },
      { expr: 'is_email("clerk@example")', expected: 'false' },
      { expr: 'is_email(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'is_phone',
    signature: 'is_phone(s: string) -> boolean',
    summary:
      'Returns `true` if `s` is a strict E.164 phone number: a leading `+` followed by 1 to 15 ASCII digits starting with a non-zero digit.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'is_phone("+61491570006")', expected: 'true' },
      { expr: 'is_phone("0491570006")', expected: 'false' },
      { expr: 'is_phone(DEFERRED)', expected: 'DEFERRED' },
    ],
  },
  {
    name: 'is_url',
    signature: 'is_url(s: string) -> boolean',
    summary:
      'Returns `true` if `s` is an ASCII `http://` or `https://` URL of at most 2048 characters with a valid host name and optional port.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'is_url("https://example.com/a")', expected: 'true' },
      { expr: 'is_url("ftp://example.com")', expected: 'false' },
      { expr: 'is_url(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'empty',
    signature: 'empty(x: T) -> boolean',
    summary:
      'Returns `true` if `x` has no content: an omitted path, `null`, `""`, or `[]`. Returns `false` for `0`, `false`, and any other populated value. Matches `len(x) == 0` for strings and lists, whereas `present` only checks whether a value exists.',
    resultOnUndetermined:
      'Returns `UNKNOWN` for an unreadable or undetermined path, and `DEFERRED` for a redacted path. Propagates value sentinels unchanged.',
    errors: [],
    examples: [
      { expr: 'empty(null)', expected: 'true' },
      { expr: 'empty("")', expected: 'true' },
      { expr: 'empty([])', expected: 'true' },
      { expr: 'empty(0)', expected: 'false' },
      { expr: 'empty(parse_integer("nope"))', expected: 'true' },
      { expr: 'empty(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'to_decimal',
    signature: 'to_decimal(x: integer | decimal) -> decimal',
    summary:
      'Converts an integer or decimal to an exact decimal so integer values can participate in decimal arithmetic explicitly.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'to_decimal(4)', expected: '"4"' },
      { expr: 'to_decimal(decimal "1.5")', expected: '"1.5"' },
      { expr: 'to_decimal(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'to_string',
    signature:
      'to_string(x: string | integer | decimal | boolean | date | instant | money) -> string',
    summary:
      'Formats a scalar value as canonical text. Formats money at its declared scale without a currency symbol or grouping (use `money_currency` for the code). Rejects records and lists.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'to_string(42)', expected: '"42"' },
      { expr: 'to_string(true)', expected: '"true"' },
      {
        expr: 'to_string(money { "minor": "1050", "currency": "AUD", "scale": 2 })',
        expected: '"10.50"',
      },
      { expr: 'to_string(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'parse_integer',
    signature: 'parse_integer(s: string) -> integer | null',
    summary:
      'Parses a canonical integer string, returning `null` when the string does not match. Leading zeros, `+`, `-0`, decimals, surrounding whitespace, and out-of-range values return `null`.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'parse_integer("42")', expected: '42' },
      { expr: 'parse_integer("007")', expected: 'null' },
      { expr: 'parse_integer(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'parse_decimal',
    signature: 'parse_decimal(s: string) -> decimal | null',
    summary:
      'Parses a canonical decimal string, returning `null` when the string does not match. Trailing zeros (`"1.50"`), scientific notation, and values outside the numeric budget return `null`.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'parse_decimal("1.5")', expected: '"1.5"' },
      { expr: 'parse_decimal("1.50")', expected: 'null' },
      { expr: 'parse_decimal(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'len',
    signature: 'len(x: string | list<T>) -> integer',
    summary: 'Returns the number of Unicode code points in a string or elements in a list.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'len("café")', expected: '4' },
      { expr: 'len(["a", "b"])', expected: '2' },
      { expr: 'len(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'lower',
    signature: 'lower(s: string) -> string',
    summary:
      'Converts ASCII uppercase letters (`A`-`Z`) to lowercase and leaves all other code points unchanged.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'lower("ABC")', expected: '"abc"' },
      { expr: 'lower("É")', expected: '"É"' },
      { expr: 'lower(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'upper',
    signature: 'upper(s: string) -> string',
    summary:
      'Converts ASCII lowercase letters (`a`-`z`) to uppercase and leaves all other code points unchanged.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'upper("abc")', expected: '"ABC"' },
      { expr: 'upper(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'starts_with',
    signature: 'starts_with(s: string, prefix: string) -> boolean',
    summary: 'Checks whether `s` begins with the literal, case-sensitive substring `prefix`.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'starts_with("abc", "ab")', expected: 'true' },
      { expr: 'starts_with(UNKNOWN, "ab")', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'ends_with',
    signature: 'ends_with(s: string, suffix: string) -> boolean',
    summary: 'Checks whether `s` ends with the literal, case-sensitive substring `suffix`.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'ends_with("abc", "bc")', expected: 'true' },
      { expr: 'ends_with("abc", UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'contains',
    signature: 'contains(s: string, part: string) -> boolean',
    summary: 'Checks whether `s` contains the literal, case-sensitive substring `part`.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'contains("abc", "b")', expected: 'true' },
      { expr: 'contains("abc", UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'ascii_match',
    signature: 'ascii_match(s: string, pattern: string) -> boolean',
    summary:
      'Matches the entire string `s` against an anchored regular expression from the bounded ASCII subset. Rejects unsupported regex constructs.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR', 'PATTERN_UNSUPPORTED'],
    examples: [
      {
        expr: 'ascii_match("A-12", "[A-Z]-[0-9]+")',
        expected: 'true',
      },
      { expr: 'ascii_match(UNKNOWN, "[A-Z]")', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'round',
    signature: 'round(x: decimal, places: integer) -> decimal',
    summary:
      "Rounds `x` to `places` decimal places using nearest-with-ties-away-from-zero rounding (matching Excel's `ROUND`).",
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'round(decimal "2.5", 0)', expected: '"3"' },
      { expr: 'round(decimal "1.25", 1)', expected: '"1.3"' },
      { expr: 'round(UNKNOWN, 2)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'round_up',
    signature: 'round_up(x: decimal, places: integer) -> decimal',
    summary: "Rounds `x` away from zero to `places` decimal places (matching Excel's `ROUNDUP`).",
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'round_up(decimal "1.21", 1)', expected: '"1.3"' },
      { expr: 'round_up(decimal "-1.21", 1)', expected: '"-1.3"' },
      { expr: 'round_up(UNKNOWN, 1)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'round_down',
    signature: 'round_down(x: decimal, places: integer) -> decimal',
    summary: "Rounds `x` toward zero to `places` decimal places (matching Excel's `ROUNDDOWN`).",
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'round_down(decimal "1.29", 1)', expected: '"1.2"' },
      { expr: 'round_down(decimal "-1.29", 1)', expected: '"-1.2"' },
      { expr: 'round_down(UNKNOWN, 1)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'round_even',
    signature: 'round_even(x: decimal, places: integer) -> decimal',
    summary:
      "Rounds `x` to `places` decimal places with ties rounded to the nearest even digit (banker's rounding).",
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'round_even(decimal "2.5", 0)', expected: '"2"' },
      { expr: 'round_even(decimal "3.5", 0)', expected: '"4"' },
      { expr: 'round_even(UNKNOWN, 0)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'pow',
    signature: 'pow(x: integer | decimal, y: number) -> integer | decimal',
    summary:
      'Raises `x` to the power `y`. Non-negative integer exponents are computed exactly (integer bases stay integers and decimal bases stay decimals). Negative or fractional exponents return canonical decimal text rounded to 34 significant digits using half-even rounding. Infix `**` and `^` only accept non-negative integer exponents.',
    spellings: ['`a ** b`', '`a ^ b`'],
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'pow(2, 10)', expected: '1024' },
      { expr: 'pow(decimal "1.05", 3)', expected: '"1.157625"' },
      { expr: 'pow(2, 0)', expected: '1' },
      { expr: 'pow(UNKNOWN, 2)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'minutes_between',
    signature:
      'minutes_between(a: instant | time | duration, b: instant | time | duration) -> integer',
    summary:
      'Returns the signed number of whole minutes from `a` to `b` for two instants, wall-clock times, or durations.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'minutes_between(instant "2026-01-31T00:00:00.000Z", instant "2026-01-31T01:30:00.000Z")',
        expected: '90',
      },
      {
        expr: 'minutes_between(UNKNOWN, instant "2026-01-31T01:30:00.000Z")',
        expected: 'UNKNOWN',
      },
    ],
  },
  {
    name: 'duration_minutes',
    signature: 'duration_minutes(d: duration) -> integer',
    summary:
      'Converts a duration in seconds, minutes, or hours into whole minutes. Fails with `ENGINE_ERROR` if the conversion would lose fractional minutes.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'duration_minutes(UNKNOWN)', expected: 'UNKNOWN' },
      { expr: 'duration_minutes(DEFERRED)', expected: 'DEFERRED' },
    ],
  },
  {
    name: 'duration_seconds',
    signature: 'duration_seconds(d: duration) -> integer',
    summary:
      'Converts a duration in seconds, minutes, or hours into whole seconds. Fails with `ENGINE_ERROR` if the conversion would lose precision.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'duration_seconds(UNKNOWN)', expected: 'UNKNOWN' },
      { expr: 'duration_seconds(DEFERRED)', expected: 'DEFERRED' },
    ],
  },
  {
    name: 'abs',
    signature: 'abs(x: integer | decimal | money) -> integer | decimal | money',
    summary:
      'Returns the absolute value of `x` without changing its type. Integers remain integers, decimals remain exact decimals, and money keeps its currency and scale.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'abs(-7)', expected: '7' },
      { expr: 'abs(decimal "-2.5")', expected: '"2.5"' },
      {
        expr: 'abs(money { "minor": "-1050", "currency": "AUD", "scale": 2 })',
        expected: '{"minor": "1050", "currency": "AUD", "scale": 2}',
      },
      { expr: 'abs(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'ceil',
    signature: 'ceil(x: decimal) -> integer',
    summary:
      'Returns the smallest integer greater than or equal to `x` (rounding toward positive infinity). Fails with an error if the result exceeds the safe integer range.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR', 'INVALID_CONSTANT_EXPRESSION'],
    examples: [
      { expr: 'ceil(decimal "2.1")', expected: '3' },
      { expr: 'ceil(decimal "-2.9")', expected: '-2' },
      { expr: 'ceil(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'floor',
    signature: 'floor(x: decimal) -> integer',
    summary:
      'Returns the largest integer less than or equal to `x` (rounding toward negative infinity). Fails with an error if the result exceeds the safe integer range.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR', 'INVALID_CONSTANT_EXPRESSION'],
    examples: [
      { expr: 'floor(decimal "2.9")', expected: '2' },
      { expr: 'floor(decimal "-2.1")', expected: '-3' },
      { expr: 'floor(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'avg',
    signature: 'avg(xs: list<integer | decimal>) -> decimal; avg(x in xs: expr) -> decimal',
    summary:
      'Returns the exact arithmetic mean of a numeric list as a canonical decimal. Returns `UNKNOWN` for empty lists or non-terminating decimal quotients (use `round(sum(xs) / len(xs), places)` when you want explicit rounding). Rejects money lists because dividing by a count may not land on an exact minor unit.',
    resultOnUndetermined:
      'Returns `UNKNOWN` when the list or any element is `UNKNOWN`, `DEFERRED` when the list or an element is `DEFERRED` and none is `UNKNOWN`, and never a partial average.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'avg([decimal "1", decimal "2", decimal "3"])', expected: '"2"' },
      { expr: 'avg([decimal "0", decimal "1"])', expected: '"0.5"' },
      { expr: 'avg([])', expected: 'UNKNOWN' },
      { expr: 'avg([decimal "1", decimal "2", decimal "2"])', expected: 'UNKNOWN' },
      { expr: 'avg(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'median',
    signature: 'median(xs: list<integer | decimal>) -> decimal; median(x in xs: expr) -> decimal',
    summary:
      'Returns the middle value of a sorted numeric list, or the exact midpoint of the two middle values when the count is even. Uses exact decimal comparison and division, returning `UNKNOWN` for an empty list.',
    resultOnUndetermined:
      'Returns `UNKNOWN` when the list or any element is `UNKNOWN`, `DEFERRED` when the list or an element is `DEFERRED` and none is `UNKNOWN`, and never a partial result.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'median([decimal "1", decimal "2"])', expected: '"1.5"' },
      { expr: 'median([decimal "3", decimal "1", decimal "2"])', expected: '"2"' },
      { expr: 'median([])', expected: 'UNKNOWN' },
      { expr: 'median(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'first',
    signature: 'first(xs: list<T>) -> T | null; first(x in xs: expr) -> T | null',
    summary: 'Returns the first element of a primitive list, or `null` if the list is empty.',
    resultOnUndetermined:
      'Returns the undetermined sentinel if the list or its first element is undetermined.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'first([decimal "1", decimal "2"])', expected: '"1"' },
      { expr: 'first([])', expected: 'null' },
      { expr: 'first(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'last',
    signature: 'last(xs: list<T>) -> T | null; last(x in xs: expr) -> T | null',
    summary: 'Returns the last element of a primitive list, or `null` if the list is empty.',
    resultOnUndetermined:
      'Returns the undetermined sentinel if the list or its last element is undetermined.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'last([decimal "1", decimal "2"])', expected: '"2"' },
      { expr: 'last([])', expected: 'null' },
      { expr: 'last(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'replace',
    signature: 'replace(s: string, find: string, with: string) -> string',
    summary:
      'Replaces every non-overlapping literal occurrence of `find` in `s` with `with`, scanning left to right. Rejects an empty `find` string with `ENGINE_ERROR`.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'replace("a-b-a", "-", "+")', expected: '"a+b+a"' },
      { expr: 'replace("banana", "na", "NA")', expected: '"baNANA"' },
      { expr: 'replace(UNKNOWN, "-", "+")', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'split',
    signature: 'split(s: string, separator: string) -> list<string>',
    summary:
      'Splits `s` at every literal occurrence of `separator`, left to right. Rejects an empty separator with `ENGINE_ERROR`. Splitting `""` returns `[""]`.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'split("a,b,c", ",")', expected: '["a", "b", "c"]' },
      { expr: 'split("", ",")', expected: '[""]' },
      { expr: 'split(UNKNOWN, ",")', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'join',
    signature: 'join(xs: list<string>, separator: string) -> string',
    summary:
      'Concatenates a list of strings with `separator` between adjacent elements. Returns `""` for an empty list.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'join(["a", "b"], "-")', expected: '"a-b"' },
      { expr: 'join([], "-")', expected: '""' },
      { expr: 'join(UNKNOWN, "-")', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'substring',
    signature: 'substring(s: string, start: integer, length: integer) -> string',
    summary:
      'Returns up to `length` Unicode code points from `s` starting at index `start`. Out-of-bounds indices clamp to the end of the string. Negative `start` or `length` raises `ENGINE_ERROR`.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'substring("abcdef", 2, 3)', expected: '"cde"' },
      { expr: 'substring("abc", 2, 5)', expected: '"c"' },
      { expr: 'substring(UNKNOWN, 1, 2)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'index_of',
    signature: 'index_of(s: string, find: string) -> integer',
    summary:
      'Returns the zero-based Unicode code-point index of the first literal occurrence of `find` in `s`, or `-1` if not found. Returns `0` when `find` is `""`.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'index_of("banana", "na")', expected: '2' },
      { expr: 'index_of("abc", "z")', expected: '-1' },
      { expr: 'index_of(UNKNOWN, "a")', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'add_years',
    signature: 'add_years(d: date, n: integer) -> date',
    summary:
      'Shifts a civil date by `n` whole years, clamping February 29 to February 28 when the target year is not a leap year.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'add_years(date "2024-02-29", 1)', expected: '"2025-02-28"' },
      { expr: 'add_years(date "2024-02-29", 4)', expected: '"2028-02-29"' },
      { expr: 'add_years(UNKNOWN, 1)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'start_of_day',
    signature: 'start_of_day(t: instant) -> instant',
    summary:
      'Truncates a UTC instant to `00:00:00.000Z` on the same UTC date. Operates in UTC because instants have no timezone offset.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'start_of_day(instant "2026-03-01T13:45:12.345Z")',
        expected: '"2026-03-01T00:00:00.000Z"',
      },
      { expr: 'start_of_day(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'civil_date',
    signature: 'civil_date(t: instant) -> date',
    summary:
      'Extracts the UTC civil date (`YYYY-MM-DD`) from an instant. Use `start_of_day` if you want to keep the value as an `instant` at midnight UTC.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'civil_date(instant "2026-03-01T13:45:12.345Z")',
        expected: '"2026-03-01"',
      },
      { expr: 'civil_date(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'matches',
    signature: 'matches(s: string, pattern: string, flags?: string) -> boolean',
    summary:
      'Tests `s` against an ECMAScript Unicode regular expression (`u` flag always enabled), supporting properties like `\\p{L}`, `\\p{Script=Han}`, and astral characters. Searches are unanchored unless you add `^` and `$`. Optional `flags` supports `i`, `m`, and `s`. Rejects subjects longer than 4,096 code points and patterns with exponential backtracking (at compile time for literals, or at runtime for computed patterns). Use `ascii_match` when you need the bounded ASCII subset.',
    resultOnUndetermined: 'Propagates an undetermined operand unchanged.',
    errors: ['ENGINE_ERROR', 'PATTERN_UNSUPPORTED', 'CONSTANT_COMPARISON'],
    examples: [
      { expr: 'matches("张伟", "^\\\\p{Script=Han}{2,}$")', expected: 'true' },
      { expr: 'matches("مرحبا", "^\\\\p{Script=Arabic}+$")', expected: 'true' },
      { expr: 'matches("José", "^[A-Za-zÀ-ÿ\' -]+$")', expected: 'true' },
      { expr: 'matches("😀", "^\\\\p{Emoji}$")', expected: 'true' },
      { expr: 'matches("ABC", "^abc$", "i")', expected: 'true' },
      { expr: 'matches("abc", "b")', expected: 'true' },
      { expr: 'matches(UNKNOWN, "a")', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'mode',
    signature: 'mode(xs: list<T>) -> T | null; mode(x in xs: expr) -> T | null',
    summary:
      'Returns the most frequent value in a list, breaking ties by picking the smallest value in canonical order. Returns `null` for an empty list. Rejects money lists because mixed currencies have no single canonical order.',
    resultOnUndetermined:
      'Returns `UNKNOWN` when the list or any element is `UNKNOWN`, `DEFERRED` when the list or an element is `DEFERRED` and none is `UNKNOWN`, and never a partial result.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'mode([decimal "1", decimal "2", decimal "2"])', expected: '"2"' },
      { expr: 'mode([decimal "3", decimal "2"])', expected: '"2"' },
      { expr: 'mode([])', expected: 'null' },
      { expr: 'mode(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'concat',
    signature: 'concat(a: string, b: string, ...rest: string) -> string',
    summary:
      'Concatenates between 2 and 32 strings in order (for example, `concat(first, " ", last)`). Use `join` to combine a dynamic list of strings.',
    resultOnUndetermined:
      'Propagates an undetermined operand unchanged, with `UNKNOWN` taking precedence over `DEFERRED`.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'concat("a", "b")', expected: '"ab"' },
      { expr: 'concat("a", " ", "b")', expected: '"a b"' },
      { expr: 'concat("a", "-", "b", "-", "c")', expected: '"a-b-c"' },
      { expr: 'concat(UNKNOWN, "b")', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'year',
    signature: 'year(d: date) -> integer',
    summary:
      'Returns the civil year (`1` to `9999`) of a date. Call `civil_date` first when extracting the year from an `instant`.',
    resultOnUndetermined:
      'Returns `UNKNOWN` for an undetermined or empty operand; unlike most operators, a `DEFERRED` date does not propagate.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'year(date "2026-01-31")', expected: '2026' },
      { expr: 'year(date "1999-12-31")', expected: '1999' },
      { expr: 'year(UNKNOWN)', expected: 'UNKNOWN' },
      { expr: 'year(DEFERRED)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'month',
    signature: 'month(d: date) -> integer',
    summary:
      'Returns the month number of a civil date (`1` for January through `12` for December).',
    resultOnUndetermined:
      'Returns `UNKNOWN` for an undetermined or empty operand; unlike most operators, a `DEFERRED` date does not propagate.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'month(date "2026-01-31")', expected: '1' },
      { expr: 'month(date "2026-12-01")', expected: '12' },
      { expr: 'month(UNKNOWN)', expected: 'UNKNOWN' },
      { expr: 'month(DEFERRED)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'day',
    signature: 'day(d: date) -> integer',
    summary: 'Returns the day of the month (`1` to `31`) of a civil date.',
    resultOnUndetermined:
      'Returns `UNKNOWN` for an undetermined or empty operand; unlike most operators, a `DEFERRED` date does not propagate.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'day(date "2026-01-31")', expected: '31' },
      { expr: 'day(date "2024-02-29")', expected: '29' },
      { expr: 'day(UNKNOWN)', expected: 'UNKNOWN' },
      { expr: 'day(DEFERRED)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'weekday',
    signature: 'weekday(d: date) -> integer',
    summary:
      'Returns the ISO 8601 day of the week for a civil date (`1` for Monday through `7` for Sunday). Locale-independent, so `weekday(d) >= 6` matches weekends on every platform.',
    resultOnUndetermined:
      'Returns `UNKNOWN` for an undetermined or empty operand; unlike most operators, a `DEFERRED` date does not propagate.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'weekday(date "2026-01-01")', expected: '4' },
      { expr: 'weekday(date "2026-01-04")', expected: '7' },
      { expr: 'weekday(UNKNOWN)', expected: 'UNKNOWN' },
      { expr: 'weekday(DEFERRED)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'parse_date',
    signature: 'parse_date(s: string) -> date | null',
    summary:
      'Parses a `YYYY-MM-DD` string into a civil date, returning `null` for invalid formats or impossible calendar dates such as `"2026-02-30"`.',
    resultOnUndetermined:
      'Propagates an undetermined operand unchanged; returns `null` for an empty value.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'parse_date("2026-01-31")', expected: '"2026-01-31"' },
      { expr: 'parse_date("2026-02-30")', expected: 'null' },
      { expr: 'parse_date(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'parse_instant',
    signature: 'parse_instant(s: string) -> instant | null',
    summary:
      'Parses a UTC timestamp in `YYYY-MM-DDTHH:mm:ss.sssZ` format into an instant, returning `null` for invalid formats or impossible dates and times.',
    resultOnUndetermined:
      'Propagates an undetermined operand unchanged; returns `null` for an empty value.',
    errors: ['ENGINE_ERROR'],
    examples: [
      {
        expr: 'parse_instant("2026-01-31T00:00:00.000Z")',
        expected: '"2026-01-31T00:00:00.000Z"',
      },
      { expr: 'parse_instant("2026-02-30T00:00:00.000Z")', expected: 'null' },
      { expr: 'parse_instant(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'sort',
    signature: 'sort(xs: list<T>) -> list<T>',
    summary:
      'Returns a stably sorted copy of `xs` in canonical ascending order (numeric for numbers, code-point order for strings, chronological for dates and instants).',
    resultOnUndetermined:
      'Returns `UNKNOWN` when the list or any element is `UNKNOWN`, `DEFERRED` when the list or an element is `DEFERRED` and none is `UNKNOWN`, and never a partial result.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'sort([decimal "10", decimal "9"])', expected: '["9", "10"]' },
      { expr: 'sort(["b", "a", "c"])', expected: '["a", "b", "c"]' },
      { expr: 'sort([3, 1, 2])', expected: '[1, 2, 3]' },
      { expr: 'sort(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'slice',
    signature: 'slice(xs: list<T>, start: integer, count: integer) -> list<T>',
    summary:
      'Returns up to `count` elements from `xs` starting at index `start`. Out-of-bounds indices clamp to the list length. Negative `start` or `count` raises `ENGINE_ERROR`.',
    resultOnUndetermined:
      'Propagates an undetermined list, element, start, or count with `UNKNOWN` beating `DEFERRED`, and never returns a partial result. A null list, start, or count lifts to `UNKNOWN`.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'slice([1, 2, 3, 4], 1, 2)', expected: '[2, 3]' },
      { expr: 'slice([1, 2, 3], 5, 2)', expected: '[]' },
      { expr: 'slice(UNKNOWN, 0, 1)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'distinct',
    signature: 'distinct(xs: list<T>) -> list<T>',
    summary:
      'Returns a copy of a primitive list keeping only the first occurrence of each distinct value in input order. Uses Expr v1 value equality (`decimal "1"` and `1` are equal; strings and numbers are distinct).',
    resultOnUndetermined:
      'Returns `UNKNOWN` when the list or any element is `UNKNOWN`, `DEFERRED` when the list or an element is `DEFERRED` and none is `UNKNOWN`, and never a partial result.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'distinct([decimal "1", 1, decimal "2"])', expected: '["1", "2"]' },
      { expr: 'distinct(["a", "b", "a"])', expected: '["a", "b"]' },
      { expr: 'distinct(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'reverse',
    signature: 'reverse(xs: list<T>) -> list<T>',
    summary:
      'Returns a new list with the elements of `xs` in reverse order without mutating the input.',
    resultOnUndetermined:
      'Returns `UNKNOWN` when the list or any element is `UNKNOWN`, `DEFERRED` when the list or an element is `DEFERRED` and none is `UNKNOWN`, and never a partial result.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'reverse([1, 2, 3])', expected: '[3, 2, 1]' },
      { expr: 'reverse(["a"])', expected: '["a"]' },
      { expr: 'reverse(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
];

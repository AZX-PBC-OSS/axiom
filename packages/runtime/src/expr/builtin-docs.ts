/**
 * The documentation registry for the built-ins the runtime implements. Evaluation lives in
 * `builtins.ts`; this module holds only the reference data the generated pages render, so
 * a change to a signature, a summary or an example does not touch the evaluator.
 *
 * The normative clauses each built-in implements and each example demonstrates are not
 * here: they are attribution data in `spec/corpus/expr/clause-attribution.json`, joined to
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
 * One documented example of a built-in: an expression and its exact expected result. The
 * normative clauses it demonstrates live with the rest of the attribution data under
 * `spec/corpus/expr/`, joined to this record by built-in name and expression source.
 */
export interface BuiltinExample {
  readonly expr: string;
  readonly expected: string;
}

/**
 * The documentation record for one built-in. The generated reference pages are built
 * from this record, so a signature, a behaviour note and the examples cannot drift from
 * the implementation that ships beside them.
 */
export interface BuiltinDoc {
  readonly name: ImplementedOperator;
  readonly signature: string;
  readonly summary: string;
  /** Other source spellings that lower to this call, as the author writes them. */
  readonly spellings?: readonly string[];
  readonly resultOnUndetermined: string;
  /** The problem codes a call can raise. */
  readonly errors: readonly DiagnosticCode[];
  readonly examples: readonly BuiltinExample[];
}

/**
 * The documented built-ins the generated reference pages render. The entries are keyed by
 * `ImplementedOperator`, and the package test compares the documented set with
 * `IMPLEMENTED_OPERATORS`, so an operator the evaluator answers cannot ship without a
 * reference page.
 *
 * Every entry declares a signature, a doc line, the diagnostic it can raise and at least
 * two examples, one of which exercises an undetermined input. The clauses each entry
 * implements and each example demonstrates are attribution data in
 * `spec/corpus/expr/clause-attribution.json`.
 */
export const WALKING_SKELETON_BUILTINS: readonly BuiltinDoc[] = [
  {
    name: 'between',
    signature: 'between(x: T, low: T, high: T) -> boolean',
    summary:
      'Inclusive range test: `low <= x <= high`. It is the same ordering `<` accepts, written once so the operand is not repeated and an off-by-one is not hidden in it.',
    resultOnUndetermined: 'An undecided operand makes the range undecided, never false.',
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
      'Every rule a declared layout step places passes, folded as a gate would fold them. The step id is a literal; a step the artifact does not declare is an engine error naming it.',
    resultOnUndetermined: 'A step with an undecided rule answers `UNKNOWN`.',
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
      'No `block`-severity rule a declared layout step places blocks. An undecided rule makes it false, because nothing was decided.',
    resultOnUndetermined:
      'Returns `false` when any placed `block`-severity rule is `UNKNOWN`, `DEFERRED`, or blocking `FAIL`; an undetermined `stepId` propagates its sentinel.',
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
      'Every `required` rule a declared layout step places is satisfied: a fired requirement whose member holds a value. A gate can ask this once for a whole step.',
    resultOnUndetermined: 'A step with an undecided requirement answers `UNKNOWN`.',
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
      'Sums a list exactly. An empty list of numbers is the decimal `"0"`; an empty list of money, quantities or durations names no currency or unit to total, so it is `UNKNOWN`. A missing list or a missing element is `UNKNOWN`, never a partial sum.',
    resultOnUndetermined:
      'A missing list or any missing element returns `UNKNOWN`, never a partial sum.',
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
      'The minor-unit amount of a money value, as an exact decimal. A money value an expression computed has no member access, so this is the spelling of `m.minor` for anything but a path; `money_currency` and `money_scale` read the other two members.',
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
      'The only conversion from a decimal back to money. The rounding mode is required, so no default rounds an amount quietly.',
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
    summary: 'The three-letter currency code of a money value.',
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
      'The fraction-digit scale of a money value, which two money values must share to be added.',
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
    summary: 'Shifts a civil date by whole days, correctly across month and leap-year boundaries.',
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
      'Shifts a civil date by whole months, clamping to the last day of the target month so 2026-01-31 plus one month is 2026-02-28.',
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
      'Shifts a UTC instant or wall-clock time by whole minutes, exactly. A `time` wraps within the 24-hour day; an `instant` continues across day boundaries, and a result past the four-digit year range is an engine error, the same ceiling the date shifts enforce.',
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
    summary: 'The signed whole number of days from the first date to the second.',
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
      'The signed whole number of months from the first date to the second, truncated toward zero.',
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
      'Strips leading and trailing ASCII whitespace in one linear scan; every other code point is data, so the result never depends on a Unicode table.',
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
      'Answers whether text is an ASCII email address of at most 254 characters, with a dot-atom local part and a dotted domain of at least two labels.',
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
      'Answers whether text is a strict E.164 number: a leading `+`, then 1 to 15 ASCII digits with a non-zero first digit and no other character.',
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
      'Answers whether text is an ASCII `http://` or `https://` URL of at most 2048 characters whose authority is a host name with an optional port.',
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
      'Answers whether its operand has no content: true for a genuinely absent path, an explicit `null`, empty text `""` and an empty list `[]`; false for `0`, `false` and every other value that is there. A zero and a false are values an author recorded, so `empty` does not erase them. `empty` and `len(x) == 0` agree on text and lists, while `present` answers the different question of whether a value exists. A path answers absence from presence metadata, which is the only place absence is observable; content is read from the value the path holds.',
    resultOnUndetermined:
      'A path this device cannot read is not confirmed empty: an unreadable or undetermined path returns `UNKNOWN` and a redacted one returns `DEFERRED`. A value operand propagates its sentinel unchanged.',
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
      'Widens an integer or decimal operand to an exact decimal, so a count takes part in decimal arithmetic without a coercion.',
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
      'Renders a scalar as its canonical text. Money is its amount at its declared scale with no currency symbol or grouping — read `money_currency` when the text needs the code — and a record or a list is refused.',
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
      'The canonical integer a text spells, or `null` when it spells none. Leading zeros, `+`, `-0`, a fraction, surrounding space and an unsafe value are all misses, never errors.',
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
      'The canonical decimal a text spells, or `null` when it spells none. A non-canonical spelling such as `1.50`, an exponent and a value beyond the numeric budget are misses, never errors.',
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
    summary: 'The number of Unicode code points in a string, or of elements in a list.',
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
    summary: 'Maps ASCII A-Z to a-z and leaves every other code point unchanged.',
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
    summary: 'Maps ASCII a-z to A-Z and leaves every other code point unchanged.',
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
    summary: 'A literal, case-sensitive test for a prefix; the prefix is never a pattern.',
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
    summary: 'A literal, case-sensitive test for a suffix; the suffix is never a pattern.',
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
    summary: 'A literal, case-sensitive substring test over text.',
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
      'Matches an anchored regular expression over the bounded ASCII subset; unsupported syntax is refused.',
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
    summary: "Rounds to `places` fraction digits, nearest with ties away from zero: Excel's ROUND.",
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
    summary: "Rounds away from zero at `places` fraction digits: Excel's ROUNDUP.",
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
    summary: "Rounds toward zero at `places` fraction digits: Excel's ROUNDDOWN.",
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
      "Rounds to the nearest even last digit at `places` fraction digits: banker's rounding.",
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
      'Raises a number to a numeric power. A non-negative integer exponent is exact — an integer base stays an integer and a decimal base stays exact decimal text; a negative or fractional exponent returns canonical decimal text rounded to 34 significant digits, half-even. Infix `**` and `^` restrict exponents to non-negative integers.',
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
      'The signed whole number of minutes from the first instant, wall-clock time, or duration to the second.',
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
      'The whole number of minutes a duration names, converting minutes, hours and seconds explicitly. A conversion that would lose a part is an error rather than a truncation, because v1 performs no implicit unit conversion.',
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
      'The whole number of seconds a duration names, converting minutes, hours and seconds explicitly. A conversion that would lose a part is an error rather than a truncation, because v1 performs no implicit unit conversion.',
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
      'The magnitude of a number, unchanged in domain: an integer stays an integer, a decimal stays exact text, and money keeps the currency and scale it was written with. Negation is a sign flip, so no digit is rounded.',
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
      'The least integer not below the decimal: toward positive infinity, so a negative fraction rounds toward zero. A result outside the canonical integer range is refused.',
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
      'The greatest integer not above the decimal: toward negative infinity, so a negative fraction rounds away from zero. A result outside the canonical integer range is refused.',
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
      'The exact mean of a numeric list, as canonical decimal text. A mean with no finite decimal spelling is `UNKNOWN` rather than rounded; write `round(sum(xs) / len(xs), places)` when a stated precision is what you want. An empty list is `UNKNOWN`, and money is refused because a currency amount divided by a count need not land on a minor unit.',
    resultOnUndetermined:
      'A missing list or any missing element returns `UNKNOWN`, never a partial mean.',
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
      'The middle value of the canonical decimal order, or the exact midpoint of the two middle values for an even count. Ordering never passes through a binary float, and halving always terminates, so the answer is always exact. An empty list is `UNKNOWN`.',
    resultOnUndetermined:
      'A missing list or any missing element returns `UNKNOWN`, never the middle of the values it could read.',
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
    summary:
      'The first element of a list, or `null` for an empty list — the empty value `$prev` states at a boundary, not `UNKNOWN`. The operand must be a list of primitives, because `T | null` is a value of one domain.',
    resultOnUndetermined:
      'A missing list, or a first element that cannot be read, is undetermined.',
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
    summary:
      'The last element of a list, or `null` for an empty list. The operand must be a list of primitives, for the same reason `first` states.',
    resultOnUndetermined: 'A missing list, or a last element that cannot be read, is undetermined.',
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
      'Replaces every non-overlapping occurrence of the literal text `find`, left to right. The needle is never a pattern. An empty needle is refused: its only reading would insert the replacement at every character boundary.',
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
      'Splits text at every literal occurrence of `separator`, left to right. An empty separator is refused, and an empty subject is one empty segment rather than no segments.',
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
      'Concatenates a list of text with `separator` between entries. An empty list is the empty string, so a separator is never emitted on its own.',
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
      'The `length` code points from `start`, clamped to the text: a start at or past the end is the empty string, and a window that runs past the end stops there. A negative start or length is refused.',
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
      'The code-point index of the first literal occurrence of `find`, or `-1` when the text does not contain it. An empty `find` answers `0`, the position it starts at everywhere.',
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
      'Shifts a civil date by whole years, clamping 29 February to 28 February in a target year that is not a leap year.',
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
      'The instant at 00:00:00.000Z of the UTC date the operand falls on. An instant carries no zone, and a civil day begins at different instants in different zones, so UTC midnight is the only boundary the language can state without reading a locale database. `start_of_day(d: date)` would be the identity and is deliberately not a built-in.',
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
      "The UTC civil date the instant falls on: the date part of its canonical spelling. An instant carries no zone, so UTC is the only calendar the language can read without a locale database. This is the explicit conversion a date window needs; `start_of_day` keeps the instant at that day's midnight.",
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
      'Searches text with an ECMAScript regular expression and the `u` flag always on, so `\\p{L}`, `\\p{Script=Han}`, `\\p{Script=Arabic}` and astral characters are one expression each. The search is unanchored, like `RegExp.prototype.test`: anchor with `^` and `$` when the whole text must match. `flags` is an optional literal drawn from `i`, `m` and `s`; `g`, `y` and `d` are not available. A subject longer than 4,096 code points is refused, and a repeated group that backtracks exponentially is refused — a literal pattern at compile time, a computed one at evaluation. `ascii_match` remains the bounded ASCII subset; `matches` is the Unicode operator.',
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
      'The most frequent value, with ties broken by the smallest value under the canonical order, so the answer is deterministic. An empty list is `null`. Money is refused because a currency amount has no single canonical order for the tie-break.',
    resultOnUndetermined:
      'A missing list or any missing element returns `UNKNOWN`, never the mode of what could be read.',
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
      'Joins two to 32 text operands in order. It is the direct spelling of adjacent text — `concat(first, " ", last)` — where `join` is the list form. Variadic is a property of this operator\'s signature, not a general escape hatch: every other built-in keeps its fixed arity, and the upper bound keeps one call from becoming a document of unbounded width.',
    resultOnUndetermined:
      'Propagates an undetermined operand unchanged, with `UNKNOWN` winning over `DEFERRED`.',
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
      "The civil year of a date, `1` to `9999`, read from the date the value names rather than from the device clock. A `date` is a civil day with no zone, so the year is a fact about the value; an instant's civil date is read with `civil_date` first.",
    resultOnUndetermined: 'An undetermined or empty operand answers `UNKNOWN`, never year zero.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'year(date "2026-01-31")', expected: '2026' },
      { expr: 'year(date "1999-12-31")', expected: '1999' },
      { expr: 'year(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'month',
    signature: 'month(d: date) -> integer',
    summary:
      'The month of a civil date, `1` for January through `12` for December. It is total on a valid date: every date names one month, so a month bucket needs no host calendar.',
    resultOnUndetermined: 'An undetermined or empty operand answers `UNKNOWN`.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'month(date "2026-01-31")', expected: '1' },
      { expr: 'month(date "2026-12-01")', expected: '12' },
      { expr: 'month(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'day',
    signature: 'day(d: date) -> integer',
    summary:
      'The day of the month of a civil date, `1` to `31`, checked against the month and the leap year when the date was read. It is the day number, not a day of the week.',
    resultOnUndetermined: 'An undetermined or empty operand answers `UNKNOWN`.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'day(date "2026-01-31")', expected: '31' },
      { expr: 'day(date "2024-02-29")', expected: '29' },
      { expr: 'day(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'weekday',
    signature: 'weekday(d: date) -> integer',
    summary:
      'The ISO 8601 weekday of a civil date: Monday is `1` and Sunday is `7`. The numbering is fixed by the language, not by a locale, so `weekday(d) >= 6` is the weekend rule on every device.',
    resultOnUndetermined: 'An undetermined or empty operand answers `UNKNOWN`.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'weekday(date "2026-01-01")', expected: '4' },
      { expr: 'weekday(date "2026-01-04")', expected: '7' },
      { expr: 'weekday(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
  {
    name: 'parse_date',
    signature: 'parse_date(s: string) -> date | null',
    summary:
      'Reads text as a civil date, or answers `null` when the text is not one. A day that does not exist, such as `2026-02-30`, is a miss rather than a normalised neighbour, so a submitted date can be validated without echoing it back. It is the date analogue of `parse_integer`.',
    resultOnUndetermined:
      'An undetermined operand propagates; the empty value stays the empty value.',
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
      'Reads text as an instant — `YYYY-MM-DDTHH:mm:ss.sssZ`, one spelling and no zone — or answers `null` when the text is not one. The calendar and the clock are checked, so an impossible date part is a miss rather than a normalised instant.',
    resultOnUndetermined: 'An undetermined operand propagates; the empty value stays empty.',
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
      "A copy of the list in the canonical order of its element domain: decimals numerically, text by code point, dates and instants by canonical text. The sort is stable, so elements the order calls equal keep their input order, and the result states the operand's own element type.",
    resultOnUndetermined:
      'A missing list, or any element the device cannot read, answers `UNKNOWN` rather than a list with a hole.',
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
      'The `count` elements from `start`, clamped to the list: a start at or past the end is `[]`, and a window that runs past the end stops there. A negative start or count is refused, exactly as `substring` refuses one.',
    resultOnUndetermined: 'A missing list answers `UNKNOWN`; the window is never guessed.',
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
      'A copy with the first occurrence of each value kept, in input order, comparing under the equality rule: `[decimal "1", 1]` is one value, and text is never coerced to a number. The element type must be primitive.',
    resultOnUndetermined:
      'A missing list, or any element the device cannot read, answers `UNKNOWN` rather than a shorter list.',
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
      'A copy of the list in reverse order. It copies rather than edits, because an expression has no identity and a list a path read must not change under a later rule.',
    resultOnUndetermined: 'A missing list answers `UNKNOWN`.',
    errors: ['ENGINE_ERROR'],
    examples: [
      { expr: 'reverse([1, 2, 3])', expected: '[3, 2, 1]' },
      { expr: 'reverse(["a"])', expected: '["a"]' },
      { expr: 'reverse(UNKNOWN)', expected: 'UNKNOWN' },
    ],
  },
];

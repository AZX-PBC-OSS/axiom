# The expression language, on one page

An Axiom rule expression is a pure function of a form's values and declared host context. It
computes a single result (`true`, `false`, a typed value, `UNKNOWN`, or `DEFERRED`) with no clock,
network access, randomness, or side effects. Given the same record and environment, it produces the
exact same result in every browser, mobile app, and server.

This page summarises the mental model: value types, missing-value handling, operators, syntax
shortcuts, and everyday functions. For complete signatures and examples of every built-in, see the
[built-in reference](./reference/README.md).

## What a value is

Every field declares a primitive type, and that type determines which operations are valid.

| Type                         | Holds                                         | Example                                 |
| ---------------------------- | --------------------------------------------- | --------------------------------------- |
| `string`                     | Text                                          | `"alpha"`                               |
| `boolean`                    | `true` or `false`                             | `true`                                  |
| `integer`                    | Whole number within the safe integer range    | `42`                                    |
| `decimal`                    | Exact decimal up to 34 significant digits     | `decimal "1.05"`                        |
| `money`                      | Amount in one currency at a declared scale    | `money "35.00" "AUD"`                   |
| `date`                       | Civil calendar date with no time zone         | `date "2026-01-31"`                     |
| `instant`                    | UTC timestamp with 3 fractional digits        | `instant "2026-01-31T09:00:00.000Z"`    |
| `time`                       | Wall-clock time of day (no typed literal)     | A `time` field holding `"09:30"`        |
| `duration`                   | Amount with a time unit, such as minutes      | A `duration` field (`{ amount, unit }`) |
| `quantity`                   | Measured value with a unit and scale          | A `quantity` field (`{ value, unit }`)  |
| `media_ref`, `signature_ref` | Reference to a stored media or signature file | A media or signature field              |
| `timeslot`                   | Single booking slot from a schedule           | A `timeslot` field                      |
| `address`, `coordinate`      | Structured location data                      | An `address` or `coordinate` field      |
| `record`, `array`            | Nested objects and row lists                  | A line-item array                       |

## Nothing is missing, everything is stated

Expr has no `undefined`. A missing field is **absent**, and operating on it evaluates to `UNKNOWN`.
A field withheld by access control evaluates to `DEFERRED`. Explicit empty values are `null`, and
blank text `""` is a regular present string value.

| Question                   | Expression                                          |
| -------------------------- | --------------------------------------------------- |
| Does the field exist?      | `present(f)` or `absent(f)`                         |
| Is there no content?       | `empty(f)` (true for absent, `null`, `""`, or `[]`) |
| Is it explicitly null?     | `f == null`                                         |
| Is the text or list empty? | `len(f) == 0`                                       |

For the full truth table including withheld and redacted fields, see
[Absence](../authoring/absence.md).

## Operators

Listed from highest precedence (tightest) to lowest (loosest). The compiler stores the canonical
operator form; accepted shorthand aliases appear in the next section.

| Precedence | Operators                              | Notes                                                               |
| ---------- | -------------------------------------- | ------------------------------------------------------------------- |
| Tightest   | `not`, `!`, unary `-`                  | `-2 ** 2` is `4`, as in spreadsheets; write `-(2 ** 2)` for `-4`    |
|            | `**`, `^`                              | Right-associative: `2 ** 3 ** 2` is `2 ** 9`; prints as `pow(a, b)` |
|            | `*`, `/`, `%`, `//`                    | Left-associative; `%` is remainder, `//` is floor division          |
|            | `+`, `-`                               | Left-associative                                                    |
|            | `==`, `!=`, `<`, `<=`, `>`, `>=`, `in` | Chained comparisons expand with `and`; `in` does not chain          |
|            | `and`                                  | Left-associative                                                    |
|            | `or`                                   | Left-associative                                                    |
|            | `??`                                   | Left-associative; `f_a ?? 0 + 1` parses as `f_a ?? (0 + 1)`         |
| Loosest    | `c ? a : b`                            | Conditional expression; prints as `if(c, a, b)`                     |

`not` binds tighter than comparisons, so `not f_ok == 3` parses as `(not f_ok) == 3`. Add
parentheses (`not (f_ok == 3)`) when negating a comparison.

Parentheses group any subexpression. Chained comparisons such as `1 < f_x < 5` expand to
`1 < f_x and f_x < 5`. Because expressions are pure, evaluating `f_x` twice produces the exact same
result.

## Arithmetic is decided by the type

Operators preserve operand types and apply the type's built-in rounding rules. Operators never take
extra scale or rounding arguments.

| Expression                          | Result                                                                  |
| ----------------------------------- | ----------------------------------------------------------------------- |
| `7 / 2`                             | `3.5` (`decimal`)                                                       |
| `7 // 2`                            | `3` (floor division)                                                    |
| `-7 // 2`                           | `-4`                                                                    |
| `-7 % 2`                            | `1` (remainder takes the divisor's sign)                                |
| `2 ** 10`                           | `1024` (exact)                                                          |
| `f_price * to_decimal(f_qty.value)` | `money`, scaled by a unitless number                                    |
| `f_price * f_qty`                   | Compile error: multiplying two measured values produces a compound unit |
| `f_total / f_count`                 | `money`, divided by a unitless number at the declared scale             |
| `f_spent / f_budget`                | `decimal` ratio (requires matching currency and scale)                  |
| `f_price * f_price`                 | Compile error: squared currency has no valid unit                       |
| `f_length * f_width`                | Compile error: squared quantity units are unsupported in v1             |

For every integer pair (including negatives), `a == (a // b) * b + a % b` holds because `//` rounds
toward negative infinity and `%` takes the sign of the divisor.

Measured types (`money`, `quantity`, `duration`) **cannot** be compared directly to bare numbers.
Expressions like `f_amount > 0` or `f_wait > 30` fail compilation with `TYPE_MISMATCH`. Compare
matching domains explicitly:

- **Money:** `f_amount > money "0.00" "AUD"` or `money_minor(f_amount) > 0`.
- **Duration:** Compare two durations of the same unit, or convert explicitly with
  `duration_minutes(f_wait) > 30` or `duration_seconds(f_wait) > 30`.
- **Quantity:** Compare two quantities of the same unit, or extract the numeric value with
  `to_decimal(f_qty.value) > 0`.

To apply a specific rounding mode, call the corresponding function directly: `round`, `round_up`,
`round_down`, `round_even`, `floor`, or `ceil`.

## Accepted shorthand syntax

The parser accepts several familiar shorthands from Excel, Python, and JavaScript and normalises
them to canonical Expr syntax when compiling:

| Shorthand input                                   | Stored canonical form                            |
| ------------------------------------------------- | ------------------------------------------------ |
| `f_a = 2`, `f_a === 2`                            | `f_a == 2`                                       |
| `f_a <> 2`, `f_a !== 2`                           | `f_a != 2`                                       |
| `f_a && f_b`                                      | `f_a and f_b`                                    |
| `f_a \|\| f_b`                                    | `f_a or f_b`                                     |
| `!f_ok`                                           | `not f_ok`                                       |
| `AND(f_a, f_b)`, `OR(...)`, `NOT(...)`            | `and`, `or`, `not`                               |
| `1 < f_x < 5`                                     | `1 < f_x and f_x < 5`                            |
| `f_s.trim()`, `f_s.startsWith("a")`, `f_s.length` | `trim(f_s)`, `starts_with(f_s, "a")`, `len(f_s)` |
| `None`, `nil`                                     | `null`                                           |
| `c ? a : b`                                       | `if(c, a, b)`                                    |

Unsupported constructs fail compilation with a hint pointing to the right Expr form: `undefined`
(missing fields produce `UNKNOWN`), `is null` (use `present`/`absent` or `== null`), `xor`, `**`
with a fractional exponent (use `pow`), unsupported method calls, and percentage suffixes like
`10%` (`%` is remainder).

## The functions you will reach for first

See the [built-in reference](./reference/README.md) for full signatures and examples. Here are the
most commonly used built-ins grouped by task:

| Category        | Functions                                                                                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text            | `len`, `trim`, `lower`, `upper`, `concat`, `contains`, `starts_with`, `ends_with`, `matches`, `replace`, `split`, `join`, `substring`, `index_of`                                                                                                 |
| Formats         | `is_email`, `is_phone`, `is_url`                                                                                                                                                                                                                  |
| Numbers         | `abs`, `between`, `round`, `round_up`, `round_down`, `round_even`, `floor`, `ceil`, `pow`, `parse_integer`, `parse_decimal`, `to_decimal`, `to_string`                                                                                            |
| Money           | `money_minor`, `money_from_minor`, `money_currency`, `money_scale`                                                                                                                                                                                |
| Dates and times | `add_days`, `add_months`, `add_years`, `add_minutes`, `days_between`, `months_between`, `minutes_between`, `duration_minutes`, `duration_seconds`, `year`, `month`, `day`, `weekday`, `start_of_day`, `civil_date`, `parse_date`, `parse_instant` |
| Lists           | `len`, `sum`, `avg`, `min`, `max`, `median`, `sort`, `distinct`, `first`, `last`, `slice`, `reverse`, `filter`, `map`, `all`, `any`, `count_where`, `count_distinct`, `is_unique`                                                                 |
| Tables          | `in_set`, `lookup` (with column access like `lookup(...).c_rate`), `decide_keys`                                                                                                                                                                  |
| Presence        | `present`, `absent`, `empty`                                                                                                                                                                                                                      |

## Where to go next

- [Author guide](./guide.md): step-by-step introduction with worked examples.
- [Built-in reference](./reference/README.md): every built-in function, signature, and example.
- [Rules and validation](../authoring/rules-and-validation.md): rule kinds, scopes, and notes.
- [Expr v1 specification](../../spec/semantics/expr-v1.md): normative specification for
  implementers.

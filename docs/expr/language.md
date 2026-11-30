# The expression language, on one page

A rule expression is a pure function of a form's values. It reads fields and the host's context,
computes one value, and answers `true`, `false`, `UNKNOWN` or `DEFERRED`. It has no clock, no
network, no randomness and no side effects, so the same record and environment always produce the
same answer, in any process, on any device.

This page is the mental model: what a value is, what the operators do, and how the pieces compose.
For the complete list of built-in functions with signatures and examples, see the
[built-in reference](./reference/README.md).

## What a value is

A field declares its type, and the type decides what an operation means.

| type                         | holds                                          | example                                 |
| ---------------------------- | ---------------------------------------------- | --------------------------------------- |
| `string`                     | text                                           | `"alpha"`                               |
| `boolean`                    | `true` or `false`                              | `true`                                  |
| `integer`                    | a whole number within the safe range           | `42`                                    |
| `decimal`                    | up to 34 significant digits, exactly           | `decimal "1.05"`                        |
| `money`                      | an amount of one currency, at a declared scale | `money "35.00" "AUD"`                   |
| `date`                       | a civil date, no zone                          | `date "2026-01-31"`                     |
| `instant`                    | a UTC point in time (3 fractional digits)      | `instant "2026-01-31T09:00:00.000Z"`    |
| `time`                       | a wall-clock time of day (no typed literal)    | a `time` field holding `"09:30"`        |
| `duration`                   | an amount of a unit, such as minutes           | a `duration` field (`{ amount, unit }`) |
| `quantity`                   | a measured amount with a unit and scale        | a `quantity` field (`{ value, unit }`)  |
| `media_ref`, `signature_ref` | a reference to a stored capture                | a media or signature field              |
| `timeslot`                   | one option of a schedule                       | a `timeslot` field                      |
| `address`, `coordinate`      | a structured location                          | an `address` or `coordinate` field      |
| `record`, `array`            | nested structure                               | a line-item list                        |

## Nothing is missing, everything is stated

There is no `undefined`. A reading the record never captured is **absent**, and an operation on it
answers `UNKNOWN`. A reading the host withheld answers `DEFERRED`. An explicit empty value is
`null`, and blank text is `""`, which is a value.

| question                   | ask                                                            |
| -------------------------- | -------------------------------------------------------------- |
| is there a value at all?   | `present(f)` or `absent(f)`                                    |
| is there no content?       | `empty(f)` (a null, `""`, an empty list, or an absent reading) |
| is it explicitly null?     | `f == null`                                                    |
| is the text or list empty? | `len(f) == 0`                                                  |

The full table, including what a withheld value answers, is in [Absence](../authoring/absence.md).

## Operators

Tightest first. Each row is the spelling the compiler stores, except where the last column says
otherwise; a familiar alternative in the table further down is accepted and printed canonically.

| precedence | operators                              | notes                                                               |
| ---------- | -------------------------------------- | ------------------------------------------------------------------- |
| tightest   | `not`, `!`, unary `-`                  | `-2 ** 2` is `4`, as in a spreadsheet; write `-(2 ** 2)` for `-4`   |
|            | `**`, `^`                              | right to left: `2 ** 3 ** 2` is `2 ** 9`; both print as `pow(a, b)` |
|            | `*`, `/`, `%`, `//`                    | left to right; `%` is the remainder, `//` is floor division         |
|            | `+`, `-`                               | left to right                                                       |
|            | `==`, `!=`, `<`, `<=`, `>`, `>=`, `in` | a chain is a conjunction of adjacent pairs; `in` does not chain     |
|            | `and`                                  | left to right                                                       |
|            | `or`                                   | left to right                                                       |
|            | `??`                                   | left to right; `f_a ?? 0 + 1` is `f_a ?? (0 + 1)`                   |
| loosest    | `c ? a : b`                            | a conditional, printed as `if(c, a, b)`                             |

`not` binds tighter than a comparison, so `not f_ok == 3` is `(not f_ok) == 3` and not
`not (f_ok == 3)`; parenthesise the comparison when that is what you mean.

Parentheses group any expression. `1 < f_x < 5` is shorthand for `1 < f_x and f_x < 5`; because
expressions are pure, repeating `f_x` across both comparisons produces the exact same result.

## Arithmetic is decided by the type

An operator preserves the type of its operands, and the type carries its own rounding. No operator
takes a scale or a rounding mode.

| expression                          | result                                                                      |
| ----------------------------------- | --------------------------------------------------------------------------- |
| `7 / 2`                             | `3.5`, a decimal                                                            |
| `7 // 2`                            | `3`, floored                                                                |
| `-7 // 2`                           | `-4`                                                                        |
| `-7 % 2`                            | `1`, the remainder takes the divisor's sign                                 |
| `2 ** 10`                           | `1024`, exact                                                               |
| `f_price * to_decimal(f_qty.value)` | money; scales by a unitless number                                          |
| `f_price * f_qty`                   | refused: multiplying two measured values names an unsupported compound unit |
| `f_total / f_count`                 | money; divides by a unitless number at the declared scale                   |
| `f_spent / f_budget`                | a decimal ratio (same currency and scale)                                   |
| `f_price * f_price`                 | refused: a squared currency names no unit                                   |
| `f_length * f_width`                | refused: multiplying two quantities names a squared unit, unsupported in v1 |

`a == (a // b) * b + a % b` holds for every integer pair, including negatives. `//` rounds toward
negative infinity and `%` takes the divisor's sign, so the two agree on every pair.

Measured values (`money`, `quantity`, `duration`) do **not** compare against bare numbers —
`f_amount > 0` and `f_wait > 30` are refused with `TYPE_MISMATCH`. Compare like domains explicitly:

- **Money:** `f_amount > money "0.00" "AUD"` or `money_minor(f_amount) > 0`.
- **Duration:** compare two durations of the same unit, or convert explicitly with
  `duration_minutes(f_wait) > 30` or `duration_seconds(f_wait) > 30`.
- **Quantity:** compare two quantities of the same unit, or extract the numeric value with
  `to_decimal(f_qty.value) > 0`.

Choosing a _different_ rounding from the type's own is a function name, never a string argument:
`round`, `round_up`, `round_down`, `round_even`, `floor`, `ceil`.

## Spelling you may type

Each row is parse-time sugar for the canonical form; the document always stores the canonical form.

| you may write                                     | stored as                                        |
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

Refused, each with the spelling to use instead: `undefined` (absence is `UNKNOWN`), `is null`
(that is `present`/`absent`), `xor`, `**` with a fractional exponent (use `pow`), a method outside
the list in the reference, and a percentage suffix such as `10%` (`%` is the remainder operator).

## The functions you will reach for first

The [built-in reference](./reference/README.md) lists every built-in with its signature. These are
the ones most rules use.

| purpose         | functions                                                                                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| text            | `len`, `trim`, `lower`, `upper`, `concat`, `contains`, `starts_with`, `ends_with`, `matches`, `replace`, `split`, `join`, `substring`, `index_of`                                                                                                 |
| formats         | `is_email`, `is_phone`, `is_url`                                                                                                                                                                                                                  |
| numbers         | `abs`, `between`, `round`, `round_up`, `round_down`, `round_even`, `floor`, `ceil`, `pow`, `parse_integer`, `parse_decimal`, `to_decimal`, `to_string`                                                                                            |
| money           | `money_minor`, `money_from_minor`, `money_currency`, `money_scale`                                                                                                                                                                                |
| dates and times | `add_days`, `add_months`, `add_years`, `add_minutes`, `days_between`, `months_between`, `minutes_between`, `duration_minutes`, `duration_seconds`, `year`, `month`, `day`, `weekday`, `start_of_day`, `civil_date`, `parse_date`, `parse_instant` |
| lists           | `len`, `sum`, `avg`, `min`, `max`, `median`, `sort`, `distinct`, `first`, `last`, `slice`, `reverse`, `filter`, `map`, `all`, `any`, `count_where`, `count_distinct`, `is_unique`                                                                 |
| tables          | `in_set`, `lookup` (and column access `lookup(...).c_rate`), `decide_keys`                                                                                                                                                                        |
| presence        | `present`, `absent`, `empty`                                                                                                                                                                                                                      |

## Where to go next

- [Author guide](./guide.md) — teaches the language with worked examples, from the first rule outward.
- [Built-in reference](./reference/README.md) — every built-in function, its signature, and examples.
- [Rules and validation](../authoring/rules-and-validation.md) — rule kinds, scopes, and where notes
  and descriptions belong.
- [Expr v1 specification](../../spec/semantics/expr-v1.md) — normative specification for implementers.

# Axiom Expr v1 — documentation

Axiom Expr is the expression language used by every rule in an Axiom schema: field validation,
visibility, requiredness, enabled state, computed values, close-out gates, and screening. The same
language runs in a browser, on an offline mobile device, and on a server, producing the same answer
on all three.

These pages are for people who write and maintain rules. For the normative language specification
with stable clause identifiers, see the [Expr v1 specification](../../spec/semantics/expr-v1.md).

## Map of these pages

| Page                                                   | Read it when you want to                                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| [Language overview](./language.md)                     | Learn types, operators, precedence, spelling sugar, and common functions on one page             |
| [Author guide](./guide.md)                             | Learn the language from scratch: the four outcomes, scopes, tiers, money, dates, and reports     |
| [Expr for spreadsheet authors](./from-spreadsheets.md) | Translate common spreadsheet formulas into Expr v1 and see how common mistakes fail compilation  |
| [Cookbook](./cookbook.md)                              | Find ready-to-use patterns and avoid common anti-patterns                                        |
| [Built-in reference](./reference/README.md)            | Look up one operator or built-in: signature, result types, missing-value behaviour, and examples |
| [Diagnostics catalogue](./diagnostics.md)              | Understand a compile error or runtime diagnostic code and how to fix it                          |
| [Language changelog](./CHANGELOG.md)                   | Check what changed between language versions and what counts as an additive change               |

For the complete authoring contract on a single page, see the [authoring contract reference](../llms.txt).

## The four outcomes

Every rule produces one of four outcomes, and the distinction between the two undecided outcomes is
central to the language.

| Outcome    | Meaning                                                                                | What an author should assume                              |
| ---------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `PASS`     | The value was checked and is acceptable                                                | The requirement is met                                    |
| `FAIL`     | The value was checked and is not acceptable                                            | The requirement is not met                                |
| `UNKNOWN`  | The check could not run here because a required local reading is missing or unreadable | Nothing is known. A gate blocks with `UNDETERMINED`       |
| `DEFERRED` | The check belongs to the server, or its input was withheld from this device            | Nothing is known yet. A gate does not block on the client |

`UNKNOWN` beats `DEFERRED`: if a computation could be either, it is `UNKNOWN`. A missing local reading
never hides behind a deferred server check.

## Where rules live

| Scope    | The rule is about    | Typical use                            |
| -------- | -------------------- | -------------------------------------- |
| `field`  | one field            | range checks, conditional requiredness |
| `record` | the whole submission | cross-field checks, close-out gates    |
| `item`   | one row of an array  | per-line limits, per-photo evidence    |
| `array`  | the array as a whole | uniqueness, at-least-one-item          |

## Client tier and server tier

A rule declares `evaluateOn: "client"` or `evaluateOn: "server"`. On a device, a server-tier rule is
not evaluated: it reports `DEFERRED` with a `DEFERRED_SERVER_CHECK` diagnostic, so a form can be
completed offline while the server enforces the rule upon submission. A device never silently
enforces a rule it does not hold, and never silently skips one it cannot run.

When compiling an artifact for devices, pass `--target client` (or `compile(source, { target: 'client' })`).
The compiler replaces every `evaluateOn: "server"` rule with a `DEFERRED` stub and strips its
expression, alternatives, and test cases from the client artifact so server-only logic never ships
to untrusted clients. Compile with the default `--target server` for backend enforcement and publish
verification.

## Examples

An empty list is zero. A missing list is not — it never becomes `0`:

```axiom
expr: sum([])
expect: "0"
```

`??` coalesces `null` and absent values only. It never turns a missing reading into a number:

```axiom
expr: UNKNOWN ?? 0
expect: UNKNOWN
```

`if` is lazy, and it propagates an undetermined condition instead of picking a branch:

```axiom
expr: if(UNKNOWN, "yes", "no")
expect: UNKNOWN
```

`and`, `or` and `not` fold outcomes through the lattice: a decided `FAIL` wins `and`, a decided `PASS`
wins `or`, and only a decided outcome flips. A missing reading is never turned into a decision:

```axiom
expr: UNKNOWN and false
expect: false
```

```axiom
expr: DEFERRED or true
expect: true
```

```axiom
expr: not UNKNOWN
expect: UNKNOWN
```

Money is never a JSON number, so the helpers convert explicitly:

```axiom
expr: money_minor(money { "minor": "1050", "currency": "AUD", "scale": 2 })
expect: "1050"
```

## Language version

Compiled artifacts carry `exprVersion: 1`. Within v1 only additive changes are allowed: new built-ins
and new diagnostic codes. Any change that alters an existing result requires a new language version
with a retained v1 evaluator, so pinned cases replay identically for the retention window. See the
[language changelog](./CHANGELOG.md).

## Documentation example notation (for contributors)

The sections below document the fenced example formats extracted and verified across `docs/` by the
repository's documentation test tools.

### Executable examples

Every fenced `axiom` block on these pages states one expression and the exact result it is expected to
produce. Each block contains exactly two directive lines, in this order: `expr: ` followed by a single
expression, then `expect: ` followed by the exact expected result.

Rules for a block:

1. It contains exactly two directive lines, in this order: `expr: ` and `expect: `.
2. `expr` is one expression. No rule scaffolding, no `values:` input block: an example that needs
   input state is written so that its input appears inline as a literal.
3. `expr` may use only the executable-example vocabulary below. A generic rule expression with paths,
   comprehensions, or lookups is shown as a `text` block (illustrative only) or inside an
   `axiom-schema` block.
4. `expect` is a canonical value (`0`, `"1.5"`, a money object, a date or instant string), one of the
   outcome keywords `PASS`, `FAIL`, `UNKNOWN`, `DEFERRED`, or `error(CODE)` for an expected failure.
   A value is written as canonical JSON, never with a domain prefix: `money { ... }` is how an
   _expression_ writes a literal, while `expect` states the value the expression produces.
5. Comparison is canonical-equality, not textual: both sides are canonicalised before comparing, so
   whitespace inside the block never matters. `UNKNOWN` and `DEFERRED` denote the runtime's frozen
   sentinels, not strings.
6. Blank lines inside a block are ignored. Any other line makes the block invalid.

### Executable example vocabulary

An `axiom` example may write only the names in this table — the built-ins supported by the standalone
expression example runner plus the notation forms `if`, `??`, `and`, `or`, and `not`. Aggregates over
records (`sum`, `min`, `max`, `all`, `any`, `count_where`, `count_distinct`, `is_unique`), dataset
lookups (`in_set`, `lookup`, `decide_keys`), and infix comparisons or money arithmetic require
declared field domains and belong in an `axiom-schema` block instead.

See the [built-in reference index](./reference/README.md) for every built-in function in Expr v1.

| Name                                          | Meaning                                                                                        |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `sum(xs)`                                     | Total of a numeric or money list; `sum([])` is `0`, and a missing element is never substituted |
| `money_minor(m)`                              | Minor units of a money value as a decimal                                                      |
| `money_from_minor(x, currency, scale, mode)`  | Convert minor units to money, with an explicit rounding mode                                   |
| `money_currency(m)` / `money_scale(m)`        | The currency code and the scale of a money value                                               |
| `add_days(d, n)` / `add_months(d, n)`         | Civil date arithmetic, month-end clamped                                                       |
| `days_between(a, b)` / `months_between(a, b)` | Signed whole units between two dates                                                           |
| `minutes_between(a, b)`                       | Signed whole minutes between two instants                                                      |
| `len(x)` / `lower(s)` / `upper(s)`            | Code-point length and ASCII-only case mapping                                                  |
| `trim(s)`                                     | Strip leading and trailing ASCII whitespace                                                    |
| `starts_with` / `ends_with` / `contains`      | Literal, case-sensitive substring tests                                                        |
| `ascii_match(s, p)`                           | Anchored match over the bounded ASCII pattern subset                                           |
| `is_email(s)` / `is_phone(s)` / `is_url(s)`   | Bounded email, strict E.164 phone and HTTP(S) URL tests                                        |
| `empty(x)`                                    | Whether a value has no content: absent, `null`, `""` or `[]`; `0` and `false` are values       |
| `to_decimal(x)` / `to_string(x)`              | Explicit casts within the value domains                                                        |
| `parse_integer(s)` / `parse_decimal(s)`       | Parse canonical text, answering `null` when it spells no value                                 |
| `round(x, places)`                            | Round to a stated number of fraction digits, nearest with ties away from zero                  |
| `pow(x, y)`                                   | Power at the language's arithmetic precision                                                   |
| `if(cond, then, else)`                        | Lazy conditional: only the selected branch is evaluated                                        |
| `??`                                          | Coalesce explicit `null` or absent only                                                        |
| `and`, `or`, `not`                            | The four-outcome connectives                                                                   |

Comparison and membership (`==`, `!=`, `<`, `<=`, `>`, `>=`, `in`) and standalone arithmetic operators
(`+`, `-`, `*`, `/`, `%`, `//`) are part of Expr v1 but require declared field domains outside
built-in calls (an example may still pass an arithmetic subexpression inside a call, such as
`round(1 / 0, 2)`).

Literal forms in an expression declare their domain: a quoted string is `string`, an integer is
`integer`, and typed literals write their domain prefix — `decimal "1.5"`, `date "2026-01-31"`,
`instant "2026-01-31T00:00:00.000Z"`, or `money { "minor": "1050", "currency": "AUD", "scale": 2 }`.
`true`/`false`/`null` are unchanged, and `UNKNOWN`/`DEFERRED` are inputs an example may state.

### Whole-document examples

Behaviour that belongs to a full document — `visible`, `required`, `onHide`, gates, screens, computed
values, datasets, and layout — uses a fenced `axiom-schema` block containing one restricted-JSON
object. Only `datasets` and `env` are optional.

| Member     | What it states                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| `schema`   | The whole document, compiled exactly as a host compiles the document it publishes                                     |
| `input`    | The record, in the wire shape the runtime reads: `values`, and any `context`, `access`, `redacted` or `sessionWrites` |
| `env`      | The tier, access version, record date and capability flags the evaluation runs under                                  |
| `datasets` | The table versions the document names, each a dataset document the compiler accepts                                   |
| `expect`   | The result members the example claims, and no other member                                                            |

`expect` asserts members of the evaluation report or the submission projection:

| Member        | What it asserts                                                                                           |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `status`      | `report.status`                                                                                           |
| `rules`       | The verdict of each named rule, keyed by `ruleId`, folded over its rows when the rule is `item`-scoped    |
| `gates`       | The status of each named gate, keyed by the gate rule's `ruleId`                                          |
| `screens`     | The five-state outcome of each named screen, keyed by the screen rule's `ruleId`                          |
| `diagnostics` | Every diagnostic code the report carries, and no other, compared order-independently                      |
| `submission`  | The whole submission projection, compared exactly, so an excluded value must be absent rather than `null` |

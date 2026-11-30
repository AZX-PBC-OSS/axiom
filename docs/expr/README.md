# Axiom Expr v1 documentation

Axiom Expr is the expression language behind every rule in an Axiom schema: field validation,
visibility, requiredness, enabled state, computed values, close-out gates, and screening. The same
expression runs identically in browsers, offline mobile apps, and backend servers.

These pages are written for schema authors who write and maintain rules. For the formal
specification with normative clause IDs, see the
[Expr v1 specification](../../spec/semantics/expr-v1.md).

## Map of these pages

| Page                                                   | Read it when you want to                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| [Language overview](./language.md)                     | Review types, operators, precedence, syntax shortcuts, and common functions on one page    |
| [Author guide](./guide.md)                             | Learn the language end to end: the four outcomes, scopes, tiers, money, dates, and reports |
| [Expr for spreadsheet authors](./from-spreadsheets.md) | Translate spreadsheet formulas into Expr v1 and see how common mistakes fail compilation   |
| [Cookbook](./cookbook.md)                              | Copy ready-to-use rule patterns and avoid common pitfalls                                  |
| [Built-in reference](./reference/README.md)            | Look up a single operator or built-in function with signatures, edge cases, and examples   |
| [Diagnostics catalogue](./diagnostics.md)              | Look up a compile error or runtime diagnostic code and how to fix it                       |
| [Language changelog](./CHANGELOG.md)                   | Check changes across language versions and what counts as an additive change               |

For the entire authoring contract on one page, see the
[authoring contract reference](../llms.txt).

## The four outcomes

Every rule evaluates to one of four outcomes. Keeping the two undecided outcomes distinct is central
to how Axiom handles offline and multi-role forms:

| Outcome    | Meaning                                                                                 | How it behaves                                                 |
| ---------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `PASS`     | The value was evaluated and meets the condition                                         | Requirement satisfied                                          |
| `FAIL`     | The value was evaluated and violates the condition                                      | Requirement failed                                             |
| `UNKNOWN`  | Evaluation could not complete locally because a required input is missing or unreadable | Undecided; a gate blocks with `UNDETERMINED`                   |
| `DEFERRED` | The check runs on the server, or its input was withheld from this client                | Pending server evaluation; a gate does not block on the client |

`UNKNOWN` takes precedence over `DEFERRED`: if an expression depends on both a missing local field
and a deferred server check, the result is `UNKNOWN`. A missing local value never gets masked by a
deferred server check.

## Where rules live

| Scope    | Target                | Typical use                             |
| -------- | --------------------- | --------------------------------------- |
| `field`  | A single field        | Range checks, conditional requiredness  |
| `record` | The entire submission | Cross-field checks, close-out gates     |
| `item`   | One row in an array   | Per-line limits, per-photo requirements |
| `array`  | An array as a whole   | Uniqueness, collection-level checks     |

## Client tier and server tier

Every rule sets `evaluateOn: "client"` or `evaluateOn: "server"`. On a client device, a server-tier
rule skips evaluation and returns `DEFERRED` with a `DEFERRED_SERVER_CHECK` diagnostic. Users can
complete forms offline, and the server enforces those rules when the submission arrives.

When compiling artifacts for client devices, pass `--target client` (or
`compile(source, { target: 'client' })`). The compiler replaces every `evaluateOn: "server"` rule
with a `DEFERRED` stub and strips its expression, suggestions, and test cases so server-only logic
stays off untrusted devices. Use the default `--target server` for backend enforcement and publish
verification.

## Examples

An empty numeric list sums to `0`. A missing list stays `UNKNOWN`:

```axiom
expr: sum([])
expect: "0"
```

`??` replaces explicit `null` and absent values only. It leaves `UNKNOWN` and `DEFERRED` untouched:

```axiom
expr: UNKNOWN ?? 0
expect: UNKNOWN
```

`if` evaluates lazily and propagates an undecided condition instead of picking a branch:

```axiom
expr: if(UNKNOWN, "yes", "no")
expect: UNKNOWN
```

`and`, `or`, and `not` use four-valued logic: a decided `false` short-circuits `and`, a decided
`true` short-circuits `or`, and `not` leaves undecided outcomes unchanged:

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

Money values store exact minor units, currency, and scale. Use the money helpers to convert
explicitly:

```axiom
expr: money_minor(money { "minor": "1050", "currency": "AUD", "scale": 2 })
expect: "1050"
```

## Language version

Compiled artifacts record `exprVersion: 1`. Within v1, only additive changes are permitted (new
built-ins and new diagnostic codes). Any change to existing evaluation results requires a new
language version alongside a retained v1 evaluator so archived records replay identically. See the
[language changelog](./CHANGELOG.md).

## Documentation example notation (for contributors)

The repository's doc verification tools extract and execute two fenced block formats across `docs/`.

### Executable examples

A fenced `axiom` block tests a standalone expression and its exact expected output. Each block has
two directive lines in order: `expr: ` followed by a single expression, then `expect: ` followed by
the expected result.

Block rules:

1. Include exactly two directive lines in order: `expr: ` and `expect: `.
2. Write one standalone expression in `expr` with all inputs inline as literals (no rule wrapper or
   external input block).
3. Use only the built-ins and forms listed under [Executable example vocabulary](#executable-example-vocabulary)
   below. Expressions that reference schema paths, comprehensions, or datasets belong in a `text`
   block (illustrative) or an `axiom-schema` block (executable).
4. Write `expect` as canonical JSON (`0`, `"1.5"`, a money object, or a date/instant string), an
   outcome keyword (`PASS`, `FAIL`, `UNKNOWN`, `DEFERRED`), or `error(CODE)`. Domain prefixes like
   `money { ... }` belong in `expr`; `expect` holds the plain JSON output.
5. Results are compared by canonical equality, ignoring whitespace differences. `UNKNOWN` and
   `DEFERRED` refer to the runtime's frozen sentinels (distinct from plain strings).
6. Blank lines inside a block are ignored; any other unexpected line fails extraction.

### Executable example vocabulary

Standalone `axiom` blocks may use only the built-ins and forms listed below. Record aggregates
(`sum`, `min`, `max`, `all`, `any`, `count_where`, `count_distinct`, `is_unique`), dataset lookups
(`in_set`, `lookup`, `decide_keys`), and infix comparisons or money arithmetic require declared
field types and belong in `axiom-schema` blocks.

See the [built-in reference index](./reference/README.md) for every built-in function in Expr v1.

| Name                                          | Meaning                                                                                 |
| --------------------------------------------- | --------------------------------------------------------------------------------------- |
| `sum(xs)`                                     | Total of a numeric or money list; `sum([])` is `0`, and missing elements stay `UNKNOWN` |
| `money_minor(m)`                              | Minor units of a money value as a decimal                                               |
| `money_from_minor(x, currency, scale, mode)`  | Convert minor units to money with an explicit rounding mode                             |
| `money_currency(m)` / `money_scale(m)`        | Currency code and decimal scale of a money value                                        |
| `add_days(d, n)` / `add_months(d, n)`         | Civil date arithmetic with month-end clamping                                           |
| `days_between(a, b)` / `months_between(a, b)` | Signed whole units between two dates                                                    |
| `minutes_between(a, b)`                       | Signed whole minutes between two instants                                               |
| `len(x)` / `lower(s)` / `upper(s)`            | Code-point length and ASCII-only case conversion                                        |
| `trim(s)`                                     | Strip leading and trailing ASCII whitespace                                             |
| `starts_with` / `ends_with` / `contains`      | Literal, case-sensitive substring checks                                                |
| `ascii_match(s, p)`                           | Anchored match over the bounded ASCII pattern subset                                    |
| `is_email(s)` / `is_phone(s)` / `is_url(s)`   | Bounded email, strict E.164 phone, and HTTP(S) URL checks                               |
| `empty(x)`                                    | True for absent, `null`, `""`, or `[]`; false for `0` and `false`                       |
| `to_decimal(x)` / `to_string(x)`              | Explicit casts between value domains                                                    |
| `parse_integer(s)` / `parse_decimal(s)`       | Parse canonical numeric text, returning `null` on invalid text                          |
| `round(x, places)`                            | Round to a given number of decimal places, ties away from zero                          |
| `pow(x, y)`                                   | Exponentiation at the language's decimal precision                                      |
| `if(cond, then, else)`                        | Lazy conditional that evaluates only the chosen branch                                  |
| `??`                                          | Coalesce explicit `null` or absent values only                                          |
| `and`, `or`, `not`                            | Four-outcome logical operators                                                          |

Comparison and membership operators (`==`, `!=`, `<`, `<=`, `>`, `>=`, `in`) and standalone
arithmetic operators (`+`, `-`, `*`, `/`, `%`, `//`) are part of Expr v1 and require declared field
types outside built-in calls (you can still place arithmetic inside a built-in call, such as
`round(1 / 0, 2)`).

Typed literals specify their domain explicitly: quoted strings are `string`, bare integers are
`integer`, and typed literals use a prefix (`decimal "1.5"`, `date "2026-01-31"`,
`instant "2026-01-31T00:00:00.000Z"`, or `money { "minor": "1050", "currency": "AUD", "scale": 2 }`).
`true`, `false`, and `null` work as expected, and `UNKNOWN` / `DEFERRED` can be passed directly as
test inputs.

### Whole-document examples

Features that depend on a full schema (`visible`, `required`, `onHide`, gates, screens, computed
fields, datasets, and layout) use a fenced `axiom-schema` block containing a single restricted-JSON
object. Only `datasets` and `env` are optional.

| Field      | Description                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------- |
| `schema`   | Full authored schema compiled identically to a production document                             |
| `input`    | Evaluation input (`values`, plus optional `context`, `access`, `redacted`, or `sessionWrites`) |
| `env`      | Evaluation environment (`tier`, access version, `recordDate`, and `capabilities`)              |
| `datasets` | Inline dataset documents referenced by the schema                                              |
| `expect`   | Expected report or submission fields to assert                                                 |

Supported assertions inside `expect`:

| Field         | Asserts                                                                             |
| ------------- | ----------------------------------------------------------------------------------- |
| `status`      | `report.status`                                                                     |
| `rules`       | Verdict per `ruleId` (combined across rows for `item`-scoped rules)                 |
| `gates`       | Status per gate `ruleId`                                                            |
| `screens`     | Five-state outcome per screen `ruleId`                                              |
| `diagnostics` | Exact set of diagnostic codes recorded in the report (order-independent)            |
| `submission`  | Exact submission projection (excluded fields must be omitted, distinct from `null`) |

# Axiom Expr v1 — documentation

Axiom Expr is the expression language used by every rule in an Axiom schema: field validation,
visibility, requiredness, enabled state, computed values, close-out gates and screening. The same
language runs in a browser, on an offline mobile device and on a server, and it produces the same
answer on all three.

These pages are for people who write and maintain rules. They are not a language reference for
implementers: that is `spec/semantics/expr-v1.md`, which is normative and carries a stable clause
identifier on every rule.

## Map of these pages

| Page                   | Read it when you want to                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- |
| `guide.md`             | Learn the language from scratch: the four outcomes, where rules live, what an author can and cannot express |
| `from-spreadsheets.md` | Translate the five rules you already write in a spreadsheet, with the diagnostic a wrong reflex produces    |
| `cookbook.md`          | Find a pattern for a problem you already have, plus the anti-patterns that keep causing incidents           |
| `reference/`           | Look up one operator or built-in: signature, result types, behaviour when a value is missing, examples      |
| `diagnostics.md`       | Understand a compile error or a runtime problem code, and what to do about it                               |
| `CHANGELOG.md`         | Know what changed between language versions and what "additive change" means here                           |

`reference/` and `diagnostics.md` are generated from the runtime registries by
`tools/gen-expr-docs.ts`, so they cannot drift from the implementation: `pnpm docs:check` fails if a
page differs from the registry by one byte. The same tool generates `docs/llms.txt`, the one-page
authoring contract a model or a new author starts from. Everything else is authored.

## The four outcomes

Every rule produces one of four outcomes, and the distinction between the two "not yet decided"
outcomes is the most important idea in the language.

| Outcome    | Meaning                                                                                | What an author should assume                              |
| ---------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `PASS`     | The value was checked and is acceptable                                                | The requirement is met                                    |
| `FAIL`     | The value was checked and is not acceptable                                            | The requirement is not met                                |
| `UNKNOWN`  | The check could not run here because a required local reading is missing or unreadable | Nothing is known. A gate blocks with `UNDETERMINED`       |
| `DEFERRED` | The check belongs to the server, or its input was withheld from this device            | Nothing is known yet. A gate does not block on the client |

`UNKNOWN` beats `DEFERRED`: if a computation could be either, it is `UNKNOWN`. A missing local reading
must never hide behind a deferred server check.

## Where rules live

| Scope    | The rule is about    | Typical use                            |
| -------- | -------------------- | -------------------------------------- |
| `field`  | one field            | range checks, conditional requiredness |
| `record` | the whole submission | cross-field checks, close-out gates    |
| `item`   | one row of an array  | per-line limits, per-photo evidence    |
| `array`  | the array as a whole | uniqueness, at-least-one-item          |

## Client tier and server tier

A rule declares `evaluateOn: 'client'` or `evaluateOn: 'server'`. On a device a server-tier rule is
not evaluated: it reports `DEFERRED` with a `DEFERRED_SERVER_CHECK` diagnostic, so a form can be
completed offline and the server still enforces the rule when it receives the submission. A device
never silently enforces a rule it does not hold, and never silently skips one it cannot run.
`[RULES-1.1.6]` also requires the compiler to strip a server rule's expression from the device
artifact. The compiler emits one artifact that still carries it, so an author cannot rely on a
server predicate being absent from the device bundle.

## Executable examples

Every fenced `axiom` block on these pages states one expression and the exact result it is expected to
produce. `tools/extract-doc-examples.ts` extracts every block into
`spec/corpus/expr/doc-examples.json` and executes it against the walking skeleton, so `pnpm
docs:check` fails when a block's stated result is not what the runtime produces. The convention below
is also checked by the spec test suite, so a malformed block fails the build too.

Each extracted block's id is its page, the nearest heading above it, and its ordinal under that
heading — `docs/expr/README.md#examples/1` — so adding a paragraph above an example never renumbers
it and never makes the committed corpus stale.

The notation is deliberately tiny — one expression, one expected result — because a documentation
example must be unambiguous, not expressive. A block contains exactly two directive lines, in this
order: the line `expr: ` followed by a single expression, then the line `expect: ` followed by the
exact expected result.

Rules for a block:

1. It contains exactly two directive lines, in this order: `expr: ` and `expect: `.
2. `expr` is one expression. No rule scaffolding, no `values:` input block: an example that needs
   input state is written so that its input appears inline as a literal.
3. `expr` may use only the executable-example vocabulary below. A generic rule expression with paths,
   comprehensions or lookups is shown as a `text` block, which is never executed and never extracted,
   because the example runner has no rule scaffolding (names, literals and calls only). The full
   language surface, including every operator the runtime answers, is in the generated reference and
   the guide.
4. `expect` is a canonical value (`0`, `"1.5"`, a money object, a date or instant string), one of the
   outcome keywords `PASS`, `FAIL`, `UNKNOWN`, `DEFERRED`, or `error(CODE)` for an expected failure.
   A value is written as canonical JSON, never with a domain prefix: `money { ... }` is how an
   _expression_ writes a literal, while `expect` states the value the expression produces.
5. Comparison is canonical-equality, not textual: both sides are canonicalised before comparing, so
   whitespace inside the block never matters. `UNKNOWN` and `DEFERRED` denote the runtime's frozen
   sentinels, not strings.
6. Blank lines inside a block are ignored. Any other line makes the block invalid.

### Executable example vocabulary

An example may write only the names in this table. They are the built-ins the two-line reader
implements — the runtime's implemented-operator table — plus the notation forms `if`, `??`, `and`,
`or` and `not`. The list is deliberately smaller than the language: an aggregate over records
(`sum`, `min`, `max`, `all`, `any`, `count_where`, `count_distinct`, `is_unique`), a dataset
lookup (`in_set`, `lookup`, `decide_keys`) and an infix comparison or money sum need a rule's
declared domains, so they are written in an `axiom-schema` block instead. `pnpm docs:check` fails
if this table advertises a name the reader rejects.

`docs/expr/reference/README.md` lists every name in the closed built-in set and marks the ones
with no reference page yet.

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

Comparison and membership (`==`, `!=`, `<`, `<=`, `>`, `>=`, `in`) are part of the language but not
of this two-line example notation: they need a rule's declared field domains to type, and the
executable examples have no rule scaffolding. The evaluator and compiler test suites cover them, and
the guide shows their syntax. The arithmetic operators (`+`, `-`, `*`, `/`, `%`, `//`) are in the
same position: a table entry names a callable built-in, so an operator's own form is not a row, and
the guide shows it in a `text` block. An example may still write one inside a call, as
`round(1 / 0, 2)` does.

Literal forms in an expression declare their domain, `[EXPR-2.1.4]`: a quoted string is `string`, an
integer is `integer`, and a value of another domain is written with its name — `decimal "1.5"`,
`date "2026-01-31"`, `instant "2026-01-31T00:00:00.000Z"` or `money { "minor": "1050", "currency": "AUD",
"scale": 2 }`. The domain is never guessed from the text, so `"1.5"` and `decimal "1.5"` are different
values. `true`/`false`/`null` are unchanged, and `UNKNOWN`/`DEFERRED` are inputs an example may state.

### Whole-document examples

Some behaviour belongs to a document rather than to one expression: `visible`, `required`, `onHide`,
a gate, a screen, a computed value, a dataset and the layout. A second fence, opened with
` ```axiom-schema `, states those. A block is one restricted-JSON object. No member is optional
except `datasets` and `env`.

| Member     | What it states                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| `schema`   | The whole document, compiled exactly as a host compiles the document it publishes                                     |
| `input`    | The record, in the wire shape the runtime reads: `values`, and any `context`, `access`, `redacted` or `sessionWrites` |
| `env`      | The tier, access version, record date and capability flags the evaluation runs under                                  |
| `datasets` | The table versions the document names, each a dataset document the compiler accepts                                   |
| `expect`   | The result members the example claims, and no other member                                                            |

`expect` names members of the evaluation report or of the submission projection:

| Member        | What it asserts                                                                                           |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `status`      | `report.status`                                                                                           |
| `rules`       | The verdict of each named rule, keyed by `ruleId`, folded over its rows when the rule is `item`-scoped    |
| `gates`       | The status of each named gate, keyed by the gate rule's `ruleId`                                          |
| `screens`     | The five-state outcome of each named screen, keyed by the screen rule's `ruleId`                          |
| `diagnostics` | Every diagnostic code the report carries, and no other, compared order-independently                      |
| `submission`  | The whole submission projection, compared exactly, so an excluded value must be absent rather than `null` |

The build compiles and evaluates every block. A document the compiler refuses, a member the report
does not carry, a status that differs and a projection that still holds an excluded value are all
failures, named by the block's location and the member that disagreed. Unlike the two-line notation,
this fence exercises the whole language: paths, comprehensions, lookups and comparisons included.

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
and new diagnostic codes. Any change that alters an existing result is a new language version with a
retained v1 evaluator, so pinned cases replay identically for the retention window. See
`CHANGELOG.md`.

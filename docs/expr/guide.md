# Axiom Expr author guide

This guide teaches you how to write Axiom rules from scratch. It assumes you have a schema open
with declared field IDs and want to add validation, calculations, visibility, or gates.

## 1. What a rule is

A rule is a named condition attached to a field, an array item, an array, or the entire record.
Every rule specifies a `kind` (what it decides), a `scope` (what it targets), an `evaluateOn` tier
(where it runs), and an `expr` (the expression itself).

Three guarantees apply to every rule:

- **Declared paths only:** Reading a misspelled or undeclared field fails at compile time instead
  of silently evaluating to `false`.
- **Deterministic inputs:** Expressions have no system clock, device locale, or randomness. To use
  "today", read the `recordDate` passed by your app; to use reference data, query a declared
  dataset.
- **Explicit missing-value propagation:** Every rule produces one of four outcomes, and missing
  fields never silently turn into `0` or `false`.

## 2. The four outcomes, with field examples

- **`PASS`:** The condition holds. For example, a reading of `12.5` against a limit of `20` passes.
- **`FAIL`:** The condition is violated. A reading of `25` against the same limit fails and
  surfaces the rule's `messageKey`.
- **`UNKNOWN`:** The check could not complete locally because a required field is missing or
  unreadable. Because nothing was measured yet, the user does not see an "out of range" error. A
  close-out gate blocks on `UNKNOWN` with diagnostic `UNDETERMINED`, while a `required` rule
  prompts the user to fill in the missing field.
- **`DEFERRED`:** The check cannot run on this device, either because `evaluateOn` is `"server"` or
  because an input was withheld by access control. Gates do not block on `DEFERRED` on the client;
  the server evaluates the rule when the form is submitted.

When an expression depends on both a missing local field and a deferred check, `UNKNOWN` wins. A
missing local field never hides behind a deferred server check.

## 3. Where rules live

- **`field`:** Targets a single field (range checks, conditional requiredness, conditional
  visibility).
- **`record`:** Targets the whole submission (cross-field consistency, close-out gates, screening).
- **`item`:** Targets each row of an array, addressed by `rowKey` instead of array index.
- **`array`:** Targets the array collection as a whole (uniqueness, collection-level checks).

## 4. Client tier and server tier

`evaluateOn` controls where a rule is enforced (it is a trust and data-availability boundary, not a
performance flag).

- **`client`:** Ships to the browser or mobile device and evaluates locally, giving users immediate
  feedback offline while they are still filling out the form.
- **`server`:** Skipped on the device (returning `DEFERRED` without blocking client-side gates) and
  enforced on the server using the exact same expression and semantics. Use `"server"` for checks
  that depend on historical records or confidential logic. When building bundles for devices,
  compile with `--target client` (or `compile(source, { target: 'client' })`) so server-tier rules
  are replaced with `DEFERRED` stubs and their expressions are stripped from the client artifact.

## 5. Dates are civil dates

A `date` represents a calendar date without a time zone. Adding months clamps to the last valid day
of the target month:

```axiom
expr: add_months(date "2026-01-31", 1)
expect: "2026-02-28"
```

`days_between` returns the signed whole number of days between two dates:

```axiom
expr: days_between(date "2026-01-01", date "2026-03-01")
expect: 59
```

An `instant` (UTC timestamp) is a separate type. Converting between dates and instants belongs in
your app, preventing rules from accidentally shifting a calendar date across midnight due to time
zone offsets.

## 6. Money

A `money` value stores exact minor units, a currency code, and a scale as a structured object. Use
`+` and `-` to add or subtract amounts with the same currency and scale. Multiply or divide by a
unitless number with `*` or `/` to scale the amount in the same currency (rounded half-up at its
declared scale). Expressions like `money * money` and `number / money` fail compilation because
they have no meaningful unit. To work with bare numbers, extract minor units and convert back with
an explicit rounding mode:

| Operation           | Expression                                 |
| ------------------- | ------------------------------------------ |
| Extract minor units | `money_minor(amount)`                      |
| Build money         | `money_from_minor(x, "AUD", 2, "half_up")` |
| Add or subtract     | `a + b`, `a - b`                           |
| Scale by a number   | `a * 3`, `a / 3`                           |

Every money type includes its currency and scale (`money<AUD, 2>`), so mixing currencies or scales
causes a compile error naming both:

```text
`+` compares one money spelling, got AUD/2 and NZD/2
```

Summing a numeric list returns a decimal (`sum([])` is `"0"`):

```axiom
expr: sum([decimal "1.5", decimal "2.25"])
expect: "3.75"
```

`sum` also works directly on a list of money values sharing one currency and scale:

```text
expr: sum([money { "minor": "1050", "currency": "AUD", "scale": 2 }, money { "minor": "250", "currency": "AUD", "scale": 2 }])
expect: {"minor": "1300", "currency": "AUD", "scale": 2}
```

## 7. The empty value

An optional field explicitly cleared by the user holds `null`. Any arithmetic or ordering operation
on `null` evaluates to `UNKNOWN` (leaving both `PASS` and `FAIL` unasserted and avoiding runtime
errors), which keeps a negated safety check from passing on a blank field.

Use `empty(x)` to check whether a value has no content. It returns `true` for absent fields, `null`,
empty strings `""`, and empty arrays `[]`, and `false` for `0` and `false`. On strings and lists,
`empty(x)` matches `len(x) == 0`:

```axiom
expr: empty(null)
expect: true
```

```axiom
expr: empty("")
expect: true
```

Note that `""` is still **present**: `present(x)` checks whether a key exists in the record. Use
`empty(x)` when you want to test whether the user entered actual content.

Because `empty()` accepts any expression, you can also test parser outputs (which return `null` on
invalid text):

```axiom
expr: empty(parse_integer("nope"))
expect: true
```

For fields protected by access control (masked, hidden, or redacted), `empty()` never claims the
field is empty: it returns `UNKNOWN` for masked/hidden fields and `DEFERRED` for redacted fields,
so `not empty(p)` cannot pass on unreadable data.

Remember that `not` binds tighter than comparisons, so `not f_count == 3` parses as
`(not f_count) == 3` and fails with `TYPE_MISMATCH`. Always parenthesise negated comparisons:

```text
not f_count == 3        refused: parses as (not f_count) == 3
not (f_count == 3)      accepted: the negated comparison
```

`not` also binds tighter than `and`, `or`, and `??`, so `not a and b` means `(not a) and b`.

Equality (`==` and `!=`) handles explicit `null` directly: `f_reading == null` is `true` when the
field holds `null`. When a field is omitted, `f_reading == null` evaluates to `UNKNOWN`; use
`present()` or `absent()` to test presence. Ordering comparisons like `f_reading > 5` always return
`UNKNOWN` on both absent and `null` values.

## 8. Operators: canonical syntax and shorthand aliases

Expr defines one canonical syntax for each operator, which the compiler uses whenever it prints
expressions back. The parser also accepts familiar aliases from Excel, Python, and JavaScript and
normalises them at compile time:

| Accepted shorthand    | Canonical stored form   |
| --------------------- | ----------------------- |
| `f_a <> 2`            | `f_a != 2`              |
| `f_a = 2`             | `f_a == 2`              |
| `1 < f_x < 5`         | `1 < f_x and f_x < 5`   |
| `2 ** 10`, `2 ^ 10`   | `pow(2, 10)`            |
| `f_a && f_b`          | `f_a and f_b`           |
| `f_a \|\| f_b`        | `f_a or f_b`            |
| `!f_ok`               | `not f_ok`              |
| `AND(f_a, f_b)`       | `f_a and f_b`           |
| `OR(f_a, f_b)`        | `f_a or f_b`            |
| `NOT(f_ok)`           | `not f_ok`              |
| `f_s.trim()`          | `trim(f_s)`             |
| `f_s.toUpperCase()`   | `upper(f_s)`            |
| `f_s.startsWith("a")` | `starts_with(f_s, "a")` |
| `f_s.length`          | `len(f_s)`              |

**Comparison chains** expand into adjacent `and` clauses: `a < b <= c > d` becomes
`(a < b) and (b <= c) and (c > d)`. Because expressions are pure, evaluating the middle operand
twice is safe and preserves `UNKNOWN` and `DEFERRED` propagation. The `in` operator does not chain
(`x in ys in zs` is a syntax error).

`%` and `//` share precedence with `*` and follow Python's floor-division semantics: `//` rounds
toward negative infinity and `%` keeps the sign of the divisor. Regular `/` performs true division,
so `7 / 2` evaluates to decimal `3.5`.

```text
-7 // 2     -4
-7 % 2      1
7 % -2      -1
```

For all integers, `a == (a // b) * b + a % b`. Dividing by zero always fails (it never returns `0`).

`/` divides two numbers at 34 significant digits with half-even rounding, and divides two matching
money values into a plain decimal ratio:

```text
7 / 2                 decimal "3.5"
1 / 3                 34 significant digits, half-even
f_spend / f_budget    the decimal ratio when both are money of one currency and scale
```

`money / number` keeps the money type at its declared scale, `money / money` (same currency and
scale) returns a decimal ratio, and `number / money` fails compilation. To round to a fixed number
of decimal places, wrap the division in `round(a / b, places)` (or use `money_minor` and
`money_from_minor` for custom money rounding). Dividing by a literal `0` fails at compile time with
`INVALID_CONSTANT_EXPRESSION`; dividing by a runtime `0` produces `ENGINE_ERROR`.

Expressions cannot contain inline comments (`#` or `/* ... */`) because the compiler prints
expressions back from the AST. Document rules using `rule.note` (author-facing, excluded from
`behaviorHash`), `descriptionKey` (user-facing help text), or `#` comments in YAML authoring files.
See [Rules and validation: where a note goes](../authoring/rules-and-validation.md#where-a-note-goes).

Pick rounding policies by function name: `round(x, places)` (ties away from zero), `round_up`,
`round_down`, `round_even`, `floor`, and `ceil`. Combine `pow(x, y)` with `round` when you need a
fixed scale, such as `round(pow(decimal "1.05", 3), 2)`.

Shorthand syntax maps one-to-one onto canonical AST nodes: `**` and `^` print as `pow(a, b)`, and
`c ? a : b` prints as `if(c, a, b)`. Unknown methods and `\` fail compilation with suggestions.

## 9. Text, validation and casts

Three built-in predicates validate common contact strings. Each is linear-time and total, returning
`false` on malformed input without throwing errors:

| Predicate     | Accepts                                                                        |
| ------------- | ------------------------------------------------------------------------------ |
| `is_email(s)` | ASCII, at most 254 characters, one `@`, dot-atom local part, dotted domain     |
| `is_phone(s)` | Strict E.164: `+` followed by 1 to 15 digits, starting with a non-zero digit   |
| `is_url(s)`   | ASCII `http://` or `https://`, at most 2048 characters, host and optional port |

```axiom
expr: is_phone("+61491570006")
expect: true
```

```axiom
expr: is_phone("0491 570 006")
expect: false
```

`trim(s)` removes leading and trailing ASCII whitespace while leaving non-ASCII spaces (such as
no-break spaces) intact. Call `trim()` before comparing free-text user input.

Type conversions are always explicit. `to_decimal` widens an integer for decimal math, and
`to_string` formats a scalar into canonical text:

```axiom
expr: to_decimal(4)
expect: "4"
```

To convert text into a number, call `parse_integer` or `parse_decimal`. Both return `null` when the
string is not in canonical numeric format. Pairing a parse call with `??` gives you a fallback for
malformed text while leaving a missing field as `UNKNOWN`:

```axiom
expr: parse_integer("42")
expect: 42
```

```axiom
expr: parse_integer("007")
expect: null
```

## 10. Reading a report

`evaluate()` returns a report matching `spec/metaschema/report.v1.json`:

| Field                        | Description                                                                                                                |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `status`                     | Overall record outcome (`FAIL` when any blocking rule or gate fails)                                                       |
| `rules`                      | List of rule results sorted by `ruleId` (code-point order), each with `status`, `severity`, `evaluateOn`, and `messageKey` |
| `gates`                      | Map of gates keyed by gate `ruleId` (omitted if the schema declares no gates)                                              |
| `screens`                    | Map of screens keyed by screen `ruleId`, each with its five-state `outcome` and matching `reasons`                         |
| `primaryGateId`              | Default gate ID when callers do not pick a specific gate (matches a key in `gates`)                                        |
| `primaryScreenId`            | Default screen ID (matches a key in `screens`)                                                                             |
| `diagnostics`                | List of diagnostic codes recorded during evaluation                                                                        |
| `lookups`                    | Audit provenance records for every dataset lookup                                                                          |
| `access`, `accessVersion`    | Resolved access projection and the overlay version used                                                                    |
| `behaviorHash`, `reportHash` | Hashes identifying the compiled schema behaviour and this specific report                                                  |

Reports have no singular `gate`, `screen`, or `reportVersion` properties. A gate's status lives on
its corresponding entry in `rules` (look up `primaryGateId` in `report.rules` for the status, and
`report.gates[id]` for the gate's active state and item details).

Because `item`-scoped rules produce one entry per row, `report.rules` is an array where multiple
entries can share a `ruleId`, distinguished by `rowKey`. `rule_ok()` aggregates those row results
with precedence `FAIL` > `UNKNOWN` > `DEFERRED` > `PASS`. Meanwhile, `report.status` classifies
each result individually: a `FAIL` on `visible`, `required`, or `enabled` simply marks the false
branch without blocking, whereas `UNKNOWN` or `DEFERRED` still affects overall status
(`RULES-1.1.5`, `RULES-2.1.15`).

The example below defines a validation rule, a close-out gate that checks it, and a review screen.
The long note causes `r_note_length` and `r_gate_close` to fail, while the large amount triggers
`SCREEN_REFER`:

```axiom-schema
{
  "schema": {
    "schemaId": "s_report_example",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_gate_close",
    "primaryScreenId": "r_screen_review",
    "fields": [
      { "fieldId": "f_note", "primitive": "string", "control": "text" },
      { "fieldId": "f_amount", "primitive": "decimal", "control": "decimal" }
    ],
    "messages": {
      "validate.note": { "en": "The note is longer than 200 characters." },
      "gate.note_length": { "en": "The note length check did not pass." },
      "screen.review": { "en": "A large amount needs a second pair of eyes." }
    },
    "rules": [
      {
        "ruleId": "r_note_length",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_note",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.note",
        "expr": "len(f_note) <= 200"
      },
      {
        "ruleId": "r_gate_close",
        "kind": "gate",
        "scope": "record",
        "evaluateOn": "client",
        "severity": "block",
        "messageKey": "gate.note_length",
        "expr": "true",
        "gate": {
          "hard": true,
          "items": [
            {
              "itemId": "g_note_length",
              "messageKey": "gate.note_length",
              "expr": "rule_ok(\"r_note_length\")"
            }
          ]
        }
      },
      {
        "ruleId": "r_screen_review",
        "kind": "screen",
        "scope": "record",
        "evaluateOn": "client",
        "severity": "block",
        "messageKey": "screen.review",
        "expr": "f_amount >= decimal \"0\"",
        "referWhen": "f_amount >= decimal \"1000\""
      }
    ]
  },
  "input": { "values": { "f_note": "The tenant reported that the lift has been out of service since Friday morning and that the stairs are the only way up to the fourth floor; the building manager was told on the day and has not yet arranged a repair, so the visit needs to be escalated rather than closed.", "f_amount": "1500" } },
  "env": { "tier": "server" },
  "expect": {
    "status": "FAIL",
    "rules": { "r_note_length": "FAIL", "r_gate_close": "FAIL" },
    "gates": { "r_gate_close": "FAIL" },
    "screens": { "r_screen_review": "SCREEN_REFER" },
    "diagnostics": []
  }
}
```

When debugging a report, check `diagnostics` first to find the root cause, then inspect `rules` for
the downstream effects. A gate with status `UNKNOWN` records `UNDETERMINED` when an input field is
missing, or `STALE_DATA` when a dataset lookup cannot resolve; a `DEFERRED` gate records
`DEFERRED_SERVER_CHECK`; and `ACCESS_DENIED` explains a blocked field read. Call `explain()` when
you need the full trace of which fields each rule read and which rules fed each gate.

## 11. Locales and catalogues

Rule messages are defined under `messages` by `messageKey`, with one translation per declared
locale. Whenever a message includes placeholders or ICU plural branches, bind every parameter in
the rule's `params` map.

At runtime, locale resolution checks for an exact declared key first, then walks BCP-47 prefixes
(plus CLDR likely script for Chinese tags such as `zh-CN` to `zh-Hans`), and finally falls back to
`defaultLocale` unless `strict: true` is passed. A resolved call names what it answered with
(`exact`, `prefix`, `likely`, `default`, or `single`), and a strict or invalid lookup refuses with
`no_catalogue`, `invalid_tag`, or `unsupported_tag`. Plural rules come from the runtime's bundled
CLDR 49 registry (`@azx-pbc/axiom-runtime/messages`), avoiding `Intl.PluralRules` so messages
format identically across Node, browsers, and Hermes.

For full details on declaring locales, plural rules, RTL direction, and translation export/import,
see [Localisation](../authoring/localisation.md).

## 12. Computed values

A `compute` rule is the single source of truth for its target field. Any existing value passed in
for that field is ignored: the engine computes the value from scratch and writes it into the
submission, guaranteeing that re-evaluating an archived record reproduces the exact signed result.

If any input to a `compute` rule is missing or undetermined, the rule evaluates to `UNKNOWN` and
the target field is omitted from the submission. It never substitutes `0` and never preserves stale
input values, keeping "not yet calculable" distinct from "calculated as zero".

```axiom-schema
{
  "schema": {
    "schemaId": "s_computed_example",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_line_a", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_line_b", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_total", "primitive": "decimal", "control": "decimal" }
    ],
    "rules": [
      {
        "ruleId": "r_total",
        "kind": "compute",
        "scope": "field",
        "fieldId": "f_total",
        "evaluateOn": "client",
        "expr": "sum([f_line_a, f_line_b])"
      }
    ]
  },
  "input": { "values": { "f_line_a": "10.5", "f_line_b": "4.5", "f_total": "999" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS", "submission": { "f_line_a": "10.5", "f_line_b": "4.5", "f_total": "15" } }
}
```

Even though the input passed `f_total: "999"`, the submission outputs `"15"`, the true sum of the
two lines.

When `f_line_b` is omitted, `r_total` evaluates to `UNKNOWN` and `f_total` is omitted from the
submission:

```axiom-schema
{
  "schema": {
    "schemaId": "s_computed_undetermined",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_line_a", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_line_b", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_total", "primitive": "decimal", "control": "decimal" }
    ],
    "rules": [
      {
        "ruleId": "r_total",
        "kind": "compute",
        "scope": "field",
        "fieldId": "f_total",
        "evaluateOn": "client",
        "expr": "sum([f_line_a, f_line_b])"
      }
    ]
  },
  "input": { "values": { "f_line_a": "10.5", "f_total": "999" } },
  "env": { "tier": "server" },
  "expect": { "status": "UNKNOWN", "rules": { "r_total": "UNKNOWN" }, "submission": { "f_line_a": "10.5" } }
}
```

See [Computed fields](../authoring/computed-fields.md) for practical examples of row totals,
server-computed references, and overridable `defaultCompute` fields.

## 13. Writing test cases

Every rule can embed `testCases` directly in the schema. Before a schema can publish, every rule
needs a test case covering each outcome branch its expression can reach. Most rules need one firing
case and one non-firing case (for a `validate` rule, one `FAIL` and one `PASS`). Constant boolean
rules such as `required: true` can only ever pass, so a single passing case satisfies the publish
gate. Each case specifies input `values`, optional `context` and `redacted` fields, and the
expected outcome.

Focus your test cases on boundaries: the smallest failing value, the largest passing value, and
missing-input cases. Testing missing inputs verifies how your rules behave on partially filled
offline forms.

## 14. Authoring rules that survive

- **Use `present()` and `absent()` for existence checks** instead of comparing against `null`.
- **Let missing measurements stay `UNKNOWN`** so negated safety checks never pass on blank fields.
- **Reserve `?? 0` for optional counts**, never for required measurements or safety readings.
- **Remember fail-safe defaults:** `visible` fails visible on `UNKNOWN` (so missing data never
  hides a field), and `enabled` fails disabled on `UNKNOWN` (so uncertainty locks controls safely).
- **Keep each rule focused on one check.** Combining two unrelated requirements into one rule
  forces both failures to share a single error message.

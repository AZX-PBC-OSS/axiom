# Axiom Expr — author guide

This guide is for people who write rules, not for people who implement the language. It assumes you
have a schema open: a list of fields with identifiers, and the record those fields describe. Every
`axiom` example on this page states an expression and its exact expected result, and the build
extracts and executes it against the runtime, so a stated result that the runtime does not produce
fails the build. Snippets shown as `text` describe a shape that needs the full parser and are not
executed.

## 1. What a rule is

A rule is a named condition attached to a field, an array item, or the whole record. It has a kind
(what the condition decides), a scope (what it is about), and a tier (where it runs). The condition
itself is one expression.

Three things are always true of a rule:

- It reads declared values only. A misspelled path is a compile error, not a silent `false`.
- It has no clock, no locale and no randomness. If a rule needs "today", it reads the record date the
  host supplies; if it needs a table, it names a declared dataset.
- It produces one of the four outcomes. Nothing in a rule can turn a missing reading into a number.

## 2. The four outcomes, with field examples

**`PASS`** — the requirement is met. A reading of `12.5` against a limit of `20` passes.

**`FAIL`** — the requirement is not met. A reading of `25` against the same limit fails, and the
author sees a violation with the message the rule declares.

**`UNKNOWN`** — the check could not run here. The reading was never captured. This is not `FAIL`: the
author is not told "out of range", because nothing is known about the range yet. A _gate_ treats
`UNKNOWN` as blocking, with the code `UNDETERMINED`, and a `required` rule is what surfaces the
missing input.

**`DEFERRED`** — the check belongs elsewhere. Either the rule is `evaluateOn: 'server'`, or the value
it needs was withheld from this device. On the client a gate does not block on `DEFERRED`; the server
enforces it when the submission arrives.

The single most important consequence: a missing local reading can never hide behind a deferred server
check. If a computation could be either, it is `UNKNOWN`.

## 3. Where rules live

A **field** rule is about one field. Conditional requiredness, range checks and conditional visibility
belong here.

A **record** rule is about the submission as a whole. Cross-field consistency and the close-out gate
belong here.

An **item** rule is about one row of an array, and the row it means is identified by its `rowKey`, never
by its position.

An **array** rule is about the array itself: uniqueness, at-least-one, and per-collection limits.

## 4. Client tier and server tier

`evaluateOn` decides where a rule is enforced, and it is not a performance setting.

A **client** rule is shipped to the device and evaluated there. It is what makes an offline form
usable: the author sees the problem while they are still at the point of work, where fixing it costs
nothing.

A **server** rule is not evaluated on the device. It reports `DEFERRED`, and the gate it feeds does
not block; on the server it is enforced with the same expression and the same outcome tables.
Anything that depends on history the device cannot hold belongs here. Do not rely on its expression
staying server-side: `[RULES-1.1.6]` requires the compiler to strip it from the device artifact, and
the compiler currently ships one artifact that still carries it.

## 5. Dates are civil dates

The record date is a date where the work happened, supplied by the host. Adding months clamps to the
end of the target month, which is what people expect from "one month later":

```axiom
expr: add_months(date "2026-01-31", 1)
expect: "2026-02-28"
```

The distance between two dates is a signed whole number of days:

```axiom
expr: days_between(date "2026-01-01", date "2026-03-01")
expect: 59
```

An instant is a different type. Converting between a date and an instant is the host's job, so a rule
can never accidentally shift a record date across midnight by treating it as a UTC instant.

## 6. Money

Money is a record of minor units, a currency and a scale — never a JSON number. `+` and `-` add and
subtract money of one currency and scale; `*` and `/` by a unit-less number scale it and keep the
money domain, rounded half-up at the declared scale; `money * money` and `number / money` are
refused because they name no unit. Convert to minor units when you need a bare number, and convert
back with an explicit rounding mode:

| Step              | Expression                                 |
| ----------------- | ------------------------------------------ |
| minor units       | `money_minor(amount)`                      |
| back to money     | `money_from_minor(x, "AUD", 2, "half_up")` |
| add or subtract   | `a + b`, `a - b`                           |
| scale by a number | `a * 3`, `a / 3`                           |

A money type carries its spelling — `money<AUD, 2>` — so adding two currencies or two scales is a
compile error that names both:

```text
`+` compares one money spelling, got AUD/2 and NZD/2
```

A total of nothing is zero, so `sum([])` is the decimal `0`:

```axiom
expr: sum([decimal "1.5", decimal "2.25"])
expect: "3.75"
```

`sum` adds a list of money values without leaving the money domain. Every value must share one
currency and one scale, because a total of mixed currencies is not a number:

```text
expr: sum([money { "minor": "1050", "currency": "AUD", "scale": 2 }, money { "minor": "250", "currency": "AUD", "scale": 2 }])
expect: {"minor": "1300", "currency": "AUD", "scale": 2}
```

## 7. The empty value

An optional field the author left blank is `null`, and `null` is the empty value of every domain. A
construct that needs a value from it is undecided rather than refuted, so it answers `UNKNOWN`:
neither `PASS` nor `FAIL`, and never an engine error. That is what keeps a negated safety check from
passing on a blank reading.

`empty(x)` asks whether a value has no content. It is true for an absent field or an explicit `null`,
for empty text `""` and for an empty list `[]`; it is false for `0` and `false`, which are answers an
author wrote on purpose. `empty(x)` and `len(x) == 0` now agree on text and lists:

```axiom
expr: empty(null)
expect: true
```

```axiom
expr: empty("")
expect: true
```

`""` is still _present_, though: `present(x)` answers whether a member exists, so it is not the blank
test. Ask `empty(x)` when the question is whether there is any content.

Any expression may be asked, which is what makes the question useful after a parse: a miss produces
`null`, and that is the empty value.

```axiom
expr: empty(parse_integer("nope"))
expect: true
```

A path answers absence from presence metadata and content from the value it holds, so a field this
device may not read — masked, hidden or withheld — is never confirmed empty: `empty` answers
`UNKNOWN` for it and `DEFERRED` for a redacted one, so `not empty(p)` cannot pass on a value that was
never read.

`not` binds tighter than every comparison, so `not f_count == 3` parses as `(not f_count) == 3`
and is a `TYPE_MISMATCH` because `not` needs a boolean. Write the parentheses:

```text
not f_count == 3        refused: parses as (not f_count) == 3
not (f_count == 3)      accepted: the negated comparison
```

The same precedence puts `not` above `and`, `or` and `??`: `not a and b` is `(not a) and b`.

Equality is the one operator that answers a `null` directly: `null` compares equal only to `null`, so
`f_reading == null` is true when the record holds an explicit null. An absent member is not null:
that comparison is `UNKNOWN`, so use `present()` or `absent()` for presence. Ordering has no such
answer either: `f_reading > 5` is `UNKNOWN` when the field is blank.

## 8. Operators: one canonical form, familiar spellings

The language has one canonical spelling per operation, and the compiler prints it whenever it writes
an expression back. It also accepts a small set of familiar spellings from Excel, BASIC, Python,
JavaScript and Go; each is parse-time sugar for a node the language already has, so it adds
familiarity without adding a second meaning. The document always holds the canonical form.

| You may write         | The document holds      |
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

A **comparison chain** states one relation per adjacent pair: `a < b <= c > d` is
`(a < b) and (b <= c) and (c > d)`. The middle operand is written once and appears twice in the
tree; every expression is pure and total, so the repetition is unobservable, and `UNKNOWN` and
`DEFERRED` propagate exactly as they do through the explicit `and`. `in` does not chain: `x in
ys in zs` is a syntax error, because a chained membership test states nothing.

`%` and `//` bind with `*` and are **Python's floor pair**, not C's truncating pair: `//` rounds
toward negative infinity and `%` carries the divisor's sign. Division itself is true division, so
`7 / 2` is `3.5`.

```text
-7 // 2     -4
-7 % 2      1
7 % -2      -1
```

The identity that binds them is `a == (a // b) * b + a % b`, for every integer pair. A zero
divisor is refused, never answered as `0`.

`/` is a canonical operator, not an alias. It divides two numbers at the language's 34
significant digits with half-even rounding, and two money values of one spelling as a decimal
ratio:

```text
7 / 2                 decimal "3.5"
1 / 3                 34 significant digits, half-even
f_spend / f_budget    the decimal ratio when both are money of one currency and scale
```

`money / number` keeps the money domain at the amount's declared scale, and `money / money` of one
spelling is the plain decimal ratio; `number / money` is refused because it names no unit. A
stated scale is a composition: `round(a / b, places)`, with `money_minor` and `money_from_minor`
when the money amount is the value being rounded. A zero divisor is
`INVALID_CONSTANT_EXPRESSION` when it is a literal and `ENGINE_ERROR` when it arrives in the
record. An expression holds no comment: `#` and `/* … */` are refused, because an expression is
stored as an AST and a note would disappear at the first rewrite. Put the note in the field's or
rule's `descriptionKey`, in a message in the catalogue, or as a `#` comment in the YAML authoring
file, where `#` is a real comment.

Rounding is a function name, never a string argument: `round(x, places)` is nearest with ties away
from zero, `round_up`, `round_down` and `round_even` name the other policies, and `floor`/`ceil`
go to a whole number. `pow(x, y)` is the power, and `round(pow(decimal "1.05", 3), 2)` is how an
author states a scale.

The set stops there on purpose: an accepted spelling maps one-to-one onto a node the language
already has. `**` and `^` print as `pow(a, b)`, and a ternary `? :` prints as
`if(condition, then, else)`. A method outside the closed table and `\` are refused with the
spelling to write instead.

## 9. Text, validation and casts

Three bounded predicates answer the questions a form asks about text, and each is total: malformed
text is `false`, never an error.

| Predicate     | Accepts                                                                        |
| ------------- | ------------------------------------------------------------------------------ |
| `is_email(s)` | ASCII, at most 254 characters, one `@`, a dot-atom local part, a dotted domain |
| `is_phone(s)` | strict E.164: `+`, then 1 to 15 digits, the first non-zero                     |
| `is_url(s)`   | ASCII `http://` or `https://`, at most 2048 characters, host and optional port |

```axiom
expr: is_phone("+61491570006")
expect: true
```

```axiom
expr: is_phone("0491 570 006")
expect: false
```

`trim(s)` strips leading and trailing ASCII whitespace and leaves every other character alone, so text
with a no-break space in it is not silently rewritten. Use it before comparing text an author typed.

Casts are explicit, and they never guess. `to_decimal` widens a number for decimal arithmetic and
`to_string` renders a scalar as canonical text:

```axiom
expr: to_decimal(4)
expect: "4"
```

Text becomes a number only through `parse_integer` or `parse_decimal`, which answer `null` when the
text does not spell a canonical value. That `null` is the empty value, so `??` supplies the author's
default and a blank field stays `UNKNOWN` rather than becoming the default:

```axiom
expr: parse_integer("42")
expect: 42
```

```axiom
expr: parse_integer("007")
expect: null
```

## 10. Reading a report

`evaluate()` answers one report, and its members are the whole of what a consumer reads. Every one of
them is a member `spec/metaschema/report.v1.json` declares:

| Member                       | What it is                                                                                                           |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `status`                     | The record's overall outcome: `FAIL` when a blocking rule or a gate failed                                           |
| `rules`                      | Every rule result in code-point order of `ruleId`, each with its `status`, `severity`, `evaluateOn` and `messageKey` |
| `gates`                      | Every gate, keyed by the gate rule's `ruleId`; absent when the document declares none                                |
| `screens`                    | Every screen, keyed by the screen rule's `ruleId`, each with its five-state `outcome` and the `reasons` it states    |
| `primaryGateId`              | The gate a caller acts on when it names none: a root scalar equal to a key of `gates`                                |
| `primaryScreenId`            | The same for screens                                                                                                 |
| `diagnostics`                | Every problem code the evaluation recorded                                                                           |
| `lookups`                    | The seven-year provenance of every table resolution                                                                  |
| `access`, `accessVersion`    | The access projection this evaluation rendered, and the overlay version it came from                                 |
| `behaviorHash`, `reportHash` | The artifact's identity and this report's identity                                                                   |

There is no singular `gate` or `screen` member and no `reportVersion`: a gate's identity is its key,
so no second field can disagree with it. A gate's status is not stored either, because it is the
status of the rule that owns it: read the `status` of the `rules` entry whose `ruleId` is
`primaryGateId`, or `report.gates[id]` to know the gate is in force at all.

`rules` is a list, not a record, and it holds one result per row for an `item`-scoped rule: several
entries can share a `ruleId`, each carrying the `rowKey` of the row it decided. The rule's own verdict
is the fold of its rows, `FAIL` over `UNKNOWN` over `DEFERRED` over `PASS`, which is what `rule_ok`
reads. The report's `status` instead classifies each row result: a `visible`, `required` or `enabled`
`FAIL` states a branch and blocks nothing, while an `UNKNOWN` or `DEFERRED` still counts
(`RULES-1.1.5`, `RULES-2.1.15`).

The block below declares one gate and one screen and states what the report must say about them. The
record fails the rule the gate folds, so the gate fails with it, and the screen refers the record to a
person instead of failing it outright.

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

Read the report bottom-up. The diagnostic usually names the cause and the rule outcomes are the
consequences. A gate that reported `UNKNOWN` carries `UNDETERMINED` when it folded a rule whose input
was never captured, and `STALE_DATA` when a table it read could not resolve; a gate that reported
`DEFERRED` carries `DEFERRED_SERVER_CHECK`; and an `ACCESS_DENIED` explains a value the device was not
allowed to read. `explain()` adds the derivation the report itself does not carry: the fields each
rule read and the rules a gate folded.

## 11. Locales and catalogues

A message is a key, and the catalogue stores one entry per declared locale. A host asks in its own
spelling — `pt-BR`, `en-AU`, `zh-Hant-TW` — and `resolveSchemaLocale` answers with a key the catalogue
actually has. A catalogue that holds one locale answers it whatever was asked, and says `single`:
there is nothing to choose between, and no step below runs. Otherwise the answer comes from four
steps and no others:

1. **An exact declared key**, compared case-insensitively because a host spells a tag its own way.
   The answer is always the declared spelling, so a caller that forwards it cannot miss.
2. **Truncation within the declared set.** `zh-Hant-TW` reaches the declared `zh-Hant`, then `zh`;
   `en-AU` reaches `en`. A tag whose ancestor is not declared never picks a sibling region:
   `en-AU` against `["en-US", "fr-FR"]` does not answer `en-US`, because the author never wrote
   that text for that reader. It answers the document's default, which is step 4.
3. **The likely script CLDR names.** A host often sends a region rather than a script, so the
   engine reads the region where CLDR says it determines one: `zh-CN` and `zh-SG` reach `zh-Hans`,
   `zh-TW`, `zh-HK` and `zh-MO` reach `zh-Hant`, and a bare `zh` reaches the one script the
   document declares — or the script its `defaultLocale` names when the document declares both.
   The table is closed and vendored with the runtime, and the step never invents a region or a
   script the request did not state: `pt-BR` does not become `pt-PT`.
4. **The document's `defaultLocale`**, when the request names nothing the set carries. A strict
   caller passes `{ strict: true }` and gets `unsupported_tag` instead of text written for another
   reader. `strict` refuses _this substitution_ and nothing else: a one-locale catalogue substitutes
   nothing, so it answers `single` to a strict caller too.

The resolution names what it answered with, so a renderer can say so: `exact`, `prefix`, `likely`,
`default`, or `single`. It refuses with `no_catalogue` when the artifact carries no locale at all, and with
`invalid_tag` when the request is not a locale tag — a refusal that precedes every step, so even a
one-locale catalogue refuses a tag no entry could ever be filed under.

The resolved key reads one entry: `messages[messageKey][locale]`. The compiler refuses a document
that declares `locales` without stating every one of them for every message, so a resolved key always
has text behind it.

Import each door rather than the whole package, so a host carries only what it needs:

| Import                                       | What it carries                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------- |
| `@azx-pbc/axiom-runtime`                     | the rule engine, evaluation and locale selection; no catalogue                  |
| `@azx-pbc/axiom-runtime/messages`            | the message renderer and the plural cardinals the artifact was compiled against |
| `@azx-pbc/axiom-runtime/messages/categories` | the CLDR cardinal categories, selected without `Intl`                           |
| `@azx-pbc/axiom-runtime/docs`                | the built-in reference registry and doc-example parser/evaluator                |

A rule-only host imports the package root and never `./messages`, so it carries no CLDR registry and
no renderer. A device that renders text imports `./messages` and gets the same plural answer on
every host, because the cardinals come from the vendored registry rather than the device's `Intl`.

## 12. Computed values

A `compute` rule is the sole authority for its target. The value the author typed into that field is
not an input to the decision: the report states the computed value, and the submission carries it, so
a record re-evaluated today cannot disagree with the value it was signed with.

When a computed value's inputs are undetermined, it produces no value and says so. It never writes
`0`, and it never keeps whatever was in the field before: `UNKNOWN` propagates through the report and
the submission omits the target, which is what makes “this total is not known yet” distinguishable
from “this total is zero”.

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

The record above arrived with `f_total` saying `999`. The submission carries `15`, the value the
rule computed, because a stored total is not evidence about the lines it once summed.

A record with one line missing shows the other half of the rule. The computed value is `UNKNOWN`, the
report says so, and the submission omits the target rather than carrying either the stored `999` or a
`0` that would read as a total:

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

The [computed fields page](../authoring/computed-fields.md) walks through a line total, a server
reference and an overridable default as authoring tasks.

## 13. Writing test cases

Every rule can carry test cases. Publishing needs one case on each branch the rule's expression can
take. For a `validate`, `required`, `visible` or `enabled` rule, a literal-boolean expression fixes
its outcome and only that branch needs a case; every other rule needs one firing and one non-firing
case. For a validation that means one case expected to `FAIL` and one expected not to. A `required`,
`visible` or `enabled` rule whose expression is the literal `true` can only pass, so one case
stating it fired is the whole requirement — no record can state the branch it cannot take. A test
case declares its input values, optionally the context it needs, optionally which fields are
withheld from the device, and the expected result.

Write the cases for the boundary, not for the happy path: the smallest failing value, the largest
passing value, and what happens when the reading is missing. A rule whose missing-value behaviour is
untested is a rule whose offline behaviour is unknown.

## 14. Authoring rules that survive

- Prefer `present()` / `absent()` over comparing against `null`; they read presence, not value.
- A blank reading is `UNKNOWN`, not `false`: arithmetic and ordering on it stay undecided, so a
  negated safety check cannot pass because a field was left empty.
- Never write `x ?? 0` for a reading. It is correct for an optional quantity the author may leave
  empty, and wrong for a safety measurement, which must stay `UNKNOWN` when missing.
- Prefer one visible rule over a hidden field. `visible` fails visible on `UNKNOWN`, deliberately.
- Do not build safety shutoffs that default to enabled. `enabled` is fail-disabled in v1 by design.
- Keep a rule about one thing. A rule that combines two requirements gives the author one message for
  two problems.

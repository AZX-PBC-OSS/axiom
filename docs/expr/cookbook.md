# Axiom Expr cookbook

Practical rule patterns and common pitfalls to avoid when writing offline-capable, auditable forms.

## Empty lists, missing lists, and the difference

An empty list `[]` is a known fact. An absent list, a `null` list, and a withheld list are not
empty lists and do not default to zero. Aggregates over `[]` return their mathematical identity
where one exists; aggregates over missing lists return `UNKNOWN`.

| Expression             | Result     | Reason                                          |
| ---------------------- | ---------- | ----------------------------------------------- |
| `sum([])`              | `0`        | Sum of zero numeric items is `0`                |
| `sum(<absent list>)`   | `UNKNOWN`  | List was never provided                         |
| `sum(<redacted list>)` | `DEFERRED` | List exists on the server, withheld from client |
| `sum([])` over money   | `UNKNOWN`  | Empty list specifies no currency                |
| `min([])`, `max([])`   | `UNKNOWN`  | Empty list has no minimum or maximum            |
| `all([])`              | `PASS`     | Vacuously true                                  |
| `any([])`              | `FAIL`     | Vacuously false                                 |

An empty numeric list sums to `0`:

```axiom
expr: sum([])
expect: "0"
```

When you genuinely want to treat an absent list as empty, write `xs ?? []` explicitly. Avoid `?? 0`
on measurements (see the next section).

To require a minimum or maximum number of array items, use `minItems` and `maxItems` directly on
the array field declaration. Those bounds treat an omitted array as zero items and block submission
immediately, whereas a validation rule like `len(f_items ?? []) > 0` is extra boilerplate and can
diverge on untouched forms. Keep `?? []` for expressions where "absent equals empty" is actually
what you mean.

## Anti-pattern: `?? 0` on a reading

The `??` operator coalesces explicit `null` and absent values only. It leaves `UNKNOWN` and
`DEFERRED` untouched:

```axiom
expr: UNKNOWN ?? 0
expect: UNKNOWN
```

Specifically, `??` replaces only `null` and absent fields. Values like `false`, `0`, and `""` are
preserved as-is:

```axiom
expr: null ?? "none"
expect: "none"
```

Never wrap a safety measurement in `?? 0`. If the field is omitted, `?? 0` turns the missing
measurement into `0`, which silently passes a `< 5` limit check! Only use `?? 0` for optional
quantities where blank legitimately means zero.

In the example below, `f_reading` is omitted, yet `(f_reading ?? 0) < decimal "5"` passes:

```axiom-schema
{
  "schema": {
    "schemaId": "s_coalesce_antipattern",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [{ "fieldId": "f_reading", "primitive": "decimal", "control": "decimal" }],
    "messages": { "validate.limit": { "en": "The reading is at or over the limit." } },
    "rules": [
      {
        "ruleId": "r_limit",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_reading",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.limit",
        "expr": "(f_reading ?? 0) < decimal \"5\""
      }
    ]
  },
  "input": { "values": {} },
  "env": { "tier": "server" },
  "expect": { "status": "PASS", "rules": { "r_limit": "PASS" } }
}
```

Removing `?? 0` fixes the bug: the check evaluates to `UNKNOWN` when `f_reading` is omitted:

```axiom-schema
{
  "schema": {
    "schemaId": "s_coalesce_correction",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [{ "fieldId": "f_reading", "primitive": "decimal", "control": "decimal" }],
    "messages": { "validate.limit": { "en": "The reading is at or over the limit." } },
    "rules": [
      {
        "ruleId": "r_limit",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_reading",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.limit",
        "expr": "f_reading < decimal \"5\""
      }
    ]
  },
  "input": { "values": {} },
  "env": { "tier": "server" },
  "expect": { "status": "UNKNOWN", "rules": { "r_limit": "UNKNOWN" } }
}
```

With the corrected rule, `r_limit` and the overall report stay `UNKNOWN` until a reading is
recorded. Any close-out gate that depends on `r_limit` will block with `UNDETERMINED`, alerting the
user to the missing reading instead of silently passing.

## Validating email, phone and URL

Use the built-in contact predicates inside `validate` rules. All three run in bounded linear time
and return `false` on invalid input without throwing errors:

```text
validate (email):   is_email(f_email)
validate (phone):   is_phone(f_phone)
validate (website): is_url(f_website)
```

`is_phone` enforces strict E.164 format, so format user input in your UI control before storing:

```axiom
expr: is_phone("+61491570006")
expect: true
```

```axiom
expr: is_phone("0491 570 006")
expect: false
```

For optional contact fields, allow omitted values explicitly so blank fields do not trigger format
errors (and use `required` separately when the field is mandatory):

```text
validate (email): not present(f_email) or is_email(f_email)
```

## Casting text to a number

When numeric data arrives as text (such as a combobox code or scanned barcode), parse it with
`parse_integer` or `parse_decimal`. Both return `null` when the text is not in canonical numeric
format, letting you pair them with `??` for a clean fallback:

```axiom
expr: parse_integer("007")
expect: null
```

```axiom
expr: parse_integer("42")
expect: 42
```

`parse_decimal` likewise returns `null` for non-canonical strings such as `"1.50"` instead of
silently normalising them. Because invalid text produces `null` instead of `ENGINE_ERROR`, typos
are handled cleanly, while a completely absent field remains `UNKNOWN` (and is untouched by `??`).

## Conditional requiredness, visibility, enablement

Three standard rule patterns control whether a field is required, visible, or editable:

```text
required:  money_minor(measured_amount) > 0
visible:   category == "REPORTABLE" or present(context.prior_record)
enabled:   is_relevant(closed_at)
```

By design, `visible` fails open (visible) on `UNKNOWN`, while `enabled` fails closed (disabled) on
`UNKNOWN`. Uncertainty never hides a field the user might need to fill out, and never leaves a
restricted control editable.

## Computed values and overridable defaults

Computed fields are derived on every evaluation. When an input is missing, a `compute` rule returns
`UNKNOWN` and omits the target field from the submission instead of writing `0`:

```text
compute:          sum(line in f_lines: line.points)
defaultCompute:   if(present(f_line_code), 1, 0)
```

`defaultCompute` calculates a starting value that users can override. The override is stored in a
declared companion field, survives reloads and offline sync, and stays intact across subsequent
recomputations.

## Aggregates over a list of rows

Use named loop variables to keep nested list comprehensions easy to read:

```text
all(line in f_lines: any(photo in line.photos: "BEFORE" in photo.tags))
sum(line in f_lines: if(line.approved == true, line.amount_minor, 0))
```

In the second expression, `if` evaluates lazily so unapproved rows contribute `0` without touching
their amounts.

## Money

Add and subtract matching money values directly with `+` and `-`. When you need bare numeric
arithmetic, convert to minor units and convert back with an explicit rounding mode:

```text
money_from_minor(money_minor(subtotal) + money_minor(tax), "AUD", 2, "half_up")
```

### Line totals and a grand total

Multiplying a quantity by a money unit price (`f_qty * f_unit_price`) produces money at the price's
scale. When you want to defer rounding until after summing all lines, accumulate in minor units and
convert back once at the end:

```text
money_from_minor(
  sum(r in f_items: money_minor(r.f_item_price) * to_decimal(r.f_item_qty)),
  "AUD", 2, "half_up")
```

Here is the final conversion step executed directly:

```axiom
expr: money_from_minor(sum([decimal "700", decimal "425"]), "AUD", 2, "half_up")
expect: {"minor": "1125", "currency": "AUD", "scale": 2}
```

Rounding once at the end avoids drift between line-by-line rounded totals and the grand total. Also
remember to multiply price by quantity per row before summing, since different rows have different
quantities.

Choose `half_up` for standard commercial rounding or `half_even` when summing long series to avoid
upward rounding bias.

`sum` also sums lists of money values directly when every item shares the same currency and scale.
Mixing currencies produces `ENGINE_ERROR`:

```text
expr: sum([money { "minor": "1050", "currency": "AUD", "scale": 2 }, money { "minor": "250", "currency": "AUD", "scale": 2 }])
expect: {"minor": "1300", "currency": "AUD", "scale": 2}
```

```text
expr: sum([money { "minor": "100", "currency": "AUD", "scale": 2 }, money { "minor": "100", "currency": "NZD", "scale": 2 }])
expect: error(ENGINE_ERROR)
```

Check `money_currency` and `money_scale` before combining amounts from separate sources.

## Percentages and basis points

Numeric division `/` returns a decimal with 34 significant digits (half-even rounding). Dividing
`money / number` keeps the currency and declared scale (rounded half-up), while `money / money` of
matching currency and scale returns a plain decimal ratio. For basis-point calculations or explicit
rounding steps, combine `money_minor` and `round`:

```text
round(money_minor(subtotal) * tax_bps / 10000, 2)
round(1 / 0, 2)
```

Dividing by zero always raises `ENGINE_ERROR`:

```axiom
expr: round(1 / 0, 2)
expect: error(ENGINE_ERROR)
```

## Dates

`add_months` clamps to the end of the target month, and `days_between` returns whole days truncated
toward zero:

```text
add_months(f_record_date, 12) >= f_review_due
days_between(f_record_date, f_due_date) <= 30
```

Always compare against a date field or `context.record_date` instead of wall-clock time so archived
submissions replay identically years later.

## Writing a rule inside JSON

Because schema JSON strings require escaping double quotes (`\"`), Expr accepts single-quoted
string literals as an equivalent shorthand:

```text
"expr": "'other' in f_pet_kinds"
```

This compiles to the exact same AST as `"\"other\" in f_pet_kinds"`. When the compiler prints
canonical expressions back out, it always uses double quotes (`"other" in f_pet_kinds`).

## Tables

Dataset tables come in three kinds: `set` (membership checks), `lookup` (key-to-record lookup), and
`decision_table` (rule rows returning outcomes or collected outputs):

```text
in_set(t_categories, f_category)
lookup(t_price, [f_region, f_grade], f_record_date)
sum(r in decide_keys(t_scorecard, [f_kind], f_record_date): r.points)
```

`data`-bound tables take an as-of date (`f_record_date` or `context.record_date`), while
`behavior`-bound tables forbid dates so safety thresholds stay tied to the schema version instead of
shifting with data table updates.

## Gates and screens

A `gate` combines multiple rule checks into an overall readiness verdict while reporting each item
individually:

```text
expr:     no_blocking("validate") and present(f_signature)
items:    rule_ok("r_signature_required"), rule_ok("r_validate_amount")
```

A `screen` returns a five-state decision, using `SCREEN_REFER` to route edge cases to human review:

```text
expr:       money_minor(f_amount) >= 1000
referWhen:  present(context.match) and context.match.flagged == true
```

## Server-tier rules

Put historical lookups, cross-record checks, and confidential rules behind `evaluateOn: "server"`:

```text
evaluateOn: server
expr:       count_where(p in context.prior_record.visits: p.closed == true) > 1
```

On the client, this evaluates to `DEFERRED` without blocking the user. On the server, the exact
same expression executes and enforces the check before the submission is accepted.

## Hiding a field, and what the submission carries

A `visible` rule controls whether a field is shown, while `onHide` controls what happens to any
value already entered when the field becomes hidden:

| `onHide`             | Live form draft | Submission projection |
| -------------------- | --------------- | --------------------- |
| `preserve` (default) | Keeps the value | Includes the value    |
| `exclude`            | Keeps the value | Omits the value       |

`exclude` affects only the exported submission projection. The user's input stays in the live draft
so toggling visibility back on restores what they typed without data loss. You can set `onHide` per
field or as a document-wide default.

In this example, `f_has_pet` is `false`, so `f_pet_name` is hidden and omitted from the submission.
The `visible` rule reports `FAIL` (meaning hidden), which does not block the record, so overall
`status` is `PASS` (`RULES-1.1.5`):

```axiom-schema
{
  "schema": {
    "schemaId": "s_onhide_example",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_has_pet", "primitive": "boolean", "control": "switch" },
      { "fieldId": "f_pet_name", "primitive": "string", "control": "text", "onHide": "exclude" }
    ],
    "rules": [
      {
        "ruleId": "r_show_pet_name",
        "kind": "visible",
        "scope": "field",
        "fieldId": "f_pet_name",
        "evaluateOn": "client",
        "expr": "f_has_pet == true"
      }
    ]
  },
  "input": { "values": { "f_has_pet": false, "f_pet_name": "Tibbles" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS", "rules": { "r_show_pet_name": "FAIL" }, "submission": { "f_has_pet": false } }
}
```

Fields covered by a signature cannot be excluded on hide; attempting to export a submission that
drops a signed field fails with `SIGNATURE_COVER_EXCLUDED`.

## Several gates and a screen

A schema can declare multiple gates, designate one as `primaryGateId`, and compose higher-level
gates out of lower-level gates using `rule_ok()`. Below, `r_gate_close` depends on `r_gate_value`,
while `r_screen_review` routes large amounts to manual review:

```axiom-schema
{
  "schema": {
    "schemaId": "s_multigate_example",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_gate_close",
    "primaryScreenId": "r_screen_review",
    "fields": [{ "fieldId": "f_amount", "primitive": "decimal", "control": "decimal" }],
    "messages": {
      "validate.positive": { "en": "The amount must be greater than zero." },
      "gate.value": { "en": "The value check did not pass." },
      "gate.closeout": { "en": "The record is not ready to close." },
      "screen.review": { "en": "A large amount needs review." },
      "screen.reason.large": { "en": "The amount is over the review threshold." }
    },
    "rules": [
      {
        "ruleId": "r_amount_positive",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_amount",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.positive",
        "expr": "f_amount > decimal \"0\""
      },
      {
        "ruleId": "r_gate_value",
        "kind": "gate",
        "scope": "record",
        "evaluateOn": "client",
        "severity": "block",
        "messageKey": "gate.value",
        "expr": "true",
        "gate": {
          "hard": true,
          "items": [
            { "itemId": "g_amount", "messageKey": "gate.value", "expr": "rule_ok(\"r_amount_positive\")" }
          ]
        }
      },
      {
        "ruleId": "r_gate_close",
        "kind": "gate",
        "scope": "record",
        "evaluateOn": "client",
        "severity": "block",
        "messageKey": "gate.closeout",
        "expr": "true",
        "gate": {
          "hard": true,
          "items": [
            { "itemId": "g_value", "messageKey": "gate.closeout", "expr": "rule_ok(\"r_gate_value\")" }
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
        "expr": "true",
        "referWhen": "f_amount >= decimal \"1000\"",
        "reasons": [
          {
            "code": "AMOUNT_OVER_THRESHOLD",
            "messageKey": "screen.reason.large",
            "when": "f_amount >= decimal \"1000\""
          }
        ]
      }
    ]
  },
  "input": { "values": { "f_amount": "1500" } },
  "env": { "tier": "server" },
  "expect": {
    "status": "FAIL",
    "gates": { "r_gate_value": "PASS", "r_gate_close": "PASS" },
    "screens": { "r_screen_review": "SCREEN_REFER" }
  }
}
```

Both gates pass while `r_screen_review` returns `SCREEN_REFER` (which sets the screen rule's status
to `FAIL` so your app knows to route the submission for review). You can also disable a gate
conditionally with `activeWhen`; an inactive gate reports `active: false` with no item verdicts and
does not block submission.

## Scales, slots, ranking and the layout grammar

Likert scales, host-sourced timeslots, dynamic ranking lists, wizards, and summary cards are all
declared directly in the schema:

```axiom-schema
{
  "schema": {
    "schemaId": "s_model_example",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_satisfaction",
        "primitive": "integer",
        "control": "likert",
        "options": [
          { "code": 1, "labelKey": "option.satisfaction.one" },
          { "code": 2, "labelKey": "option.satisfaction.two" },
          { "code": 3, "labelKey": "option.satisfaction.three" },
          { "code": 4, "labelKey": "option.satisfaction.four" },
          { "code": 5, "labelKey": "option.satisfaction.five" }
        ]
      },
      { "fieldId": "f_visit_date", "primitive": "date", "control": "date", "annotations": { "sectionId": "sec_summary" } },
      {
        "fieldId": "f_slot",
        "primitive": "timeslot",
        "control": "timeslot",
        "optionSource": { "kind": "host", "sourceId": "s_availability", "dependsOn": ["f_visit_date"] }
      },
      {
        "fieldId": "f_favourites",
        "primitive": "array",
        "control": "tags",
        "items": { "primitive": "string" },
        "rowKey": { "mode": "assigned" }
      },
      {
        "fieldId": "f_ranking",
        "primitive": "array",
        "control": "rank",
        "items": { "primitive": "string" },
        "optionSource": { "kind": "field", "fieldId": "f_favourites" }
      }
    ],
    "rules": [
      {
        "ruleId": "r_ranking_within_favourites",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_ranking",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.ranking",
        "expr": "len(f_ranking) <= len(f_favourites)"
      }
    ],
    "messages": {
      "validate.ranking": { "en": "Rank only what you listed." },
      "option.satisfaction.one": { "en": "Very dissatisfied" },
      "option.satisfaction.two": { "en": "Dissatisfied" },
      "option.satisfaction.three": { "en": "Neither" },
      "option.satisfaction.four": { "en": "Satisfied" },
      "option.satisfaction.five": { "en": "Very satisfied" },
      "section.visit.title": { "en": "Visit" },
      "section.visit.hint": { "en": "Record the visit as it happened." },
      "section.feedback.title": { "en": "Feedback" },
      "group.booking.title": { "en": "Booking" },
      "wizard.title": { "en": "Visit" },
      "step.visit.title": { "en": "What happened" },
      "step.feedback.title": { "en": "How it went" },
      "summary.title": { "en": "Summary" },
      "sop.title": { "en": "Before you start" }
    },
    "layout": [
      { "kind": "heading", "titleKey": "section.visit.title" },
      { "kind": "callout", "tone": "info", "textKey": "section.visit.hint" },
      { "kind": "divider" },
      { "kind": "sop_block", "titleKey": "sop.title" },
      {
        "kind": "wizard",
        "children": [
          {
            "kind": "step",
            "stepId": "step_visit",
            "titleKey": "step.visit.title",
            "children": [
              {
                "kind": "group",
                "titleKey": "group.booking.title",
                "columns": 2,
                "children": [
                  { "kind": "field", "fieldId": "f_visit_date", "colSpan": 1 },
                  { "kind": "field", "fieldId": "f_slot", "colSpan": 1 }
                ]
              }
            ]
          },
          {
            "kind": "step",
            "stepId": "step_feedback",
            "titleKey": "step.feedback.title",
            "children": [
              {
                "kind": "section",
                "titleKey": "section.feedback.title",
                "columns": 1,
                "collapsible": true,
                "defaultExpanded": true,
                "children": [
                  { "kind": "field", "fieldId": "f_satisfaction" },
                  { "kind": "field", "fieldId": "f_favourites" },
                  { "kind": "field", "fieldId": "f_ranking" }
                ]
              }
            ]
          }
        ]
      },
      {
        "kind": "summary_card",
        "sectionId": "sec_summary",
        "titleKey": "summary.title",
        "fields": ["f_visit_date", "f_slot", "f_satisfaction"]
      }
    ]
  },
  "input": {
    "values": {
      "f_visit_date": "2026-03-02",
      "f_satisfaction": 4,
      "f_favourites": ["Brie", "Blue", "Cheddar"],
      "f_ranking": ["Brie", "Cheddar"]
    }
  },
  "env": { "tier": "server" },
  "expect": { "status": "PASS", "submission": {
    "f_visit_date": "2026-03-02",
    "f_satisfaction": 4,
    "f_favourites": ["Brie", "Blue", "Cheddar"],
    "f_ranking": ["Brie", "Cheddar"]
  } }
}
```

Layout is purely presentational and does not change `behaviorHash` or `reportHash`. `visibleWhen`
is permitted on `section`, `callout`, `sop_block`, `summary_card`, and instruction-only `step`
nodes (steps with no `gateId` and no interactive fields). It is rejected on data-bearing steps so a
layout expression cannot accidentally hide a gate or required input.

## Tables, as-of resolution and row member references

Declare datasets in `datasets` by `tableId` and `tableVersion`. Use `in_set` for set membership,
`lookup` for single-row lookups, and `decide_keys` for decision tables. Passing a date pins
data-bound lookups to the table version effective on that date. Inside a comprehension, `$it` (or
your loop variable) references the current row:

```axiom-schema
{
  "schema": {
    "schemaId": "s_tables_example",
    "schemaVersion": 1,
    "exprVersion": 1,
    "datasets": [
      { "tableId": "t_codes", "tableVersion": 1 },
      { "tableId": "t_bands", "tableVersion": 2 }
    ],
    "fields": [
      {
        "fieldId": "f_code",
        "primitive": "string",
        "control": "select",
        "options": [{ "code": "ALPHA", "labelKey": "option.code.alpha" }]
      },
      { "fieldId": "f_points", "primitive": "integer", "control": "integer" }
    ],
    "messages": {
      "validate.code": { "en": "The code is not one this catalogue covers." },
      "validate.points": { "en": "The points are below the band the table states." },
      "option.code.alpha": { "en": "Alpha" }
    },
    "rules": [
      {
        "ruleId": "r_code",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_code",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.code",
        "expr": "in_set(t_codes, f_code, date \"2026-03-01\")"
      },
      {
        "ruleId": "r_points",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_points",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.points",
        "expr": "f_points >= sum(r in decide_keys(t_bands, [f_code], date \"2026-03-01\"): $it.points)"
      }
    ]
  },
  "datasets": [
    {
      "tableId": "t_codes",
      "tableVersion": 1,
      "binding": "data",
      "kind": "set",
      "effectiveFrom": "2026-01-01",
      "effectiveTo": "2027-01-01",
      "values": ["ALPHA", "BETA"]
    },
    {
      "tableId": "t_bands",
      "tableVersion": 2,
      "binding": "data",
      "kind": "decision_table",
      "effectiveFrom": "2026-01-01",
      "effectiveTo": "2027-01-01",
      "hitPolicy": "COLLECT",
      "collectLimit": 10,
      "columns": [
        { "columnId": "code", "primitive": "string", "role": "key" },
        { "columnId": "points", "primitive": "integer", "role": "output" }
      ],
      "rows": [
        { "rowId": "row_alpha", "key": ["ALPHA"], "outcome": "PASS", "output": { "points": 3 } },
        { "rowId": "row_beta", "key": ["BETA"], "outcome": "PASS", "output": { "points": 5 } }
      ]
    }
  ],
  "input": { "values": { "f_code": "ALPHA", "f_points": 3 } },
  "env": { "tier": "server", "recordDate": "2026-03-01" },
  "expect": { "status": "PASS" }
}
```

When an `in_set` call on a `data`-bound table omits an explicit date argument, it uses the
evaluation environment's `recordDate` so past decisions stay replayable. `behavior`-bound tables
take no date because they are pinned to the schema version itself.

## What not to write

| Anti-pattern                                              | Problem                                           | Write instead                                                  |
| --------------------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------- |
| `reading ?? 0`                                            | Turns a missing measurement into a passing value  | `reading` (let missing values stay `UNKNOWN`)                  |
| `sum(line in f_lines: line.amount)` over mixed currencies | Mixed currencies cannot be summed                 | Sum one currency at a time, or project `money_minor` per row   |
| `if(x == null, 0, x)`                                     | Treats `null` as missing and hides blanks as `0`  | `present(x)` / `absent(x)`, then branch                        |
| `today()`, `now()`                                        | Non-deterministic; breaks audit replay            | Read `context.record_date` or a date field                     |
| `f_amount * f_tax` between two money values               | Squared currency has no valid unit                | Divide two money values for a ratio, or multiply by a decimal  |
| `all(f_items)` on an optional list                        | An absent list returns `UNKNOWN`, not `PASS`      | `all(f_items ?? [])` when an absent list should count as empty |
| `enabled` defaulting open                                 | A safety interlock should stay locked when unsure | Let `enabled` fail closed (disabled) on `UNKNOWN`              |

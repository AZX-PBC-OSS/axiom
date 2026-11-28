# Axiom Expr — cookbook

Patterns that come up repeatedly, and the anti-patterns that keep causing incidents. Blocks fenced as
`axiom` follow the executable convention in `README.md` and the build runs every one of them against
the runtime. A snippet shown as `text` states a rule expression with paths, a comprehension or a
lookup, which the two-line notation has no rule scaffolding for, so it is not executed on its own;
where the shape matters, the page also carries an `axiom-schema` block that compiles and evaluates a
whole document around it.

## Empty lists, missing lists, and the difference

`[]` is an empty list. An absent list, a `null` list and a withheld list are not an empty list, and
none of them is zero. An aggregate over an empty list has a defined identity; an aggregate over a
missing list does not.

| Expression             | Result     | Why                                         |
| ---------------------- | ---------- | ------------------------------------------- |
| `sum([])`              | `0`        | An empty numeric total is zero              |
| `sum(<absent list>)`   | `UNKNOWN`  | Nothing was recorded _and_ nothing was read |
| `sum(<redacted list>)` | `DEFERRED` | The list exists; the server holds it        |
| `sum([])` over money   | `UNKNOWN`  | Money names no currency to sum into         |
| `min([])`, `max([])`   | `UNKNOWN`  | There is no extremum of nothing             |
| `all([])`              | `PASS`     | Vacuously true                              |
| `any([])`              | `FAIL`     | Vacuously false                             |

An empty list is a fact; a missing list is an absence of facts:

```axiom
expr: sum([])
expect: "0"
```

If you _mean_ "none recorded", say so explicitly with `xs ?? []`. Do not reach for `?? 0` on a
measurement (see the anti-patterns below).

A list that needs a minimum or maximum number of entries is a **field declaration**, not a rule:
`minItems: 1` (or `maxItems: n`) on the array field. The count is a decided fact — an absent array
counts as zero entries — so it blocks where `len(f_items ?? []) > 0` would be `UNKNOWN` on the
untouched form and fail open. Keep `?? []` for the expressions that genuinely mean "treat absent as
empty"; do not use it to state a shape.

## Anti-pattern: `?? 0` on a reading

`??` coalesces an explicit `null` or an absent value. It does not touch `UNKNOWN` or `DEFERRED`, and
this is the whole point:

```axiom
expr: UNKNOWN ?? 0
expect: UNKNOWN
```

`null` and an absent reading are the two states `??` replaces, and it replaces only those: `false`,
`0` and `""` are answers an author wrote on purpose.

```axiom
expr: null ?? "none"
expect: "none"
```

A missing safety measurement must never become `0`, because `0` passes a "less than limit" check that a
missing reading has not earned. Use `?? 0` only for a quantity where "none" is the honest reading, such
as an optional count the author may leave blank.

A whole document shows what the substitution costs. The record below never captured `f_reading`, and
the rule that reads it with `?? 0` passes:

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

The same record without the substitution cannot pass a check it never ran, which is the reading the
author intended:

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

The second document is the one to write. Its `validate` rule is `UNKNOWN`, so the record's status is
`UNKNOWN` until the reading is captured; a gate folding that rule blocks with the `UNDETERMINED`
diagnostic, so the author sees a missing input rather than a silent pass.

## Validating email, phone and URL

A `validate` rule for a contact field is one predicate. Each is total: malformed text fails the rule,
it never raises an error, and each has a fixed bound so a hostile value cannot cost more than a linear
scan.

```text
validate (email):   is_email(f_email)
validate (phone):   is_phone(f_phone)
validate (website): is_url(f_website)
```

The phone predicate is strict E.164, so the control formats what the user types and the stored value
has one spelling:

```axiom
expr: is_phone("+61491570006")
expect: true
```

```axiom
expr: is_phone("0491 570 006")
expect: false
```

A blank optional field is not a validation failure to fake: when the field is optional the rule should
allow it explicitly, and when it is mandatory the `required` rule is the one that says so.

```text
validate (email): not present(f_email) or is_email(f_email)
```

## Casting text to a number

A value that arrives as text — a combobox code, a scanned label — becomes an integer only through
`parse_integer`, which answers `null` when the text does not spell a canonical integer. Pair it with
`??` so a failed parse has the default the author intends:

```axiom
expr: parse_integer("007")
expect: null
```

```axiom
expr: parse_integer("42")
expect: 42
```

`parse_decimal` works the same way and refuses a non-canonical spelling such as `1.50` rather than
normalising it. Neither raises on bad input, so a typo is an ordinary `null` and not a report full of
`ENGINE_ERROR`. A blank field is a different state: it is `UNKNOWN`, which `??` does not replace, so
the default applies to text the user typed and never to a reading the device does not hold.

## Conditional requiredness, visibility, enablement

Three related shapes — a switch that decides whether a field must be filled, whether it is shown, and
whether it can be used:

```text
required:  money_minor(measured_amount) > 0
visible:   category == "REPORTABLE" or present(context.prior_record)
enabled:   is_relevant(closed_at)
```

A `visible` rule fails visible and an `enabled` rule fails disabled. That asymmetry is deliberate:
uncertainty must not hide a field, and uncertainty must not leave a control usable.

## Computed values and overridable defaults

A computed value is not a stored value. When its inputs are undetermined it produces no value and says
so in the report; it never writes `0` in place of an answer.

```text
compute:          sum(line in f_lines: line.points)
defaultCompute:   if(present(f_line_code), 1, 0)
```

`defaultCompute` writes an overridable default. The user's override lives in the companion field the
rule declares, survives hydrate and sync, and is never clobbered by a later recompute.

## Aggregates over a list of rows

Named binders keep nested comprehensions readable:

```text
all(line in f_lines: any(photo in line.photos: "BEFORE" in photo.tags))
sum(line in f_lines: if(line.approved == true, line.amount_minor, 0))
```

The second example is the pattern for "sum of the approved lines": `if` is lazy, so the unapproved
branch contributes a literal zero rather than an accidental sum of everything.

## Money

Add and subtract money with `+` and `-`; convert only when you need a number, and convert back with
an explicit rounding mode:

```text
money_from_minor(money_minor(subtotal) + money_minor(tax), "AUD", 2, "half_up")
```

### Line totals and a grand total

A quantity is a number and a unit price is money, so `f_qty * f_unit_price` is already money at the
price's scale. The minor-unit form below states the same arithmetic with the scale explicit, which is
what an author reaches for when the rounding has to happen once at the end:

```text
money_from_minor(
  sum(r in f_items: money_minor(r.f_item_price) * to_decimal(r.f_item_qty)),
  "AUD", 2, "half_up")
```

The conversion step, which the build executes. The multiplication above produces the minor units this sum consumes:

```axiom
expr: money_from_minor(sum([decimal "700", decimal "425"]), "AUD", 2, "half_up")
expect: {"minor": "1125", "currency": "AUD", "scale": 2}
```

Convert once, at the end: rounding each line first and summing the rounded lines can disagree with
the rounded sum. Do not add the unit prices and multiply afterwards, because lines with different
quantities then total the wrong amount.

Rounding is always explicit and always a stated mode. `half_up` is the common commercial default;
`half_even` is the right choice when a long series of roundings must not accumulate a bias.

`sum` sums a list without leaving the money domain. Every value must share one currency and one
scale, and a mixed list is one loud engine error rather than a total in an unstated currency:

```text
expr: sum([money { "minor": "1050", "currency": "AUD", "scale": 2 }, money { "minor": "250", "currency": "AUD", "scale": 2 }])
expect: {"minor": "1300", "currency": "AUD", "scale": 2}
```

```text
expr: sum([money { "minor": "100", "currency": "AUD", "scale": 2 }, money { "minor": "100", "currency": "NZD", "scale": 2 }])
expect: error(ENGINE_ERROR)
```

Read `money_currency` and `money_scale` before combining amounts from different sources; two money
values only add when both match.

## Percentages and basis points

Numeric division is `/`, and it answers a decimal at 34 significant digits with half-even
rounding. Compose `round(a / b, places)` when that scale is part of the rule's meaning:
money is divided through its minor units, never as an amount:

```text
round(money_minor(subtotal) * tax_bps / 10000, 2)
round(money_minor(subtotal) * tax_bps / 10000, 2)
round(1 / 0, 2)
```

A zero divisor is an error, not a zero result, and the example runs:

```axiom
expr: round(1 / 0, 2)
expect: error(ENGINE_ERROR)
```

## Dates

Month arithmetic clamps to the end of the target month, and distance is truncated toward zero:

```text
add_months(f_record_date, 12) >= f_review_due
days_between(f_record_date, f_due_date) <= 30
```

Use the record date, never a clock. A rule that reads a clock cannot be replayed, and replay is what
makes a seven-year-old decision auditable.

## Writing a rule inside JSON

A document stores every expression as JSON text, so a double-quoted literal has to be escaped and
reads as noise. Expr accepts a single-quoted string as an alternative spelling with exactly the same
value, which is what to use in a document:

```text
"expr": "'other' in f_pet_kinds"
```

That is the same expression as `"\"other\" in f_pet_kinds"`, and it compiles to the same artifact.
The compiler's own printing always uses double quotes, so the canonical form of either spelling is
`"other" in f_pet_kinds`.

## Tables

A `set` table answers membership. A `lookup` table maps a key to a record. A decision table answers a
question with an outcome and, under a collection policy, an ordered list of rows.

```text
in_set(t_categories, f_category)
lookup(t_price, [f_region, f_grade], f_record_date)
sum(r in decide_keys(t_scorecard, [f_kind], f_record_date): r.points)
```

A `data`-bound table takes the record date; a `behavior`-bound table forbids it, because a safety
threshold must not move because a price list was revised. If you find yourself tempted to pass a date
to a safety table, the table is declared with the wrong binding.

## Gates and screens

A gate composes items, and reports every one of them:

```text
expr:     no_blocking("validate") and present(f_signature)
items:    rule_ok("r_signature_required"), rule_ok("r_validate_amount")
```

A screen answers a five-state decision, and `SCREEN_REFER` is how it says "needs a human":

```text
expr:       money_minor(f_amount) >= 1000
referWhen:  present(context.match) and context.match.flagged == true
```

## Server-tier rules

Put history, cross-record checks and anything the device cannot hold behind `evaluateOn: 'server'`:

```text
evaluateOn: server
expr:       count_where(p in context.prior_record.visits: p.closed == true) > 1
```

On the device this is `DEFERRED` and does not block the author. On the server it is enforced with the
same expression. A deferral is not an exemption, and the submission is not final until the server has
evaluated it.

## Hiding a field, and what the submission carries

A `visible` rule decides whether the author sees a field. `onHide` decides what happens to the value
the field captured while it was visible:

| `onHide`             | The live draft  | The submission projection |
| -------------------- | --------------- | ------------------------- |
| `preserve` (default) | keeps the value | carries it                |
| `exclude`            | keeps the value | drops it                  |

`exclude` is a projection rule, not a deletion. Nothing is destroyed during the session, so an author
who reverses the branch sees what they typed; the exported record simply does not carry a value that
was not applicable. A field may state the policy itself, and the document states it for every field
that does not.

The record below has no pet, so the cat's name is not applicable, and the projection carries only what
was asked. The `visible` rule still reports `FAIL` — the field is hidden — and that branch blocks
nothing, so the report itself is `PASS` (`RULES-1.1.5`):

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

A field a signature covers cannot be excluded: the submission refuses rather than exporting a signature
for a value it does not carry, which is the `SIGNATURE_COVER_EXCLUDED` refusal.

## Several gates and a screen

A gate is a rule whose verdict composes items. Because a `gateId` is a `ruleId`, a document declares
as many gates as its process needs, designates one as `primaryGateId`, and composes a gate out of
another with `rule_ok`. The two gates below are a value gate and the close-out gate that folds it:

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

Both gates pass and the record still needs a person, which is exactly why the screen is not a gate: a
referral is not a refusal, and `SCREEN_REFER` folds to `FAIL` in the rule status without ever being a
hard block. A gate can also be switched off with `activeWhen`; the report then states `active: false`
with no item verdicts, and the gate does not block.

## Scales, slots, ranking and the layout grammar

A Likert scale, a booking slot and a drag-to-rank list are declarations, not code. Each is a field
with a primitive, a control and the option domain that control draws from:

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

The layout is chrome: it places fields, never decides anything. Editing it cannot change `behaviorHash`
or `reportHash`. `visibleWhen` is the one presentation condition, and the grammar keeps it away from
data: the compiler admits it only on a `callout`, a `sop_block`, a `summary_card` and a `step` that
carries no `gateId` and places no interactive field, and refuses it on every other node, so a
presentation condition can never hide a field or a gate.

## Tables, as-of resolution and row member references

A table is declared in the document by name and version, shipped as a dataset, and resolved by the
host's store. `in_set` answers membership, `decide` and `decide_keys` answer with rows, and a date
passed to either is the record date that resolution pins. `$it` names the current row inside a binder,
so a member is read rather than a whole record.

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

An `in_set` that names no date of its own resolves against the host's `recordDate`, which is what makes
the result replayable: the resolution is pinned to a date, and a table revision after it cannot change
what a decision taken that day meant. A `behavior`-bound table takes no date at all, because a safety
threshold must not move when a price list is revised.

## What not to write

| Anti-pattern                                              | Why it is wrong                                   | Write instead                                                   |
| --------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------- |
| `reading ?? 0`                                            | Turns a missing measurement into a passing value  | `reading` and let the outcome be `UNKNOWN`                      |
| `sum(line in f_lines: line.amount)` over mixed currencies | A total of mixed currencies is not a number       | sum one currency at a time, or project `money_minor` per row    |
| `if(x == null, 0, x)`                                     | `null` is not "missing", and `0` hides a reading  | `present(x)` / `absent(x)`, then decide                         |
| `today()`, `now()`                                        | No clock exists; results would not replay         | the host-supplied record date                                   |
| `f_amount * f_tax` between two money values               | A money × money product names a squared currency  | divide two money values for a ratio, or scale money by a number |
| `all(f_items)` on an optional list                        | An absent list is not an empty list               | `all(f_items ?? [])` if empty is intended                       |
| `enabled` defaulting open                                 | A safety shutoff that fails open is not a shutoff | let it fail disabled                                            |

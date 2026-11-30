# Expr for spreadsheet authors

You already know the shape of the rules you write most. This page takes the five most common ones,
shows the spreadsheet formula you reach for first, shows the Expr v1 equivalent, and lists the
compiler diagnostics raised by common spreadsheet habits.

Two habits explain most of the friction:

- **There is no formula marker and no leading `=`.** An expression is the expression.
- **Names are case-sensitive.** `IF`, `SUM` and `TRUE` are not `if`, `sum` and `true`.

A spreadsheet cell computes a display value. An expression is one of four outcomes — `PASS`, `FAIL`,
`UNKNOWN` or `DEFERRED` — and a spread of cells is a list you have to name before you can read it.

## 1. A field required only when another field says so

The spreadsheet reflex is a validation formula that returns `FALSE` when the value is missing:

```text
=IF(f_repair="yes", f_cost>0, TRUE)
```

In Expr a `required` rule does not test presence at all. **Its expression is the condition under
which the field is required**, and the engine decides presence itself. The whole rule is:

```text
kind:     required
field:    f_cost
expr:     f_repair == "yes"
```

When the condition passes, the field is required; an absent or `null` value is missing, and every
other value — including `""`, `0` and `false` — satisfies it. A gate asks whether the requirement was
met with `required_in`, naming the layout step that places the field.

The condition fired and the cost is missing, so the gate blocks:

```axiom-schema
{
  "schema": {
    "schemaId": "s_required_fired_missing",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_gate",
    "fields": [
      { "fieldId": "f_repair", "primitive": "string", "control": "text" },
      { "fieldId": "f_cost", "primitive": "money", "control": "money", "currency": "AUD", "scale": 2 }
    ],
    "layout": [
      {
        "kind": "wizard",
        "children": [
          {
            "kind": "step",
            "stepId": "s_cost",
            "titleKey": "layout.cost",
            "children": [
              { "kind": "field", "fieldId": "f_repair" },
              { "kind": "field", "fieldId": "f_cost" }
            ]
          }
        ]
      }
    ],
    "rules": [
      {
        "ruleId": "r_cost_required",
        "kind": "required",
        "scope": "field",
        "fieldId": "f_cost",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.required",
        "expr": "f_repair == \"yes\""
      },
      {
        "ruleId": "r_gate",
        "kind": "gate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.gate",
        "expr": "true",
        "gate": {
          "hard": true,
          "items": [
            { "itemId": "g_required", "messageKey": "m.item", "expr": "required_in(\"s_cost\")" }
          ]
        }
      }
    ],
    "messages": {
      "layout.cost": { "en": "Cost" },
      "m.required": { "en": "A cost is required when a repair is needed." },
      "m.gate": { "en": "The record is not ready." },
      "m.item": { "en": "A required field is missing." }
    }
  },
  "input": { "values": { "f_repair": "yes" } },
  "env": { "tier": "server" },
  "expect": { "gates": { "r_gate": "FAIL" } }
}
```

The same record with a repair of "no" is not required to hold a cost, so the gate passes:

```axiom-schema
{
  "schema": {
    "schemaId": "s_required_not_fired",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_gate",
    "fields": [
      { "fieldId": "f_repair", "primitive": "string", "control": "text" },
      { "fieldId": "f_cost", "primitive": "money", "control": "money", "currency": "AUD", "scale": 2 }
    ],
    "layout": [
      {
        "kind": "wizard",
        "children": [
          {
            "kind": "step",
            "stepId": "s_cost",
            "titleKey": "layout.cost",
            "children": [
              { "kind": "field", "fieldId": "f_repair" },
              { "kind": "field", "fieldId": "f_cost" }
            ]
          }
        ]
      }
    ],
    "rules": [
      {
        "ruleId": "r_cost_required",
        "kind": "required",
        "scope": "field",
        "fieldId": "f_cost",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.required",
        "expr": "f_repair == \"yes\""
      },
      {
        "ruleId": "r_gate",
        "kind": "gate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.gate",
        "expr": "true",
        "gate": {
          "hard": true,
          "items": [
            { "itemId": "g_required", "messageKey": "m.item", "expr": "required_in(\"s_cost\")" }
          ]
        }
      }
    ],
    "messages": {
      "layout.cost": { "en": "Cost" },
      "m.required": { "en": "A cost is required when a repair is needed." },
      "m.gate": { "en": "The record is not ready." },
      "m.item": { "en": "A required field is missing." }
    }
  },
  "input": { "values": { "f_repair": "no" } },
  "env": { "tier": "server" },
  "expect": { "gates": { "r_gate": "PASS" } }
}
```

### When you get it wrong

| You wrote                                 | The compiler says                                                                                                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `=IF(f_repair="yes", f_cost>0, TRUE)`     | `EXPR_PARSE_ERROR` — a leading `=` is a spreadsheet formula marker, not Expr v1; delete it, because Expr takes the expression itself                                                        |
| `IF(f_repair == "yes", f_cost > 0, TRUE)` | `UNKNOWN_IDENTIFIER` — `IF` is not a built-in of Expr v1; did you mean if?                                                                                                                  |
| `f_cost > 0`                              | `TYPE_MISMATCH` — `>` compares one domain, got money<AUD, 2> and integer; compare money with money of one currency and scale, such as `money "0.00" "AUD"`, or compare `money_minor(x) > 0` |

The last one is the important one: **money is its own domain**. "An amount was entered" is
`f_cost > money "0.00" "AUD"` or `money_minor(f_cost) > 0`, never `f_cost > 0`.

To require non-empty content on a string or list (rejecting `""` and `[]` while still allowing `0`
and `false`), write `not empty(f_note)` in a **`validate`** rule — not a `required` rule, since a
`required` rule states _when_ a field is required rather than testing its content. For a field that
is always required and must be non-blank, pair `required: true` with `minLength: 1` (or `minItems: 1`
on an array).

## 2. A percentage uplift with rounding

The spreadsheet reflex multiplies and rounds in one cell:

```text
=ROUND(f_annual*1.15, 2)
=f_fee*1.15
```

Numeric division is `/`, and a rule that means a stated scale composes it with `round`. On a decimal field:

```text
round(f_annual * 1.15, 2)
```

A computed uplift of 100.01 rounds to 115.01:

```axiom-schema
{
  "schema": {
    "schemaId": "s_uplift_decimal",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_annual", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_uplifted", "primitive": "decimal", "control": "decimal" }
    ],
    "rules": [
      {
        "ruleId": "r_uplift",
        "kind": "compute",
        "scope": "field",
        "fieldId": "f_uplifted",
        "evaluateOn": "client",
        "expr": "round(f_annual * 1.15, 2)"
      }
    ]
  },
  "input": { "values": { "f_annual": "100.01" } },
  "env": { "tier": "server" },
  "expect": {
    "status": "PASS",
    "submission": { "f_annual": "100.01", "f_uplifted": "115.01" }
  }
}
```

On a **money** field, scaling by a unitless number is defined directly — `f_fee * 1.15` produces
money in the same currency at its declared scale, rounded half-up. When you need an explicit
rounding mode (such as `half_even`) or want to defer rounding across multiple steps, convert to
minor units, do the arithmetic, and convert back with `money_from_minor`:

```text
money_from_minor(money_minor(f_fee) * decimal "1.15", "AUD", 2, "half_up")
```

```axiom-schema
{
  "schema": {
    "schemaId": "s_uplift_money",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_fee", "primitive": "money", "control": "money", "currency": "AUD", "scale": 2 },
      { "fieldId": "f_uplifted", "primitive": "money", "control": "money", "currency": "AUD", "scale": 2 }
    ],
    "rules": [
      {
        "ruleId": "r_uplift",
        "kind": "compute",
        "scope": "field",
        "fieldId": "f_uplifted",
        "evaluateOn": "client",
        "expr": "money_from_minor(money_minor(f_fee) * decimal \"1.15\", \"AUD\", 2, \"half_up\")"
      }
    ]
  },
  "input": { "values": { "f_fee": { "minor": "10000", "currency": "AUD", "scale": 2 } } },
  "env": { "tier": "server" },
  "expect": {
    "status": "PASS",
    "submission": {
      "f_fee": { "minor": "10000", "currency": "AUD", "scale": 2 },
      "f_uplifted": { "minor": "11500", "currency": "AUD", "scale": 2 }
    }
  }
}
```

### When you get it wrong

| You wrote                              | The compiler says                                                                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `=f_annual*1.15`                       | `EXPR_PARSE_ERROR` — a leading `=` is a spreadsheet formula marker, not Expr v1; delete it, because Expr takes the expression itself                |
| `round(f_annual * 1.15, 2, "half_up")` | `TYPE_MISMATCH` — `round` takes 2 arguments, found 3; the rounding is the function name: `round_up(x, 2)`, `round_down(x, 2)` or `round_even(x, 2)` |
| `f_fee * f_other_fee`                  | `TYPE_MISMATCH` — `*` cannot name the unit of money × money; multiply money by a unit-less number, or divide two amounts for a ratio                |
| `f_annual * 15%`                       | `EXPR_PARSE_ERROR` — `%` is the remainder operator, not a percentage; write `f_pct * 0.01`                                                          |

There is no percentage domain. Fifteen percent is `0.15` as a decimal literal, and a stored
percentage of `15` is `f_pct * 0.01` or `round(f_pct / 100, 2)`; `f_pct / 100` is the decimal ratio when no scale is meant.

## 3. An eligibility lookup

The spreadsheet reflex is `VLOOKUP` against a table:

```text
=VLOOKUP(f_code, t_rate, 2, FALSE)
```

A table is declared in the document by name and version, and the expression names it. Membership is
`in_set`; a keyed row is `lookup`, whose key is a **list** and whose column is read by column id:

```text
in_set(t_codes, f_code)
lookup(t_rate, [f_code], date "2026-03-01").c_rate
```

A behaviour-bound set is the same set every day, so it needs no date. A data-bound table needs one,
and the document's dataset supplies the dates the resolution is pinned to:

```axiom-schema
{
  "schema": {
    "schemaId": "s_eligibility_set",
    "schemaVersion": 1,
    "exprVersion": 1,
    "datasets": [{ "tableId": "t_codes", "tableVersion": 1 }],
    "fields": [{ "fieldId": "f_code", "primitive": "string", "control": "text" }],
    "rules": [
      {
        "ruleId": "r_eligible",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_code",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.eligible",
        "expr": "in_set(t_codes, f_code)"
      }
    ],
    "messages": { "m.eligible": { "en": "This code is not eligible." } }
  },
  "datasets": [
    {
      "tableId": "t_codes",
      "tableVersion": 1,
      "binding": "behavior",
      "kind": "set",
      "values": ["ALPHA", "BETA"]
    }
  ],
  "input": { "values": { "f_code": "ALPHA" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### When you get it wrong

| You wrote                                          | The compiler says                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------ |
| `lookup(t_rate, f_code)`                           | `TYPE_MISMATCH` — `lookup` requires a list of key values, got string     |
| `lookup(t_rate, [f_code], date "2026-03-01").rate` | `UNKNOWN_IDENTIFIER` — record has no member `rate`; did you mean c_rate? |
| `lookup(t_rate, [f_code]).c_rate`                  | `TYPE_MISMATCH` — `t_rate` is data-bound; supply the as-of record date   |

The member is the **column id** from the dataset (`c_rate`), not a label a person reads. The
suggestion names the column you meant. And a value that is absent does not fail the membership test:
it answers `UNKNOWN`, because the record never held a value to test.

## 4. A total over a list

The spreadsheet reflex is a range in `SUM`:

```text
=SUM(G2:G10)
```

A list is a value with a name, and a record array's "column" is a member of each row. Name the rows
with a binder and project the member:

```text
sum(r in f_lines: r.f_amount)
```

A validate rule can then hold the total to a stated figure:

```axiom-schema
{
  "schema": {
    "schemaId": "s_list_total",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_lines",
        "primitive": "array",
        "rowKey": { "mode": "natural", "fieldId": "f_line" },
        "fields": [
          { "fieldId": "f_line", "primitive": "string", "control": "text" },
          { "fieldId": "f_amount", "primitive": "decimal", "control": "decimal" }
        ]
      }
    ],
    "rules": [
      {
        "ruleId": "r_total",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.total",
        "expr": "sum(r in f_lines: r.f_amount) == decimal \"15\""
      }
    ],
    "messages": { "m.total": { "en": "The lines do not total 15." } }
  },
  "input": {
    "values": {
      "f_lines": [
        { "f_line": "l1", "f_amount": "10.5" },
        { "f_line": "l2", "f_amount": "4.5" }
      ]
    }
  },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### When you get it wrong

| You wrote          | The compiler says                                                                                                                                                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sum(f_lines)`     | `TYPE_MISMATCH` — `sum` requires a list of numeric or money values, got list<record>                                                                                                                                         |
| `count(f_lines)`   | `UNKNOWN_IDENTIFIER` — `count` is not a built-in of Expr v1; did you mean round?                                                                                                                                             |
| `f_lines.f_amount` | `TYPE_MISMATCH` — `f_lines.f_amount` reads a member of the array `f_lines`; a row has no identity until a binder names it, so write `sum(r in f_lines: r.f_amount)` or address the row as `$it.f_amount` inside an item rule |

The count of a list is `len(f_lines)`. An empty list sums to `0`; an absent list does not, and a list
with one missing element answers `UNKNOWN` rather than a partial total.

## 5. A cross-field check

The spreadsheet reflex wraps the comparison in `IF` and returns text:

```text
=IF(f_end>=f_start, "OK", "Error")
```

A `validate` expression is the condition that must hold; there is no "OK" branch to write:

```text
f_end >= f_start
```

The rule fails when the end date is before the start date:

```axiom-schema
{
  "schema": {
    "schemaId": "s_cross_field",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_start", "primitive": "date", "control": "date" },
      { "fieldId": "f_end", "primitive": "date", "control": "date" }
    ],
    "rules": [
      {
        "ruleId": "r_order",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.order",
        "expr": "f_end >= f_start"
      }
    ],
    "messages": { "m.order": { "en": "The end date is before the start date." } }
  },
  "input": { "values": { "f_start": "2026-03-05", "f_end": "2026-03-02" } },
  "env": { "tier": "server" },
  "expect": { "status": "FAIL" }
}
```

### When you get it wrong

| You wrote                            | The compiler says                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `=IF(f_end>=f_start, "OK", "Error")` | `EXPR_PARSE_ERROR` — a leading `=` is a spreadsheet formula marker, not Expr v1; delete it, because Expr takes the expression itself |
| `f_first & " Ltd"`                   | `EXPR_PARSE_ERROR` — `` `&` is not an Expr v1 operator; write `concat(f_first, " Ltd")` ``                                           |
| `IF(f_end >= f_start, true, false)`  | `UNKNOWN_IDENTIFIER` — `IF` is not a built-in of Expr v1; did you mean if?                                                           |

Writing the comparison backwards (`f_start > f_end`) compiles and fails for every well-ordered
record: the compiler can see the types, not the intent. Read a failing rule as the condition it
states, not as the message it shows.

## Where to go next

- [The language overview](./README.md) for the four outcomes and where rules live
- [The cookbook](./cookbook.md) for patterns and anti-patterns
- [The reference](./reference/README.md) for one built-in at a time, with executable examples
- [The diagnostics catalogue](./diagnostics.md) for what a code means and how to fix it

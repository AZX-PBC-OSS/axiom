# Expr for spreadsheet authors

If you write Excel or Google Sheets formulas, you already know the logic behind most Axiom rules.
This guide walks through five common spreadsheet formulas, shows their Expr v1 equivalents, and
lists the exact compiler diagnostics raised by common spreadsheet habits.

Keep two differences in mind from the start:

- **Drop the leading `=`.** Write the expression directly without a formula prefix.
- **Identifiers are case-sensitive.** Write `if`, `sum`, and `true` in lowercase instead of `IF`,
  `SUM`, and `TRUE`.

A spreadsheet cell calculates a single display value. An Axiom rule produces one of four outcomes
(`PASS`, `FAIL`, `UNKNOWN`, or `DEFERRED`), and you reference fields and arrays by their declared
IDs instead of cell coordinates.

## 1. A field required only when another field says so

In a spreadsheet, you usually write an `IF` formula that returns `FALSE` when a conditionally
required cell is blank:

```text
=IF(f_repair="yes", f_cost>0, TRUE)
```

In Axiom, a `required` rule does not test whether the field is filled in. **Its expression states
when the field is required**, and the engine checks presence automatically:

```text
kind:     required
field:    f_cost
expr:     f_repair == "yes"
```

When `f_repair == "yes"` is `true`, `f_cost` becomes required. Missing or `null` values fail the
requirement, while any concrete value (including `""`, `0`, and `false`) satisfies it. A close-out
gate checks all required fields in a wizard step using `required_in("s_cost")`.

When `f_repair` is `"yes"` and `f_cost` is omitted, the gate blocks:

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

When `f_repair` is `"no"`, `f_cost` is not required and the gate passes:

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

| You wrote                                 | Compiler error                                                                                                                                                                                 |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `=IF(f_repair="yes", f_cost>0, TRUE)`     | `EXPR_PARSE_ERROR`: a leading `=` is a spreadsheet formula marker, not Expr v1; delete it, because Expr takes the expression itself                                                            |
| `IF(f_repair == "yes", f_cost > 0, TRUE)` | `UNKNOWN_IDENTIFIER`: `IF` is not a built-in of Expr v1; did you mean `if`?                                                                                                                    |
| `f_cost > 0`                              | `TYPE_MISMATCH`: `>` compares one domain, got `money<AUD, 2>` and `integer`; compare money with money of one currency and scale, such as `money "0.00" "AUD"`, or compare `money_minor(x) > 0` |

**Money is its own type.** To verify a positive amount, write `f_cost > money "0.00" "AUD"` or
`money_minor(f_cost) > 0`.

To forbid empty strings (`""`) or empty arrays (`[]`) while allowing `0` and `false`, add
`not empty(f_note)` in a **`validate`** rule (a `required` rule decides _when_ a field is required,
not its content). If a field is always required and must be non-blank, pair `required: true` with
`minLength: 1` (or `minItems: 1` on arrays).

## 2. A percentage uplift with rounding

In a spreadsheet, you multiply and round in one cell:

```text
=ROUND(f_annual*1.15, 2)
=f_fee*1.15
```

On a decimal field, combine `*` (or `/`) with `round`:

```text
round(f_annual * 1.15, 2)
```

An annual figure of `100.01` multiplied by `1.15` rounds cleanly to `115.01`:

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

On a **money** field, `f_fee * 1.15` works directly and returns money in the same currency at its
declared scale (rounded half-up). When you want a different rounding mode (such as `half_even`) or
want to combine several steps before rounding once, convert through `money_minor` and
`money_from_minor`:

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

| You wrote                              | Compiler error                                                                                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `=f_annual*1.15`                       | `EXPR_PARSE_ERROR`: a leading `=` is a spreadsheet formula marker, not Expr v1; delete it, because Expr takes the expression itself                         |
| `round(f_annual * 1.15, 2, "half_up")` | `TYPE_MISMATCH`: `round` takes 2 arguments, found 3; choose the rounding mode by function name: `round_up(x, 2)`, `round_down(x, 2)`, or `round_even(x, 2)` |
| `f_fee * f_other_fee`                  | `TYPE_MISMATCH`: `*` cannot compute a unit for money × money; multiply money by a unitless number, or divide two amounts for a ratio                        |
| `f_annual * 15%`                       | `EXPR_PARSE_ERROR`: `%` is the remainder operator, not a percentage; write `f_pct * 0.01`                                                                   |

Expr has no percentage literal syntax. Write 15% as `0.15`, and convert a stored percentage field
with `f_pct * 0.01` or `round(f_pct / 100, 2)` (or `f_pct / 100` for an unrounded decimal ratio).

## 3. An eligibility lookup

In a spreadsheet, you reach for `VLOOKUP`:

```text
=VLOOKUP(f_code, t_rate, 2, FALSE)
```

In Axiom, declare the dataset table by ID and version in your schema, then query it with `in_set`
(for membership) or `lookup` (for key-to-column lookup). Pass the lookup keys as a **list** and
read output columns by their declared column ID:

```text
in_set(t_codes, f_code)
lookup(t_rate, [f_code], date "2026-03-01").c_rate
```

`behavior`-bound sets stay fixed for the schema version and take no date. `data`-bound tables take
an as-of date matching the dataset's effective date window:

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

| You wrote                                          | Compiler error                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------- |
| `lookup(t_rate, f_code)`                           | `TYPE_MISMATCH`: `lookup` requires a list of key values, got `string`     |
| `lookup(t_rate, [f_code], date "2026-03-01").rate` | `UNKNOWN_IDENTIFIER`: record has no member `rate`; did you mean `c_rate`? |
| `lookup(t_rate, [f_code]).c_rate`                  | `TYPE_MISMATCH`: `t_rate` is data-bound; supply the as-of record date     |

Always reference the dataset's **column ID** (`c_rate`), and note that an absent `f_code` evaluates
to `UNKNOWN` instead of failing the membership check.

## 4. A total over a list

In a spreadsheet, you sum a range of cells:

```text
=SUM(G2:G10)
```

In Axiom, rows live in a named array field, and each column is a member field on each row. Bind a
row variable and project the field you want to sum:

```text
sum(r in f_lines: r.f_amount)
```

Here is a record-scoped `validate` rule checking that the line items total `15`:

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

| You wrote          | Compiler error                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sum(f_lines)`     | `TYPE_MISMATCH`: `sum` requires a list of numeric or money values, got `list<record>`                                                                                                       |
| `count(f_lines)`   | `UNKNOWN_IDENTIFIER`: `count` is not a built-in of Expr v1; use `len(f_lines)` for list length                                                                                              |
| `f_lines.f_amount` | `TYPE_MISMATCH`: `f_lines.f_amount` reads a member of the array `f_lines`; bind a row with `sum(r in f_lines: r.f_amount)` or address the current row as `$it.f_amount` inside an item rule |

Use `len(f_lines)` to count items in a list. An empty list sums to `0`, while an absent list or a
list containing a missing element returns `UNKNOWN`.

## 5. A cross-field check

In a spreadsheet, you often wrap a comparison in `IF` to display `"OK"` or `"Error"`:

```text
=IF(f_end>=f_start, "OK", "Error")
```

In Axiom, a `validate` rule takes the boolean condition directly (the error text lives in
`messages` under `messageKey`):

```text
f_end >= f_start
```

If the end date is earlier than the start date, the rule fails:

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

| You wrote                            | Compiler error                                                                                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `=IF(f_end>=f_start, "OK", "Error")` | `EXPR_PARSE_ERROR`: a leading `=` is a spreadsheet formula marker, not Expr v1; delete it, because Expr takes the expression itself |
| `f_first & " Ltd"`                   | `EXPR_PARSE_ERROR`: `` `&` is not an Expr v1 operator; write `concat(f_first, " Ltd")` ``                                           |
| `IF(f_end >= f_start, true, false)`  | `UNKNOWN_IDENTIFIER`: `IF` is not a built-in of Expr v1; did you mean `if`?                                                         |

Always write the condition that must hold when the record is **valid**. Writing `f_start > f_end`
compiles cleanly because the types match, then fails every valid record.

## Where to go next

- [Expr documentation overview](./README.md): the four outcomes and rule scopes.
- [Cookbook](./cookbook.md): practical patterns and common pitfalls.
- [Built-in reference](./reference/README.md): every built-in function with runnable examples.
- [Diagnostics catalogue](./diagnostics.md): compile and runtime diagnostic codes and fixes.

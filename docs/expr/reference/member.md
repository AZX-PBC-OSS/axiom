# `member`

Reads a single field from a record returned by an expression. This function call syntax is deprecated; use postfix dot access (`lookup(t, [k]).col`) or a field path (`f_record.f_name`) instead.

> **Deprecated since 0.0.1** (`EXPR-7.1.6`, `DEPRECATED_BUILTIN`): `member(record, "name")` is an internal lowered AST form. Existing expressions still compile with a `DEPRECATED_BUILTIN` warning and run in Expr v1, but new expressions should use postfix `.col` or path syntax (`f_record.f_name`).

- **Signature:** `member(record, "name") -> T`
- **When an operand is undetermined:** Propagates an undetermined record unchanged.
- **Errors raised:** `DEPRECATED_BUILTIN` (compile warning); `UNKNOWN_IDENTIFIER` at compile time for an undeclared field name; `TYPE_MISMATCH` if the operand is not a record.
- **Normative clauses:** `EXPR-7.1.5`, `EXPR-7.1.6`

`T` is the declared type of the referenced field. `member` works only on records; for computed `money` values, use `money_minor`, `money_currency`, and `money_scale` (or path access like `f_fee.currency` on declared fields).

## Examples

### Read a column of a looked-up row

```axiom-schema
{
  "schema": {
    "schemaId": "s_member_lookup",
    "schemaVersion": 1,
    "exprVersion": 1,
    "datasets": [{ "tableId": "t_rate", "tableVersion": 1 }],
    "fields": [{ "fieldId": "f_code", "primitive": "string", "control": "text" }],
    "rules": [
      {
        "ruleId": "r_rate",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.rate",
        "expr": "member(lookup(t_rate, [f_code], date \"2026-03-01\"), \"c_rate\") >= decimal \"0.5\""
      }
    ],
    "messages": { "m.rate": { "en": "The rate for this code is below 0.5." } }
  },
  "datasets": [
    {
      "tableId": "t_rate",
      "tableVersion": 1,
      "binding": "data",
      "kind": "lookup",
      "effectiveFrom": "2026-01-01",
      "effectiveTo": "2027-01-01",
      "hitPolicy": "UNIQUE",
      "columns": [
        { "columnId": "c_code", "primitive": "string", "role": "key" },
        { "columnId": "c_rate", "primitive": "decimal", "role": "output" }
      ],
      "rows": [
        { "rowId": "row_alpha", "key": ["ALPHA"], "output": { "c_rate": "0.75" } }
      ]
    }
  ],
  "input": { "values": { "f_code": "ALPHA" } },
  "env": { "tier": "server", "recordDate": "2026-03-01" },
  "expect": { "status": "PASS" }
}
```

### Read a column of a decision-table row

A `UNIQUE` decision table returns one row, and a column is read by column id:

```axiom-schema
{
  "schema": {
    "schemaId": "s_member_decide",
    "schemaVersion": 1,
    "exprVersion": 1,
    "datasets": [{ "tableId": "t_scorecard", "tableVersion": 2 }],
    "fields": [{ "fieldId": "f_kind", "primitive": "string", "control": "text" }],
    "rules": [
      {
        "ruleId": "r_limit",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.limit",
        "expr": "member(decide_keys(t_scorecard, [f_kind], date \"2026-03-01\"), \"limit\") == 25"
      }
    ],
    "messages": { "m.limit": { "en": "The limit is not 25." } }
  },
  "datasets": [
    {
      "tableId": "t_scorecard",
      "tableVersion": 2,
      "binding": "data",
      "kind": "decision_table",
      "effectiveFrom": "2026-01-01",
      "effectiveTo": "2027-01-01",
      "hitPolicy": "UNIQUE",
      "columns": [
        { "columnId": "kind", "primitive": "string", "role": "key" },
        { "columnId": "limit", "primitive": "integer", "role": "output" }
      ],
      "rows": [
        { "rowId": "row_a", "key": ["a"], "outcome": "PASS", "output": { "limit": 25 } }
      ]
    }
  ],
  "input": { "values": { "f_kind": "a" } },
  "env": { "tier": "server", "recordDate": "2026-03-01" },
  "expect": { "status": "PASS" }
}
```

## See also

- [All built-in functions](./README.md)
- [`lookup`](./lookup.md) (returns records from keyed tables)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

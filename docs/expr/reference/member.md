# `member`

Read one member of a record an expression produced. `record.name` is sugar for the same read
(`EXPR-7.1.5`), so `member` is the spelling to use when the record is the result of a call and the
member name reads better as text. It reads records only: a money value's intrinsic members are read
with `money_minor`, `money_currency` and `money_scale` when the value was computed, or by path
(`f_fee.currency`) when it is a declared field.

- **Signature:** `member(record, "name") -> T`, where `T` is the member's declared domain.
- **When an operand is undetermined:** propagates an undetermined record unchanged.
- **Errors raised:** `UNKNOWN_IDENTIFIER` at compile time for a member the record does not declare; `TYPE_MISMATCH` when the operand is not a record.
- **Normative clauses:** `EXPR-7.1.5`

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

- [Every built-in](./README.md)
- [`lookup`](./lookup.md), which produces the record this reads
- [The diagnostics catalogue](../diagnostics.md)

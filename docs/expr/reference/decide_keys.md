# `decide_keys`

Queries a decision table by composite key and returns the matching row or rows in source-row order: one `record` for `UNIQUE` or `FIRST`, or a bounded `list<record>` for `COLLECT`. Pass one scalar value per key column in declaration order.

- **Signature:** `decide_keys(table, keys: list, asOf?: date) -> record | list<record>`
- **When an operand is undetermined:** Any missing key element returns `UNKNOWN`. A missing table version returns `UNKNOWN` and emits `STALE_DATA`.
- **Errors raised:** `STALE_DATA`, `TABLE_NOT_DECLARED`, `TYPE_MISMATCH` for wrong key types or arity.
- **Normative clauses:** `EXPR-15.1.3`, `EXPR-15.1.4`

## Examples

### Aggregate rows from a `COLLECT` table

A `COLLECT` decision table returns a list of matching rows. Use a comprehension to aggregate an output column by column ID:

```axiom-schema
{
  "schema": {
    "schemaId": "s_decide_collect",
    "schemaVersion": 1,
    "exprVersion": 1,
    "datasets": [{ "tableId": "t_bands", "tableVersion": 1 }],
    "fields": [
      { "fieldId": "f_code", "primitive": "string", "control": "text" },
      { "fieldId": "f_points", "primitive": "integer", "control": "integer" }
    ],
    "rules": [
      {
        "ruleId": "r_points",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.points",
        "expr": "f_points >= sum(r in decide_keys(t_bands, [f_code], date \"2026-03-01\"): r.points)"
      }
    ],
    "messages": { "m.points": { "en": "The points are below the band the table states." } }
  },
  "datasets": [
    {
      "tableId": "t_bands",
      "tableVersion": 1,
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
        { "rowId": "row_alpha", "key": ["ALPHA"], "outcome": "PASS", "output": { "points": 3 } }
      ]
    }
  ],
  "input": { "values": { "f_code": "ALPHA", "f_points": 3 } },
  "env": { "tier": "server", "recordDate": "2026-03-01" },
  "expect": { "status": "PASS" }
}
```

### Read a column from a `UNIQUE` table

A `UNIQUE` policy returns a single record, so you can access output columns directly with postfix `.`:

```axiom-schema
{
  "schema": {
    "schemaId": "s_decide_unique",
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
        "expr": "decide_keys(t_scorecard, [f_kind], date \"2026-03-01\").limit >= 10"
      }
    ],
    "messages": { "m.limit": { "en": "The limit is below 10." } }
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
- [`lookup`](./lookup.md) (keyed lookup table)
- [`in_set`](./in_set.md) (set membership table)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

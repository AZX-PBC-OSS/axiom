# `decide_keys`

Evaluate a decision table and return its hit-policy result: one row for `UNIQUE` and `FIRST`, a
bounded list for `COLLECT`, in deterministic source-row order. The key vector is named directly —
one value per key column, in declaration order — because the language has no record literal with
which to build an input record. It is a keyed lookup, so it reads the rows the key names and never
evaluates a predicate against every row.

- **Signature:** `decide_keys(table, keys: list, asOf?: date) -> record | list<record>`
- **When an operand is undetermined:** A missing key element makes the result `UNKNOWN`; a missing table version answers `UNKNOWN` with `STALE_DATA`.
- **Errors raised:** `STALE_DATA`, `TABLE_NOT_DECLARED`, `TYPE_MISMATCH` for a key of the wrong primitive or arity.
- **Normative clauses:** `EXPR-15.1.3`, `EXPR-15.1.4`

## Examples

### Fold the rows a collection policy returns

A `COLLECT` table can return more than one row, so read it through a comprehension. The binder `r`
names the current row and its output column is read by column id:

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

### A unique policy returns one row

With `UNIQUE`, the result is a record, so a column is read with postfix `.`:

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

- [Every built-in](./README.md)
- [`lookup`](./lookup.md), the keyed-table sibling
- [`in_set`](./in_set.md), for a table that only answers membership
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

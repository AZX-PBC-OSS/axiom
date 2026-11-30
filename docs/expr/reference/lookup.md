# `lookup`

Queries a keyed dataset table by composite key and returns the matching row or rows. `keys` is a list of scalar values matching each `key`-role column in declaration order. The return type follows the table hit policy: a single `record` for `UNIQUE` and `FIRST`, or a `list<record>` for `COLLECT`.

- **Signature:** `lookup(table, keys: list, asOf?: date) -> record | list<record>`
- **When an operand is undetermined:** Any missing key element returns `UNKNOWN`. A missing table version returns `UNKNOWN` and emits `STALE_DATA`.
- **Errors raised:** `STALE_DATA` for a missing version or out-of-range date; `TABLE_NOT_DECLARED`; `TYPE_MISMATCH` for wrong key types or arity.
- **Normative clauses:** `EXPR-15.1.2`, `EXPR-15.1.3`, `EXPR-15.1.4`

Access output columns by **column ID** using postfix notation (for example, `lookup(...).c_rate`). Pass `asOf` for `data`-bound tables and omit it for `behavior`-bound tables.

## Examples

### Read one output column of a unique row

```axiom-schema
{
  "schema": {
    "schemaId": "s_lookup_rate",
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
        "expr": "lookup(t_rate, [f_code], date \"2026-03-01\").c_rate >= decimal \"0.5\""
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

### Composite key matching multiple key columns

```axiom-schema
{
  "schema": {
    "schemaId": "s_lookup_composite",
    "schemaVersion": 1,
    "exprVersion": 1,
    "datasets": [{ "tableId": "t_price", "tableVersion": 3 }],
    "fields": [
      { "fieldId": "f_region", "primitive": "string", "control": "text" },
      { "fieldId": "f_band", "primitive": "integer", "control": "integer" }
    ],
    "rules": [
      {
        "ruleId": "r_price",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.price",
        "expr": "money_minor(lookup(t_price, [f_region, f_band], date \"2026-03-01\").c_price) == decimal \"1050\""
      }
    ],
    "messages": { "m.price": { "en": "The price does not match the table." } }
  },
  "datasets": [
    {
      "tableId": "t_price",
      "tableVersion": 3,
      "binding": "data",
      "kind": "lookup",
      "effectiveFrom": "2026-01-01",
      "effectiveTo": "2026-07-01",
      "hitPolicy": "UNIQUE",
      "columns": [
        { "columnId": "c_region", "primitive": "string", "role": "key" },
        { "columnId": "c_band", "primitive": "integer", "role": "key" },
        { "columnId": "c_price", "primitive": "money", "role": "output" }
      ],
      "rows": [
        { "rowId": "row_north_1", "key": ["north", 1], "output": { "c_price": { "minor": "1050", "currency": "AUD", "scale": 2 } } }
      ]
    }
  ],
  "input": { "values": { "f_region": "north", "f_band": 1 } },
  "env": { "tier": "server", "recordDate": "2026-03-01" },
  "expect": { "status": "PASS" }
}
```

## See also

- [All built-in functions](./README.md)
- [`decide_keys`](./decide_keys.md) (decision table lookup)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

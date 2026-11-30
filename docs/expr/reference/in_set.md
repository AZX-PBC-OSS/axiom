# `in_set`

Checks whether a scalar value exists in a declared `set` dataset table. Use [`lookup`](./lookup.md) or [`decide_keys`](./decide_keys.md) when you need matched row values.

- **Signature:** `in_set(table, v, asOf?: date) -> boolean`
- **When an operand is undetermined:** An omitted or `null` value returns `UNKNOWN`. A `data`-bound set without a valid as-of date returns `UNKNOWN` and emits `STALE_DATA`.
- **Errors raised:** `STALE_DATA` when the required table version is missing or does not cover the date; `TABLE_NOT_DECLARED` when the table is not declared in the schema; `TYPE_MISMATCH` for record or list values.
- **Normative clauses:** `EXPR-15.1.1`, `EXPR-15.1.4`

A `behavior`-bound set is date-independent and takes no `asOf` argument. A `data`-bound set resolves by date using either an explicit `asOf` argument or the evaluation `recordDate`.

## Examples

### Membership check on a behavior-bound set

```axiom-schema
{
  "schema": {
    "schemaId": "s_in_set_behavior",
    "schemaVersion": 1,
    "exprVersion": 1,
    "datasets": [{ "tableId": "t_codes", "tableVersion": 1 }],
    "fields": [{ "fieldId": "f_code", "primitive": "string", "control": "text" }],
    "rules": [
      {
        "ruleId": "r_set",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_code",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.set",
        "expr": "in_set(t_codes, f_code)"
      }
    ],
    "messages": { "m.set": { "en": "The code is not in the catalogue." } }
  },
  "datasets": [
    { "tableId": "t_codes", "tableVersion": 1, "binding": "behavior", "kind": "set", "values": ["ALPHA", "BETA"] }
  ],
  "input": { "values": { "f_code": "ALPHA" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### A data-bound set takes a date

```axiom-schema
{
  "schema": {
    "schemaId": "s_in_set_data",
    "schemaVersion": 1,
    "exprVersion": 1,
    "datasets": [{ "tableId": "t_codes", "tableVersion": 2 }],
    "fields": [{ "fieldId": "f_code", "primitive": "string", "control": "text" }],
    "rules": [
      {
        "ruleId": "r_set",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_code",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.set",
        "expr": "in_set(t_codes, f_code, date \"2026-03-01\")"
      }
    ],
    "messages": { "m.set": { "en": "The code is not in the catalogue." } }
  },
  "datasets": [
    { "tableId": "t_codes", "tableVersion": 2, "binding": "data", "kind": "set", "effectiveFrom": "2026-01-01", "effectiveTo": "2027-01-01", "values": ["GAMMA"] }
  ],
  "input": { "values": { "f_code": "ALPHA" } },
  "env": { "tier": "server", "recordDate": "2026-03-01" },
  "expect": { "status": "FAIL" }
}
```

### Missing values return `UNKNOWN`

An omitted or `null` value evaluates to `UNKNOWN` instead of `false`:

```axiom-schema
{
  "schema": {
    "schemaId": "s_in_set_absent",
    "schemaVersion": 1,
    "exprVersion": 1,
    "datasets": [{ "tableId": "t_codes", "tableVersion": 1 }],
    "fields": [{ "fieldId": "f_code", "primitive": "string", "control": "text" }],
    "rules": [
      {
        "ruleId": "r_set",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_code",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.set",
        "expr": "in_set(t_codes, f_code)"
      }
    ],
    "messages": { "m.set": { "en": "The code is not in the catalogue." } }
  },
  "datasets": [
    { "tableId": "t_codes", "tableVersion": 1, "binding": "behavior", "kind": "set", "values": ["ALPHA"] }
  ],
  "input": { "values": {} },
  "env": { "tier": "server" },
  "expect": { "status": "UNKNOWN" }
}
```

## See also

- [All built-in functions](./README.md)
- [`lookup`](./lookup.md) and [`decide_keys`](./decide_keys.md) (return matching rows)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

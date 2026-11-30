# `in_set`

Whether a value is a member of a set table. The table is declared in the document by name and
version and resolved by the host's store; `in_set` answers membership and nothing else. It returns
one boolean for one value, so a caller that needs a matched row or a column uses `lookup` or
`decide_keys`.

- **Signature:** `in_set(table, v, asOf?: date) -> boolean`
- **When an operand is undetermined:** An absent or `null` value lifts to `UNKNOWN`; a `data`-bound set with no usable as-of date answers `UNKNOWN` with `STALE_DATA`.
- **Errors raised:** `STALE_DATA` when the required table version is missing or its range does not cover the date; `TABLE_NOT_DECLARED` when the document names no such table; `TYPE_MISMATCH` for a record or list value.
- **Normative clauses:** `EXPR-15.1.1`, `EXPR-15.1.4`

A `behavior`-bound set is the same set every day, so it takes no date and ignores both the host's
record date and an explicit one. A `data`-bound set needs the date: pass one, or let the host's
`recordDate` supply it.

## Examples

### A behaviour-bound set answers membership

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

### A missing value is undecided, not false

An absent or `null` value lifts to `UNKNOWN`; it is not tested against the set and never answers
`false` on a reading the record does not hold:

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

- [Every built-in](./README.md)
- [`lookup`](./lookup.md) and [`decide_keys`](./decide_keys.md), which return rows
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

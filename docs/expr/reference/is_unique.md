# `is_unique`

Whether a list has no duplicates. One argument compares the elements themselves; two arguments
compare one declared member of each record row, which is the form for "no two lines may share a
code".

- **Signature:** `is_unique(xs: list<T>) -> boolean`, and `is_unique(xs: list<record>, key: T) -> boolean`.
- **When an operand is undetermined:** the fold answers `UNKNOWN` if any compared value is undetermined; absence beats `DEFERRED`, and a decided duplicate still answers `false`.
- **Errors raised:** none at runtime.
- **Normative clauses:** `EXPR-6.1.5`, `EXPR-10.2.5`

## Examples

### A list with no duplicates

```axiom-schema
{
  "schema": {
    "schemaId": "s_unique_codes",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_codes", "primitive": "array", "control": "tags", "rowKey": { "mode": "assigned" }, "items": { "primitive": "string" } }
    ],
    "rules": [
      {
        "ruleId": "r_unique",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.unique",
        "expr": "is_unique(f_codes)"
      }
    ],
    "messages": { "m.unique": { "en": "A code is repeated." } }
  },
  "input": { "values": { "f_codes": ["a", "b"] } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### A repeated code fails

```axiom-schema
{
  "schema": {
    "schemaId": "s_unique_duplicate",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_codes", "primitive": "array", "control": "tags", "rowKey": { "mode": "assigned" }, "items": { "primitive": "string" } }
    ],
    "rules": [
      {
        "ruleId": "r_unique",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.unique",
        "expr": "is_unique(f_codes)"
      }
    ],
    "messages": { "m.unique": { "en": "A code is repeated." } }
  },
  "input": { "values": { "f_codes": ["a", "a"] } },
  "env": { "tier": "server" },
  "expect": { "status": "FAIL" }
}
```

### One member of every row is the key

The two-argument form names the array itself, not a one-element list of it:

```axiom-schema
{
  "schema": {
    "schemaId": "s_unique_row_key",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_rows",
        "primitive": "array",
        "rowKey": { "mode": "natural", "fieldId": "f_row" },
        "fields": [
          { "fieldId": "f_row", "primitive": "string", "control": "text" },
          { "fieldId": "f_code", "primitive": "string", "control": "text" }
        ]
      }
    ],
    "rules": [
      {
        "ruleId": "r_unique",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.unique",
        "expr": "is_unique(f_rows, f_code)"
      }
    ],
    "messages": { "m.unique": { "en": "Two rows share a code." } }
  },
  "input": { "values": { "f_rows": [ { "f_row": "r1", "f_code": "A" }, { "f_row": "r2", "f_code": "B" } ] } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

## See also

- [Every built-in](./README.md)
- [`count_distinct`](./count_distinct.md), which counts the classes instead of testing them
- [The diagnostics catalogue](../diagnostics.md)

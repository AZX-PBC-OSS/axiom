# `is_unique`

Whether a list has no duplicates. One argument compares the elements themselves; two arguments
compare a single declared member (`is_unique(xs, key)`) or a composite key of declared members
(`is_unique(xs, [k1, k2])`) of each record row; a comprehension (`is_unique(x in xs: key)`) compares
a projected expression per element.

- **Signature:** `is_unique(xs: list<T>) -> boolean`, `is_unique(xs: list<record>, key: path) -> boolean`, `is_unique(xs: list<record>, [k1, k2, ...]) -> boolean`, `is_unique(x in xs: key) -> boolean`
- **When an operand is undetermined:** The fold resolves with precedence `UNKNOWN` > `DEFERRED` > `false` > `true` — an undecided element beats a duplicate (never the reverse), matching `EXPR-10.2.5`. An absent or `null` list answers `UNKNOWN`.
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

Pass the array field directly (`is_unique(f_rows, f_code)`), not wrapped in brackets (`[f_rows]`):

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
- [The normative specification](../../../spec/semantics/expr-v1.md)

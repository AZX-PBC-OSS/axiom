# `count_distinct`

Counts the number of distinct values in a list using Expr v1 value equality (for example, `["A", "A", "B"]` returns `2`).

- **Signature:** `count_distinct(xs: list<T>) -> integer`, `count_distinct(x in xs: key) -> integer`
- **When an operand is undetermined:** Returns `UNKNOWN` or `DEFERRED` if any element or projected key is undetermined. An omitted or `null` list returns `UNKNOWN`.
- **Errors raised:** none at runtime.
- **Normative clauses:** `EXPR-3.1.2`, `EXPR-10.2.5`

Use the comprehension form to project a primitive key from each row (for example, `count_distinct(r in f_rows: r.f_code)`). The projected key must be a scalar primitive; records and lists fail at compile time. An undetermined key makes the count undetermined.

## Examples

### Count the distinct codes in a list

```axiom-schema
{
  "schema": {
    "schemaId": "s_count_distinct",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_codes", "primitive": "array", "control": "tags", "rowKey": { "mode": "assigned" }, "items": { "primitive": "string" } }
    ],
    "rules": [
      {
        "ruleId": "r_distinct",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.distinct",
        "expr": "count_distinct(f_codes) == 2"
      }
    ],
    "messages": { "m.distinct": { "en": "There must be exactly two distinct codes." } }
  },
  "input": { "values": { "f_codes": ["a", "a", "b"] } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### A list of one value has one class

```axiom-schema
{
  "schema": {
    "schemaId": "s_count_distinct_one",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_codes", "primitive": "array", "control": "tags", "rowKey": { "mode": "assigned" }, "items": { "primitive": "string" } }
    ],
    "rules": [
      {
        "ruleId": "r_distinct",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.distinct",
        "expr": "count_distinct(f_codes) == 1"
      }
    ],
    "messages": { "m.distinct": { "en": "There must be exactly one distinct code." } }
  },
  "input": { "values": { "f_codes": ["a", "a", "a"] } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### An omitted list returns `UNKNOWN`

```axiom-schema
{
  "schema": {
    "schemaId": "s_count_distinct_absent",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_codes", "primitive": "array", "control": "tags", "rowKey": { "mode": "assigned" }, "items": { "primitive": "string" } }
    ],
    "rules": [
      {
        "ruleId": "r_distinct",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.distinct",
        "expr": "count_distinct(f_codes) == 0"
      }
    ],
    "messages": { "m.distinct": { "en": "There must be no distinct codes." } }
  },
  "input": { "values": {} },
  "env": { "tier": "server" },
  "expect": { "status": "UNKNOWN" }
}
```

### Count distinct codes projected from rows

The comprehension form counts distinct values of the projected expression across rows (`A`, `A`, and `B` count as `2`):

```axiom-schema
{
  "schema": {
    "schemaId": "s_count_distinct_projection",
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
        "ruleId": "r_distinct",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.distinct",
        "expr": "count_distinct(r in f_rows: r.f_code) == 2"
      }
    ],
    "messages": { "m.distinct": { "en": "There must be exactly two distinct codes." } }
  },
  "input": {
    "values": {
      "f_rows": [
        { "f_row": "r1", "f_code": "A" },
        { "f_row": "r2", "f_code": "A" },
        { "f_row": "r3", "f_code": "B" }
      ]
    }
  },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

## See also

- [All built-in functions](./README.md)
- [`is_unique`](./is_unique.md) and [`count_where`](./count_where.md)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

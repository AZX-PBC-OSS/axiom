# `count_distinct`

How many distinct values a list holds. It compares whole list elements under the language's equality
rule, so a list of `"A"`, `"A"`, `"B"` answers `2`.

- **Signature:** `count_distinct(xs: list<T>) -> integer`, `count_distinct(x in xs: key) -> integer`
- **When an operand is undetermined:** An `UNKNOWN` or `DEFERRED` element makes the result that sentinel; an absent or `null` list answers `UNKNOWN`.
- **Errors raised:** none at runtime.
- **Normative clauses:** `EXPR-3.1.2`, `EXPR-10.2.5`

A comprehension projects the value to count: `count_distinct(r in f_rows: r.f_code)` counts the
equality classes of the codes a row list holds, exactly as `count_distinct(f_codes)` counts a
declared list of the same codes. The projected key is a value of one domain; a record or a list has
none, so the compiler refuses that key rather than answering from a canonical spelling. An undecided
key makes the count undecided, never smaller.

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

### An absent list is undecided, not zero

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

### Count the distinct codes a row list projects

The comprehension form counts the equality classes of the key each row projects, so a row list whose
codes are `A`, `A` and `B` holds two distinct codes — the same answer a declared list of those codes
gives.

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

- [Every built-in](./README.md)
- [`is_unique`](./is_unique.md) and [`count_where`](./count_where.md)
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

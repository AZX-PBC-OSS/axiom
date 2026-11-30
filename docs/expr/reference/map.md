# `map`

Projects a list. `map(x in xs: expr)` produces one value per element, in source order, and its type
is `list<type of expr>`: a projection of `r.f_code` from a record array is a `list<string>`, which is
what `join` and the other list consumers accept. The two-role form `map(x in xs: expr if pred)`
projects only the elements the predicate keeps, and is the same comprehension form the aggregates
parse — a predicate that cannot be decided makes the produced list undetermined rather than silently
shorter.

- **Signature:** `map(x in xs: expr) -> list<T>`, `map(x in xs: expr if pred) -> list<T>`
- **When an operand is undetermined:** A missing source list, or an element or filter that cannot be decided, answers `UNKNOWN`; the list is never partial.
- **Errors raised:** `ENGINE_ERROR` for a projection that is not a value, and `COST_BUDGET_EXCEEDED` when the produced list exceeds the pass's element budget (10,000 elements by default), which is the amplification bound a nested map is held to.
- **Normative clauses:** `EXPR-10.1.2`, `EXPR-10.1.4`, `EXPR-10.2.11`, `EXPR-17.1.1`

## Examples

### A projection is a list the consumers accept

`map` over a record array reads one declared member per row, and the result is a `list<string>`:

```axiom-schema
{
  "schema": {
    "schemaId": "s_map_codes",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_rows",
        "primitive": "array",
        "rowKey": { "mode": "natural", "fieldId": "f_code" },
        "fields": [{ "fieldId": "f_code", "primitive": "string", "control": "text" }]
      }
    ],
    "rules": [
      {
        "ruleId": "r_codes",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.codes",
        "expr": "join(map(r in f_rows: r.f_code), \", \") == \"A, B\""
      }
    ],
    "messages": { "m.codes": { "en": "The codes are not A and B." } }
  },
  "input": { "values": { "f_rows": [{ "f_code": "A" }, { "f_code": "B" }] } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### The filter is part of the projection

The `if` form drops elements the predicate fails, so the produced list is shorter by exactly the rows
the filter excluded:

```axiom-schema
{
  "schema": {
    "schemaId": "s_map_filtered",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_rows",
        "primitive": "array",
        "rowKey": { "mode": "natural", "fieldId": "f_code" },
        "fields": [{ "fieldId": "f_code", "primitive": "string", "control": "text" }]
      }
    ],
    "rules": [
      {
        "ruleId": "r_kept",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.kept",
        "expr": "len(map(r in f_rows: r.f_code if r.f_code != \"C\")) == 2"
      }
    ],
    "messages": { "m.kept": { "en": "More than two rows survive the filter." } }
  },
  "input": {
    "values": { "f_rows": [{ "f_code": "A" }, { "f_code": "B" }, { "f_code": "C" }] }
  },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### An empty source is an empty list

A present list with no elements produces a present list with no elements — not `UNKNOWN`:

```axiom-schema
{
  "schema": {
    "schemaId": "s_map_empty",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_rows",
        "primitive": "array",
        "rowKey": { "mode": "natural", "fieldId": "f_code" },
        "fields": [{ "fieldId": "f_code", "primitive": "string", "control": "text" }]
      }
    ],
    "rules": [
      {
        "ruleId": "r_empty",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.empty",
        "expr": "len(map(r in f_rows: r.f_code)) == 0"
      }
    ],
    "messages": { "m.empty": { "en": "The list is not empty." } }
  },
  "input": { "values": { "f_rows": [] } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

## See also

- [Every built-in](./README.md)
- [`filter`](./filter.md), which keeps whole elements instead of projecting them
- [`join`](./join.md), the list-to-text consumer this page's projection feeds
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

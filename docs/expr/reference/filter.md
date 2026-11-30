# `filter`

Keeps the elements a predicate accepts. `filter(x in xs: pred)` returns a copy of the matching
elements in source order, with the operand's own `list<T>` type: filtering a record array is still a
list of records, so it composes with `len` and with a later `map`, and it does not silently become a
list of some projected value. To project the kept elements, write
`map(x in xs: expr if pred)` — the two-role comprehension form, which is one pass rather than two.

- **Signature:** `filter(x in xs: pred) -> list<T>`
- **When an operand is undetermined:** A missing source list, or a predicate that cannot be decided, answers `UNKNOWN`; the list is never silently shorter.
- **Errors raised:** `ENGINE_ERROR` for a comprehension with no predicate, and `COST_BUDGET_EXCEEDED` when the kept list exceeds the pass's element budget (10,000 elements by default).
- **Normative clauses:** `EXPR-10.1.2`, `EXPR-10.1.4`, `EXPR-10.2.12`, `EXPR-17.1.1`

## Examples

### Keep the matching rows

The result is a list of rows, so `len` reads its length and a record consumer would read its
members:

```axiom-schema
{
  "schema": {
    "schemaId": "s_filter_rows",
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
        "ruleId": "r_one",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.one",
        "expr": "len(filter(r in f_rows: r.f_code == \"A\")) == 1"
      }
    ],
    "messages": { "m.one": { "en": "Exactly one row is expected to have code A." } }
  },
  "input": { "values": { "f_rows": [{ "f_code": "A" }, { "f_code": "B" }] } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### A filtered list feeds a projection

Because `filter` keeps records, projecting the survivors is a `map` over the filtered list — the
shape to reach for when a later consumer needs text rather than rows:

```axiom-schema
{
  "schema": {
    "schemaId": "s_filter_then_map",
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
        "ruleId": "r_projected",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.projected",
        "expr": "join(map(r in filter(x in f_rows: x.f_code == \"A\"): r.f_code), \",\") == \"A\""
      }
    ],
    "messages": { "m.projected": { "en": "The filtered codes are not A." } }
  },
  "input": { "values": { "f_rows": [{ "f_code": "A" }, { "f_code": "B" }] } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

## See also

- [Every built-in](./README.md)
- [`map`](./map.md), including the one-pass `map(x in xs: expr if pred)` form
- [`count_where`](./count_where.md), which counts matches without building a list
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

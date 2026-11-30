# `filter`

Returns a new list containing only the elements of `xs` for which `pred` evaluates to `true`, preserving source order and element type `list<T>`. To filter and transform elements in a single pass, use `map(x in xs: expr if pred)`.

- **Signature:** `filter(x in xs: pred) -> list<T>`
- **When an operand is undetermined:** Returns `UNKNOWN` if the source list or any predicate evaluation is undetermined.
- **Errors raised:** `ENGINE_ERROR` for a comprehension missing a predicate; `COST_BUDGET_EXCEEDED` when the output exceeds the 10,000-element comprehension cap.
- **Normative clauses:** `EXPR-10.1.2`, `EXPR-10.1.4`, `EXPR-10.2.12`, `EXPR-17.1.1`

## Examples

### Keep matching rows

Returns a filtered list of rows that you can pass to `len` or another comprehension:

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

### Chaining `filter` with `map`

Because `filter` preserves the record element type, you can pass its result directly to `map`:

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

- [All built-in functions](./README.md)
- [`map`](./map.md) (including one-pass `map(x in xs: expr if pred)`)
- [`count_where`](./count_where.md) (counts matching elements without building a list)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

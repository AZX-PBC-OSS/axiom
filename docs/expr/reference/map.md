# `map`

Transforms each element of a list in source order, returning `list<T>` where `T` is the type of `expr`. Use the optional `if pred` clause (`map(x in xs: expr if pred)`) to filter and project in a single pass. If the filter predicate is undetermined for any element, the entire result becomes undetermined.

- **Signature:** `map(x in xs: expr) -> list<T>`, `map(x in xs: expr if pred) -> list<T>`
- **When an operand is undetermined:** Returns `UNKNOWN` if the source list, any element projection, or any filter predicate is undetermined.
- **Errors raised:** `ENGINE_ERROR` for invalid projection expressions; `COST_BUDGET_EXCEEDED` when the output exceeds the 10,000-element comprehension cap.
- **Normative clauses:** `EXPR-10.1.2`, `EXPR-10.1.4`, `EXPR-10.2.11`, `EXPR-17.1.1`

## Examples

### Projecting a field from record rows

Projects `f_code` from each row into a `list<string>` compatible with `join`:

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

### Filtering and projecting in one pass

The `if` clause excludes rows that fail the predicate:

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

### Empty source list returns an empty list

Mapping over an empty list returns `[]`:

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

- [All built-in functions](./README.md)
- [`filter`](./filter.md) (keeps matching elements unchanged)
- [`join`](./join.md) (joins a list of strings)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

# `max`

Returns the largest value in a list, preserving the element type. Supports the same orderable types as `min` and returns `UNKNOWN` for an empty list.

- **Signature:** `max(xs: list<T>) -> T`, `max(x in xs: expr) -> T`
- **When an operand is undetermined:** Returns `UNKNOWN` if the list is empty or if any element is undetermined.
- **Errors raised:** `UNDECIDED_AGGREGATE` (compile warning) when the schema does not guarantee a non-empty list; `TYPE_MISMATCH` at compile time for unorderable element types.
- **Normative clauses:** `EXPR-6.1.9`, `EXPR-10.2.2`

`T` must be an orderable type: `integer`, `decimal`, `string`, `date`, `instant`, `time`, `money`, `quantity`, or `duration`.

## Examples

### The largest of a literal list

```axiom-schema
{
  "schema": {
    "schemaId": "s_max_pair",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_a", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_b", "primitive": "decimal", "control": "decimal" }
    ],
    "rules": [
      {
        "ruleId": "r_max",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.max",
        "expr": "max([f_a, f_b]) == decimal \"8\""
      }
    ],
    "messages": { "m.max": { "en": "The largest value is not 8." } }
  },
  "input": { "values": { "f_a": "2", "f_b": "8" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### The latest date in a list

`max` preserves the `date` type, so the result compares directly to a `date` literal:

```axiom-schema
{
  "schema": {
    "schemaId": "s_max_dates",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_first", "primitive": "date", "control": "date" },
      { "fieldId": "f_second", "primitive": "date", "control": "date" }
    ],
    "rules": [
      {
        "ruleId": "r_max",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.max",
        "expr": "max([f_first, f_second]) == date \"2026-06-30\""
      }
    ],
    "messages": { "m.max": { "en": "The later date is not 2026-06-30." } }
  },
  "input": { "values": { "f_first": "2026-01-31", "f_second": "2026-06-30" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### A missing element makes the maximum unknown

```axiom-schema
{
  "schema": {
    "schemaId": "s_max_missing",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_a", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_b", "primitive": "decimal", "control": "decimal" }
    ],
    "rules": [
      {
        "ruleId": "r_max",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.max",
        "expr": "max([f_a, f_b]) >= decimal \"0\""
      }
    ],
    "messages": { "m.max": { "en": "The largest value is below zero." } }
  },
  "input": { "values": { "f_a": "10" } },
  "env": { "tier": "server" },
  "expect": { "status": "UNKNOWN" }
}
```

## See also

- [All built-in functions](./README.md)
- [`min`](./min.md) (returns the smallest value)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

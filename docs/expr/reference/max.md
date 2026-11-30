# `max`

The largest value in a list. It is the mirror of `min`: the same orderable domains, the same
`UNKNOWN` for an empty list, and the element's own domain as its result.

- **Signature:** `max(xs: list<T>) -> T`, `max(x in xs: expr) -> T`
- **When an operand is undetermined:** Any undetermined element answers `UNKNOWN`, and so does an empty list.
- **Errors raised:** `UNDECIDED_AGGREGATE` is a compile warning when the declaration cannot prove the list non-empty; it does not refuse the document.
- **Normative clauses:** `EXPR-6.1.9`, `EXPR-10.2.2`

`T` must be an orderable type: `integer`, `decimal`, `string`, `date`, `instant`, `time`, `money`,
`quantity`, or `duration`.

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

`max` keeps the date domain, so a list of dates answers a date and compares to a date literal:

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

- [Every built-in](./README.md)
- [`min`](./min.md), the other extremum
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

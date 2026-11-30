# `min`

The smallest value in a list. It is the aggregate for "the lowest reading recorded", and it keeps the
element's own domain: a list of decimals answers a `decimal`, a list of dates answers a `date`.

- **Signature:** `min(xs: list<T>) -> T`, `min(x in xs: expr) -> T`
- **When an operand is undetermined:** Any undetermined element answers `UNKNOWN`, and so does an empty list — there is no smallest element of nothing.
- **Errors raised:** `UNDECIDED_AGGREGATE` is a compile warning when the declaration cannot prove the list non-empty; it does not refuse the document. An unorderable element is `TYPE_MISMATCH` at compile time.
- **Normative clauses:** `EXPR-6.1.9`, `EXPR-10.2.2`

`T` must be an orderable type: `integer`, `decimal`, `string`, `date`, `instant`, `time`, `money`,
`quantity`, or `duration`.

## Examples

### The smallest of a literal list

```axiom-schema
{
  "schema": {
    "schemaId": "s_min_pair",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_a", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_b", "primitive": "decimal", "control": "decimal" }
    ],
    "rules": [
      {
        "ruleId": "r_min",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.min",
        "expr": "min([f_a, f_b]) == decimal \"2\""
      }
    ],
    "messages": { "m.min": { "en": "The smallest value is not 2." } }
  },
  "input": { "values": { "f_a": "2", "f_b": "8" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### The smallest member of every row

```axiom-schema
{
  "schema": {
    "schemaId": "s_min_rows",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_lines",
        "primitive": "array",
        "rowKey": { "mode": "natural", "fieldId": "f_line" },
        "fields": [
          { "fieldId": "f_line", "primitive": "string", "control": "text" },
          { "fieldId": "f_amount", "primitive": "decimal", "control": "decimal" }
        ]
      }
    ],
    "rules": [
      {
        "ruleId": "r_min",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.min",
        "expr": "min(r in f_lines: r.f_amount) == decimal \"4.5\""
      }
    ],
    "messages": { "m.min": { "en": "The smallest line is not 4.5." } }
  },
  "input": {
    "values": {
      "f_lines": [
        { "f_line": "l1", "f_amount": "10.5" },
        { "f_line": "l2", "f_amount": "4.5" }
      ]
    }
  },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### An empty list has no smallest element

`min([])` is `UNKNOWN`, unlike `sum([])`, which is `0`. A minimum is a fact about an element, and an
empty list has none:

```axiom-schema
{
  "schema": {
    "schemaId": "s_min_empty",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_lines",
        "primitive": "array",
        "rowKey": { "mode": "natural", "fieldId": "f_line" },
        "fields": [
          { "fieldId": "f_line", "primitive": "string", "control": "text" },
          { "fieldId": "f_amount", "primitive": "decimal", "control": "decimal" }
        ]
      }
    ],
    "rules": [
      {
        "ruleId": "r_min",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.min",
        "expr": "min(r in f_lines: r.f_amount) >= decimal \"0\""
      }
    ],
    "messages": { "m.min": { "en": "The smallest line is below zero." } }
  },
  "input": { "values": { "f_lines": [] } },
  "env": { "tier": "server" },
  "expect": { "status": "UNKNOWN" }
}
```

## See also

- [Every built-in](./README.md)
- [`max`](./max.md), the other extremum
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

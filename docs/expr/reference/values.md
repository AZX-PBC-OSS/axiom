# `values`

The values a closed record states, in declaration order.

`values` is the companion of [`keys`](./keys.md): the record's declared members decide the order,
and a member the record omitted contributes no value because absence is not a value
(`EXPR-5.1.12`). A record whose members the artifact does not declare is *open*, and `values` is
refused with the expression that produced it.

The element type is the language's existing common type of the declared members. Members that
share a type — two `integer`s, an `integer` and a `decimal`, two amounts of one money spelling —
produce `list<T>`; members with no common type are refused at compile time, because a list whose
elements are sometimes text and sometimes a number has no domain an aggregate or comparison could
read. The rule is one rule: `integer` and `decimal` unify to `decimal`, money and quantity must
agree on their declared currency/scale and units, and a record holding text beside an integer is a
refusal.

- **Signature:** `values(record) -> list<T>`
- **When an operand is undetermined:** Propagates the sentinel unchanged. The empty value `null`
  is undecided, never an empty list.
- **Errors raised:** `TYPE_MISMATCH` at compile time for a non-record, an open record, or members
  with no common type; `ENGINE_ERROR` for a hand-built artifact that reaches the runtime with an
  open record.
- **Normative clauses:** `EXPR-7.1.8`, `EXPR-6.1.6`, `EXPR-5.1.12`

## Examples

### Sum every numeric column of a record

```axiom-schema
{
  "schema": {
    "schemaId": "s_values_record",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_totals",
        "primitive": "record",
        "fields": [
          { "fieldId": "f_a", "primitive": "integer", "control": "integer" },
          { "fieldId": "f_b", "primitive": "integer", "control": "integer" },
          { "fieldId": "f_c", "primitive": "integer", "control": "integer" }
        ]
      }
    ],
    "rules": [
      {
        "ruleId": "r_total",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.total",
        "expr": "sum(values(f_totals)) == 6"
      }
    ],
    "messages": { "m.total": { "en": "The total must be 6." } }
  },
  "input": { "values": { "f_totals": { "f_c": 3, "f_a": 1, "f_b": 2 } } },
  "env": {},
  "expect": { "status": "PASS" }
}
```

### Read the values in declaration order

```axiom-schema
{
  "schema": {
    "schemaId": "s_values_order",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_totals",
        "primitive": "record",
        "fields": [
          { "fieldId": "f_a", "primitive": "integer", "control": "integer" },
          { "fieldId": "f_b", "primitive": "integer", "control": "integer" }
        ]
      }
    ],
    "rules": [
      {
        "ruleId": "r_order",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.order",
        "expr": "values(f_totals) == [1, 2]"
      }
    ],
    "messages": { "m.order": { "en": "The record's values are out of order." } }
  },
  "input": { "values": { "f_totals": { "f_b": 2, "f_a": 1 } } },
  "env": {},
  "expect": { "status": "PASS" }
}
```

## See also

- [Every built-in](./README.md)
- [`keys`](./keys.md), the same members' names
- [`sum`](./sum.md), the fold a numeric record's values feed
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

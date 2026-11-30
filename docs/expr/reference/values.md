# `values`

Returns the populated field values of a closed record in schema declaration order.

Like [`keys`](./keys.md), `values` iterates over fields in schema declaration order. Omitted fields are skipped (`EXPR-5.1.12`). Open records without declared fields fail at compile time with `TYPE_MISMATCH`.

All declared fields of the record must share a common type so the returned list has a single element type `list<T>`. `integer` and `decimal` unify to `decimal`; `money` fields must match currency and scale; `quantity` fields must match units. Records mixing incompatible types (such as `string` and `integer`) fail at compile time with `TYPE_MISMATCH`.

- **Signature:** `values(record) -> list<T>`
- **When an operand is undetermined:** Propagates the sentinel unchanged. An explicit `null` evaluates to `UNKNOWN`.
- **Errors raised:** `TYPE_MISMATCH` at compile time for non-records, open records, or fields without a common type; `ENGINE_ERROR` at runtime if a hand-crafted artifact passes an open record.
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

- [All built-in functions](./README.md)
- [`keys`](./keys.md) (returns the declared field names)
- [`sum`](./sum.md) (sums numeric lists)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

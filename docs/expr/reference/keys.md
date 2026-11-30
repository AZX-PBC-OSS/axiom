# `keys`

Returns the declared field names of a closed record in schema declaration order.

A record is *closed* when the schema declares its fields: a `record` field, a row in a declared array, a comprehension row variable, or a `lookup`/`decide_keys` result. `keys` always returns all declared field names, even if some fields are omitted from the input data.

Open record context roots (whose fields are not declared in the schema) fail at compile time with `TYPE_MISMATCH`.

- **Signature:** `keys(record) -> list<string>`
- **When an operand is undetermined:** Propagates the sentinel unchanged. An explicit `null` evaluates to `UNKNOWN`.
- **Errors raised:** `TYPE_MISMATCH` at compile time for non-records or open records; `ENGINE_ERROR` at runtime if a hand-crafted artifact passes an open record.
- **Normative clauses:** `EXPR-7.1.7`, `EXPR-5.1.12`

## Examples

### Read declared fields of a record

```axiom-schema
{
  "schema": {
    "schemaId": "s_keys_record",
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
        "ruleId": "r_keys",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.keys",
        "expr": "keys(f_totals) == [\"f_a\", \"f_b\"]"
      }
    ],
    "messages": { "m.keys": { "en": "The record's columns changed." } }
  },
  "input": { "values": { "f_totals": { "f_b": 2, "f_a": 1 } } },
  "env": {},
  "expect": { "status": "PASS" }
}
```

Even though the input JSON lists `f_b` before `f_a`, `keys` returns `["f_a", "f_b"]` in schema declaration order so serialization order cannot affect evaluation.

### Read a row's columns inside an item rule

```axiom-schema
{
  "schema": {
    "schemaId": "s_keys_row",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_lines",
        "primitive": "array",
        "rowKey": { "mode": "natural", "fieldId": "f_code" },
        "fields": [
          { "fieldId": "f_code", "primitive": "string", "control": "text" },
          { "fieldId": "f_qty", "primitive": "integer", "control": "integer" }
        ]
      }
    ],
    "rules": [
      {
        "ruleId": "r_line_columns",
        "kind": "validate",
        "scope": "item",
        "fieldId": "f_lines",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.line_columns",
        "expr": "keys($it) == [\"f_code\", \"f_qty\"]"
      }
    ],
    "messages": { "m.line_columns": { "en": "A line has unknown columns." } }
  },
  "input": { "values": { "f_lines": [{ "f_code": "A", "f_qty": 2 }] } },
  "env": {},
  "expect": { "status": "PASS" }
}
```

## See also

- [All built-in functions](./README.md)
- [`values`](./values.md) (returns the populated values in the same order)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

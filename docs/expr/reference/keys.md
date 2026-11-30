# `keys`

The declared member names of a closed record, in declaration order.

A record is *closed* when the artifact states which members it has: a `record` field, a row of
a declared array, a row a comprehension binds, and a `lookup` or `decide_keys` result all say so.
`keys` is the answer to "which columns did this row state its type with", not "which members did
this value happen to carry": a declared member the record omitted is still a key.

A record-typed context root is *open* — the artifact declares no members for it — so `keys` is
refused at compile time and names the expression that produced the open type.

- **Signature:** `keys(record) -> list<string>`
- **When an operand is undetermined:** Propagates the sentinel unchanged. The empty value `null`
  is undecided, never an empty member list.
- **Errors raised:** `TYPE_MISMATCH` at compile time for a value that is not a closed record,
  naming the expression that produced an open type; `ENGINE_ERROR` for a hand-built artifact
  that reaches the runtime with an open record.
- **Normative clauses:** `EXPR-7.1.7`, `EXPR-5.1.12`

## Examples

### Read the columns a declared record declares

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

The submission spells its members in the reverse of the declaration. `keys` states the
declaration's order, so the order a host serialised the record cannot change the report.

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

- [Every built-in](./README.md)
- [`values`](./values.md), the values of the same members
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

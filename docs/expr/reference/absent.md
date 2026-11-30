# `absent`

Whether a path is genuinely absent — the record has no such member at all. It is the narrowest of the
three tests: `absent` is `false` for an explicit `null`, for an empty string and for a redacted path,
because each of those is a state the record or the overlay states.

- **Signature:** `absent(path) -> boolean`
- **When an operand is undetermined:** Never — a redacted or masked path answers `false`, because presence is unknown rather than confirmed absent.
- **Errors raised:** none at runtime.
- **Normative clauses:** `EXPR-9.1.5`

Use `present(p)` to ask "is there a value", `absent(p)` to ask "did the record never state this",
and `empty(p)` to ask "does the value have no content".

## Examples

### A path the record never stated is absent

```axiom-schema
{
  "schema": {
    "schemaId": "s_absent_missing",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_note", "primitive": "string", "control": "text" }
    ],
    "rules": [
      {
        "ruleId": "r_absent",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.absent",
        "expr": "absent(f_note)"
      }
    ],
    "messages": { "m.absent": { "en": "The note is present." } }
  },
  "input": { "values": {} },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### An empty string is not absent

```axiom-schema
{
  "schema": {
    "schemaId": "s_absent_empty_text",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_note", "primitive": "string", "control": "text" }
    ],
    "rules": [
      {
        "ruleId": "r_absent",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.absent",
        "expr": "absent(f_note)"
      }
    ],
    "messages": { "m.absent": { "en": "The note is present." } }
  },
  "input": { "values": { "f_note": "" } },
  "env": { "tier": "server" },
  "expect": { "status": "FAIL" }
}
```

### An explicit null is not absent

`absent` is `false` for a `null` the record holds: the member is stated and holds no value:

```axiom-schema
{
  "schema": {
    "schemaId": "s_absent_null",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_note", "primitive": "string", "control": "text" }
    ],
    "rules": [
      {
        "ruleId": "r_absent",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.absent",
        "expr": "absent(f_note)"
      }
    ],
    "messages": { "m.absent": { "en": "The note is present." } }
  },
  "input": { "values": { "f_note": null } },
  "env": { "tier": "server" },
  "expect": { "status": "FAIL" }
}
```

## See also

- [Every built-in](./README.md)
- [`present`](./present.md) and [`empty`](./empty.md)
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

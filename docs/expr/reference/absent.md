# `absent`

Checks whether a path is omitted from the record. Returns `false` for an explicit `null`, an empty string, or a redacted path.

- **Signature:** `absent(path) -> boolean`
- **When an operand is undetermined:** Never undetermined. Returns `false` for a redacted or masked path because absence cannot be confirmed.
- **Errors raised:** none at runtime.
- **Normative clauses:** `EXPR-9.1.5`

Use `present(p)` to check whether a value exists, `absent(p)` to check whether the key was omitted from the record, and `empty(p)` to check whether the value has no content.

## Examples

### An omitted path is absent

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

### An explicit `null` is not absent

`absent` returns `false` when the key exists with an explicit `null` value:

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

- [All built-in functions](./README.md)
- [`present`](./present.md) and [`empty`](./empty.md)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

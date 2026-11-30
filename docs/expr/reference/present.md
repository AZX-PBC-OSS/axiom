# `present`

Checks whether a path holds a non-null value. Uses presence metadata, so `""`, `0`, `false`, and `[]` all return `true`.

- **Signature:** `present(path) -> boolean`
- **When an operand is undetermined:** Never undetermined. Returns `false` when presence cannot be confirmed, including for redacted or masked paths.
- **Errors raised:** none at runtime.
- **Normative clauses:** `EXPR-9.1.4`, `EXPR-7.2.3`

`present(p)` returns `false` for an omitted path, an explicit `null`, or a redacted path. `absent(p)` returns `true` only when the path is omitted from the record. Use `present(p)` to test whether a value exists and [`empty`](./empty.md) to test whether a value has content (`""` is both present and empty).

## Examples

### An empty string is present

```axiom-schema
{
  "schema": {
    "schemaId": "s_present_empty_text",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_note", "primitive": "string", "control": "text" }
    ],
    "rules": [
      {
        "ruleId": "r_present",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.present",
        "expr": "present(f_note)"
      }
    ],
    "messages": { "m.present": { "en": "The note was never recorded." } }
  },
  "input": { "values": { "f_note": "" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### An absent path is not present

```axiom-schema
{
  "schema": {
    "schemaId": "s_present_absent",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_note", "primitive": "string", "control": "text" }
    ],
    "rules": [
      {
        "ruleId": "r_present",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.present",
        "expr": "present(f_note)"
      }
    ],
    "messages": { "m.present": { "en": "The note was never recorded." } }
  },
  "input": { "values": {} },
  "env": { "tier": "server" },
  "expect": { "status": "FAIL" }
}
```

### An explicit `null` is neither present nor absent

Both `present` and `absent` return `false` for an explicit `null` value:

```axiom-schema
{
  "schema": {
    "schemaId": "s_present_null",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_note", "primitive": "string", "control": "text" }
    ],
    "rules": [
      {
        "ruleId": "r_present",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.present",
        "expr": "not present(f_note) and not absent(f_note)"
      }
    ],
    "messages": { "m.present": { "en": "The note is not an explicit null." } }
  },
  "input": { "values": { "f_note": null } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

## See also

- [All built-in functions](./README.md)
- [`absent`](./absent.md) (checks whether a path is omitted)
- [`empty`](./empty.md) (checks whether a value has no content)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

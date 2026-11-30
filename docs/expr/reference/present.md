# `present`

Whether a path holds a value. It answers from presence metadata rather than the value, so an empty
string, `0`, `false` and `[]` are all *present*: the author recorded them, and "present" is not a
synonym for "truthy".

- **Signature:** `present(path) -> boolean`
- **When an operand is undetermined:** Never — the answer is a decided `false` where presence is merely unknown, including for a redacted or masked path.
- **Errors raised:** none at runtime.
- **Normative clauses:** `EXPR-9.1.4`, `EXPR-7.2.3`

`present(p)` is `false` for an absent path, an explicit `null` and a redacted path. `absent(p)` is
`true` only for a genuinely absent path, so the two are never both `true`. Neither is a content
test: `present(p)` says a value exists, while [`empty`](./empty.md) says it has content, so `""` is
present and empty.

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

### An explicit null is neither present nor absent

`present` and `absent` both answer `false` for a `null` the record holds explicitly: the path is
there, and it holds no value:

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

- [Every built-in](./README.md)
- [`absent`](./absent.md), the genuinely-absent test
- [`empty`](./empty.md), which answers whether the value has content
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

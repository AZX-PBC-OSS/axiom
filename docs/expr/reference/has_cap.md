# `has_cap`

Reports whether the host advertises a named capability. The host supplies the list as
`env.capabilities`; the engine reads it and nothing else. `has_cap` is a feature question, so a
field's access is decided by the host's overlay and never by this answer.

- **Signature:** `has_cap(name: string) -> boolean`
- **When an operand is undetermined:** An absent or `null` name answers `UNKNOWN`; an undetermined
  name propagates its own sentinel. A name the environment omits answers `false`.
- **Errors raised:** `ENGINE_ERROR` when the operand is not text, or when the call has other than
  one argument. A non-string operand is a `TYPE_MISMATCH` at compile time.
- **Normative clauses:** `EXPR-7.1.4`, `EXPR-6.1.10`

The capability names are the host's vocabulary. The engine defines no name, assigns no meaning to a
name and infers no access from one.

## Arguments

| Argument | Type | Meaning |
| --- | --- | --- |
| `name` | `string` | the capability flag the host lists in `env.capabilities` |

## Examples

### The host advertises the capability

`env.capabilities` lists `offline_export`, so the predicate passes:

```axiom-schema
{
  "schema": {
    "schemaId": "s_has_cap_listed",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [{ "fieldId": "f_export", "primitive": "boolean", "control": "checkbox" }],
    "messages": {
      "validate.cap": { "en": "This host cannot export the record." }
    },
    "rules": [
      {
        "ruleId": "r_cap",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_export",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.cap",
        "expr": "has_cap(\"offline_export\")"
      }
    ]
  },
  "input": { "values": { "f_export": true } },
  "env": { "tier": "server", "capabilities": ["offline_export"] },
  "expect": { "status": "PASS", "rules": { "r_cap": "PASS" } }
}
```

### An omitted capability answers false

The same document under an environment that lists no capability answers `false`, so the rule fails:

```axiom-schema
{
  "schema": {
    "schemaId": "s_has_cap_absent",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [{ "fieldId": "f_export", "primitive": "boolean", "control": "checkbox" }],
    "messages": {
      "validate.cap": { "en": "This host cannot export the record." }
    },
    "rules": [
      {
        "ruleId": "r_cap",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_export",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.cap",
        "expr": "has_cap(\"offline_export\")"
      }
    ]
  },
  "input": { "values": { "f_export": true } },
  "env": { "tier": "server" },
  "expect": { "status": "FAIL", "rules": { "r_cap": "FAIL" } }
}
```

### An absent name is undecided

A name read from a field the record does not hold is `UNKNOWN`, so an unanswered question never
reads as a missing feature:

```axiom-schema
{
  "schema": {
    "schemaId": "s_has_cap_unknown",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [{ "fieldId": "f_name", "primitive": "string", "control": "text" }],
    "messages": {
      "validate.cap": { "en": "This host cannot export the record." }
    },
    "rules": [
      {
        "ruleId": "r_cap",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.cap",
        "expr": "has_cap(f_name)"
      }
    ]
  },
  "input": { "values": {} },
  "env": { "tier": "server", "capabilities": ["offline_export"] },
  "expect": { "status": "UNKNOWN", "rules": { "r_cap": "UNKNOWN" } }
}
```

## See also

- [Every built-in](./README.md)
- [RBAC and access](../../integration/rbac-and-access.md), where the host's access overlay decides a
  field's access
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

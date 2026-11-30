# `has_cap`

Checks whether the evaluation environment advertises a capability name in `env.capabilities`. Capabilities are feature flags defined by your app; field-level access control is governed separately by access overlays.

- **Signature:** `has_cap(name: string) -> boolean`
- **When an operand is undetermined:** An omitted or `null` name returns `UNKNOWN`; an undetermined name propagates its sentinel. A string not present in `env.capabilities` returns `false`.
- **Errors raised:** `ENGINE_ERROR` at runtime for a non-string argument or wrong argument count; `TYPE_MISMATCH` at compile time for a non-string argument.
- **Normative clauses:** `EXPR-7.1.4`, `EXPR-6.1.10`

Capability names are application-defined strings. The engine defines no built-in capability names and derives no field permissions from them.

## Arguments

| Argument | Type | Description |
| --- | --- | --- |
| `name` | `string` | Capability flag to check against `env.capabilities` |

## Examples

### Capability present in the environment

`env.capabilities` includes `"offline_export"`, so the rule passes:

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

### Omitted capability returns `false`

When `env.capabilities` omits `"offline_export"`, `has_cap` returns `false` and the rule fails:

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

### Missing capability name returns `UNKNOWN`

Reading the capability name from an omitted field evaluates to `UNKNOWN`:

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

- [All built-in functions](./README.md)
- [RBAC and access](../../integration/rbac-and-access.md) (field-level access overlays)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

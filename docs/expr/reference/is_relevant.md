# `is_relevant`

Checks whether a field is active for the current record (visible, unmasked, and not hidden). Reads relevance metadata without reading the field value, so it always returns a boolean even when the value itself is unreadable.

- **Signature:** `is_relevant(path) -> boolean`
- **When an operand is undetermined:** Never undetermined. If a `visible` rule evaluates to `UNKNOWN` or `DEFERRED`, the field stays visible. Masked or hidden fields return `false`; all other fields return `true`.
- **Errors raised:** none at runtime.
- **Normative clauses:** `EXPR-9.1.6`

A field is not relevant when the access overlay masks or hides it, or when a `visible` rule targeting it evaluates to `FAIL`. Use `is_relevant` to avoid emitting validation messages about fields the user cannot see.

## Examples

### A field hidden by a visible rule is not relevant

```axiom-schema
{
  "schema": {
    "schemaId": "s_relevant_hidden",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_always", "primitive": "string", "control": "text" },
      { "fieldId": "f_hidden", "primitive": "string", "control": "text" }
    ],
    "rules": [
      {
        "ruleId": "r_hide",
        "kind": "visible",
        "scope": "field",
        "fieldId": "f_hidden",
        "evaluateOn": "client",
        "expr": "false"
      },
      {
        "ruleId": "r_relevant",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.relevant",
        "expr": "is_relevant(f_hidden) == false and is_relevant(f_always) == true"
      }
    ],
    "messages": { "m.relevant": { "en": "The hidden field is treated as relevant." } }
  },
  "input": { "values": { "f_always": "x" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### An undetermined `visible` rule leaves the field relevant

An undetermined `visible` rule keeps the field relevant and always returns a definite boolean:

```axiom-schema
{
  "schema": {
    "schemaId": "s_relevant_visible_unknown",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_always", "primitive": "string", "control": "text" },
      { "fieldId": "f_maybe", "primitive": "string", "control": "text" }
    ],
    "rules": [
      {
        "ruleId": "r_visible",
        "kind": "visible",
        "scope": "field",
        "fieldId": "f_maybe",
        "evaluateOn": "client",
        "expr": "f_always == \"show\""
      },
      {
        "ruleId": "r_relevant",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.relevant",
        "expr": "is_relevant(f_maybe)"
      }
    ],
    "messages": { "m.relevant": { "en": "The field is not relevant." } }
  },
  "input": { "values": {} },
  "env": { "tier": "server" },
  "expect": { "rules": { "r_relevant": "PASS" } }
}
```

## See also

- [All built-in functions](./README.md)
- [`present`](./present.md) and [`absent`](./absent.md) (presence checks)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

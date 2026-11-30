# `is_relevant`

Whether a field is in play for this record: visible, unmasked and not hidden. It reads relevance
metadata and never the value, so it answers a decided boolean even when the field's own value is
unreadable.

- **Signature:** `is_relevant(path) -> boolean`
- **When an operand is undetermined:** Never — a `visible` rule that is `UNKNOWN` or `DEFERRED` leaves the field visible, so a masked or hidden field is `false` and everything else is `true`.
- **Errors raised:** none at runtime.
- **Normative clauses:** `EXPR-9.1.6`

A field is not relevant when the access overlay masks or hides it, or when a `visible` rule that
names it decided `FAIL`. Use it to avoid showing a message about a field the author cannot see.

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

### An undecided visible rule leaves the field relevant

A `visible` rule that could not be decided does not make the field irrelevant: relevance is metadata,
and the question is never left undecided:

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

- [Every built-in](./README.md)
- [`present`](./present.md) and [`absent`](./absent.md), the presence tests
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

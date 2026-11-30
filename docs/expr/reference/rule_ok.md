# `rule_ok`

Returns the outcome of another rule in the same evaluation, lifted to a boolean: `PASS` is `true`,
`FAIL` is `false`, and `UNKNOWN` or `DEFERRED` stays undetermined. A gate item uses it to fold one
named rule instead of repeating the rule's expression.

- **Signature:** `rule_ok(ruleId: string) -> boolean`
- **When an operand is undetermined:** The named rule's `UNKNOWN` or `DEFERRED` propagates, so an
  undecided rule never reads as `false`.
- **Errors raised:** `UNKNOWN_IDENTIFIER` at compile time when the id names no declared rule;
  `RULE_REFERENCE` at compile time when the call appears outside a gate rule; `ENGINE_ERROR` at
  runtime for a cycle, or when the compiler did not reduce the argument to a quoted rule id.
- **Normative clauses:** `EXPR-15.1.7`, `EXPR-6.1.10`

The argument is a quoted rule id, because a rule id is artifact data rather than a value. A rule
that a `visible` rule hides answers `PASS`, so the fold asks about the form the respondent can see.
The rule's own result stays in the report.

A rule that can only be answered by reading a rule already in progress raises `ENGINE_ERROR`, so a
query never reads itself.

## Arguments

| Argument | Type | Meaning |
| --- | --- | --- |
| `ruleId` | a string literal | the `ruleId` of a rule this document declares |

## Examples

### A gate item folds a rule that passes

The gate item's expression is exactly `rule_ok("r_total")`, so the item reports the rule id it
folds. The total is within the limit, so the item and the gate pass:

```axiom-schema
{
  "schema": {
    "schemaId": "s_rule_ok_pass",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_ready",
    "fields": [{ "fieldId": "f_total", "primitive": "decimal", "control": "decimal" }],
    "messages": {
      "validate.total": { "en": "The total must be 1000 or less." },
      "gate.ready": { "en": "The record is not ready." },
      "gate.item.total": { "en": "The total is over the limit." }
    },
    "rules": [
      {
        "ruleId": "r_total",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_total",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.total",
        "expr": "f_total <= decimal \"1000\""
      },
      {
        "ruleId": "r_ready",
        "kind": "gate",
        "scope": "record",
        "evaluateOn": "client",
        "severity": "block",
        "messageKey": "gate.ready",
        "expr": "true",
        "gate": {
          "hard": true,
          "items": [
            { "itemId": "g_total", "messageKey": "gate.item.total", "expr": "rule_ok(\"r_total\")" }
          ]
        }
      }
    ],
    "layout": [{ "kind": "field", "fieldId": "f_total" }]
  },
  "input": { "values": { "f_total": "10" } },
  "env": { "tier": "server" },
  "expect": {
    "status": "PASS",
    "rules": { "r_total": "PASS", "r_ready": "PASS" },
    "gates": { "r_ready": "PASS" }
  }
}
```

### The folded rule fails, so the item fails

The same document with a total over the limit. `rule_ok` answers `false`, the item fails and the
gate fails:

```axiom-schema
{
  "schema": {
    "schemaId": "s_rule_ok_fail",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_ready",
    "fields": [{ "fieldId": "f_total", "primitive": "decimal", "control": "decimal" }],
    "messages": {
      "validate.total": { "en": "The total must be 1000 or less." },
      "gate.ready": { "en": "The record is not ready." },
      "gate.item.total": { "en": "The total is over the limit." }
    },
    "rules": [
      {
        "ruleId": "r_total",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_total",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.total",
        "expr": "f_total <= decimal \"1000\""
      },
      {
        "ruleId": "r_ready",
        "kind": "gate",
        "scope": "record",
        "evaluateOn": "client",
        "severity": "block",
        "messageKey": "gate.ready",
        "expr": "true",
        "gate": {
          "hard": true,
          "items": [
            { "itemId": "g_total", "messageKey": "gate.item.total", "expr": "rule_ok(\"r_total\")" }
          ]
        }
      }
    ],
    "layout": [{ "kind": "field", "fieldId": "f_total" }]
  },
  "input": { "values": { "f_total": "1200" } },
  "env": { "tier": "server" },
  "expect": {
    "status": "FAIL",
    "rules": { "r_total": "FAIL", "r_ready": "FAIL" },
    "gates": { "r_ready": "FAIL" }
  }
}
```

### The folded rule is undecided

A record with no total leaves the validation `UNKNOWN`. `rule_ok` propagates that answer, so the
gate item and the gate are `UNKNOWN` rather than `FAIL`:

```axiom-schema
{
  "schema": {
    "schemaId": "s_rule_ok_unknown",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_ready",
    "fields": [{ "fieldId": "f_total", "primitive": "decimal", "control": "decimal" }],
    "messages": {
      "validate.total": { "en": "The total must be 1000 or less." },
      "gate.ready": { "en": "The record is not ready." },
      "gate.item.total": { "en": "The total is over the limit." }
    },
    "rules": [
      {
        "ruleId": "r_total",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_total",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.total",
        "expr": "f_total <= decimal \"1000\""
      },
      {
        "ruleId": "r_ready",
        "kind": "gate",
        "scope": "record",
        "evaluateOn": "client",
        "severity": "block",
        "messageKey": "gate.ready",
        "expr": "true",
        "gate": {
          "hard": true,
          "items": [
            { "itemId": "g_total", "messageKey": "gate.item.total", "expr": "rule_ok(\"r_total\")" }
          ]
        }
      }
    ],
    "layout": [{ "kind": "field", "fieldId": "f_total" }]
  },
  "input": { "values": {} },
  "env": { "tier": "server" },
  "expect": {
    "status": "UNKNOWN",
    "rules": { "r_total": "UNKNOWN", "r_ready": "UNKNOWN" },
    "gates": { "r_ready": "UNKNOWN" }
  }
}
```

## See also

- [Every built-in](./README.md)
- [`rule_ok_in`](./rule_ok_in.md), the fold over one wizard step
- [`no_blocking`](./no_blocking.md), the blocking question over one rule kind
- [Rules and validation](../../authoring/rules-and-validation.md), including where a gate may use
  these folds
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

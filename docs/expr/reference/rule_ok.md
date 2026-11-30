# `rule_ok`

Reads the result of another rule in the same evaluation as a boolean: `PASS` becomes `true`, `FAIL` becomes `false`, and `UNKNOWN` or `DEFERRED` propagates as undetermined. Use `rule_ok` inside gate items to reference an existing rule without duplicating its expression.

- **Signature:** `rule_ok(ruleId: string) -> boolean`
- **When an operand is undetermined:** Propagates `UNKNOWN` or `DEFERRED` from the referenced rule.
- **Errors raised:** `UNKNOWN_IDENTIFIER` at compile time if `ruleId` is not declared; `RULE_REFERENCE` at compile time if called outside a `gate` rule; `ENGINE_ERROR` at runtime for cycles or non-literal arguments.
- **Normative clauses:** `EXPR-15.1.7`, `EXPR-6.1.10`

`ruleId` must be a string literal. Rules targeting fields hidden by a `visible` rule evaluate as `PASS` in `rule_ok` while keeping their own status in the evaluation report. Self-referential or cyclic rule queries raise `ENGINE_ERROR`.

## Arguments

| Argument | Type | Description |
| --- | --- | --- |
| `ruleId` | String literal | The `ruleId` of a rule declared in the schema |

## Examples

### Gate item referencing a passing rule

The gate item calls `rule_ok("r_total")`. Because `f_total` is within the limit, both `r_total` and the gate pass:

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

### Referenced rule fails

When `f_total` exceeds `1000`, `rule_ok("r_total")` returns `false`, failing both the gate item and the gate:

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

### Referenced rule is undetermined

When `f_total` is omitted, `r_total` evaluates to `UNKNOWN`. `rule_ok` propagates `UNKNOWN` to the gate item and gate:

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

- [All built-in functions](./README.md)
- [`rule_ok_in`](./rule_ok_in.md) (checks all rules in one wizard step)
- [`no_blocking`](./no_blocking.md) (checks all `block`-severity rules of one kind)
- [Rules and validation](../../authoring/rules-and-validation.md)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

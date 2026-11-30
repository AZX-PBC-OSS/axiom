# `no_blocking`

Checks whether any `block`-severity rule of a given kind blocks the record. Returns `true` when nothing of that kind blocks, and `false` when any matching rule fails or is undetermined. Use `no_blocking` in gate items to summarize a whole category of rules without listing each rule ID manually.

- **Signature:** `no_blocking(kind: string) -> boolean`
- **When an operand is undetermined:** Returns `false` if any `block`-severity rule of that kind evaluates to `UNKNOWN`, `DEFERRED`, or blocking `FAIL`. Branch outcomes (`FAIL` on `visible`, `required`, or `enabled` rules) do not block and leave the result `true`.
- **Errors raised:** `UNKNOWN_IDENTIFIER` at compile time if `kind` is not one of the eight rule kinds; `RULE_REFERENCE` at compile time if called outside a `gate` rule; `ENGINE_ERROR` at runtime for cycles or non-literal arguments.
- **Normative clauses:** `EXPR-15.1.7`, `EXPR-6.1.10`

Only rules with effective severity `block` are checked (`warn` and `info` rules are ignored). Pass one of the eight rule kinds as a string literal: `"validate"`, `"visible"`, `"required"`, `"enabled"`, `"compute"`, `"defaultCompute"`, `"gate"`, or `"screen"`.

Cyclic queries raise `ENGINE_ERROR`. The currently executing gate rule excludes itself, so `no_blocking("gate")` is valid inside a gate.

## Arguments

| Argument | Type | Description |
| --- | --- | --- |
| `kind` | String literal | One of `validate`, `visible`, `required`, `enabled`, `compute`, `defaultCompute`, `gate`, or `screen` |

## Examples

### No blocking rules fail

Because `r_total` passes, `no_blocking("validate")` returns `true` and the gate passes:

```axiom-schema
{
  "schema": {
    "schemaId": "s_no_blocking_pass",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_ready",
    "fields": [{ "fieldId": "f_total", "primitive": "decimal", "control": "decimal" }],
    "messages": {
      "validate.total": { "en": "The total must be 1000 or less." },
      "gate.ready": { "en": "The record is not ready." },
      "gate.item.total": { "en": "A validation blocks the record." }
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
            {
              "itemId": "g_blocking",
              "messageKey": "gate.item.total",
              "expr": "no_blocking(\"validate\")"
            }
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

### Blocking validation failure returns `false`

When `r_total` fails at `block` severity, `no_blocking("validate")` returns `false` and fails the gate:

```axiom-schema
{
  "schema": {
    "schemaId": "s_no_blocking_fail",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_ready",
    "fields": [{ "fieldId": "f_total", "primitive": "decimal", "control": "decimal" }],
    "messages": {
      "validate.total": { "en": "The total must be 1000 or less." },
      "gate.ready": { "en": "The record is not ready." },
      "gate.item.total": { "en": "A validation blocks the record." }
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
            {
              "itemId": "g_blocking",
              "messageKey": "gate.item.total",
              "expr": "no_blocking(\"validate\")"
            }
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

### Undetermined rule blocks the gate

When `f_total` is omitted, `r_total` evaluates to `UNKNOWN`. Because an undetermined `block`-severity rule is not proven to pass, `no_blocking("validate")` returns `false` and fails the gate:

```axiom-schema
{
  "schema": {
    "schemaId": "s_no_blocking_unknown",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_ready",
    "fields": [{ "fieldId": "f_total", "primitive": "decimal", "control": "decimal" }],
    "messages": {
      "validate.total": { "en": "The total must be 1000 or less." },
      "gate.ready": { "en": "The record is not ready." },
      "gate.item.total": { "en": "A validation blocks the record." }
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
            {
              "itemId": "g_blocking",
              "messageKey": "gate.item.total",
              "expr": "no_blocking(\"validate\")"
            }
          ]
        }
      }
    ],
    "layout": [{ "kind": "field", "fieldId": "f_total" }]
  },
  "input": { "values": {} },
  "env": { "tier": "server" },
  "expect": {
    "status": "FAIL",
    "rules": { "r_total": "UNKNOWN", "r_ready": "FAIL" },
    "gates": { "r_ready": "FAIL" }
  }
}
```

## See also

- [All built-in functions](./README.md)
- [`no_blocking_in`](./no_blocking_in.md) (checks blocking rules in one wizard step)
- [`rule_ok`](./rule_ok.md) (reads a single rule's outcome)
- [Rules and validation](../../authoring/rules-and-validation.md)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

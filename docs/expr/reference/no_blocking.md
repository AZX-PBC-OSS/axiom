# `no_blocking`

Answers whether any rule of one kind with effective severity `block` blocks the record. `false`
means a decision is missing or failed; `true` means nothing of that kind blocks. A gate item uses
it to ask a close-out question without listing the rules by hand.

- **Signature:** `no_blocking(kind: string) -> boolean`
- **When an operand is undetermined:** An `UNKNOWN`, `DEFERRED` or blocking `FAIL` makes the answer
  `false`, because nothing was decided or a decision failed. A `visible`, `required` or `enabled`
  `FAIL` states a branch and leaves the answer `true`.
- **Errors raised:** `UNKNOWN_IDENTIFIER` at compile time when the kind is not one of the eight rule
  kinds; `RULE_REFERENCE` at compile time when the call appears outside a gate rule;
  `ENGINE_ERROR` at runtime for a cycle, or when the compiler did not reduce the argument to a
  quoted kind.
- **Normative clauses:** `EXPR-15.1.7`, `EXPR-6.1.10`

Only a rule whose effective severity is `block` contributes; a `warn` or `info` rule never does. The
argument is one of `validate`, `visible`, `required`, `enabled`, `compute`, `defaultCompute`, `gate`
or `screen`, quoted.

A rule that can only be answered by reading a rule already in progress raises `ENGINE_ERROR`, so a
query never reads itself. The rule that evaluates the query is excluded from the fold, which is why
`no_blocking("gate")` is admissible inside a gate.

## Arguments

| Argument | Type | Meaning |
| --- | --- | --- |
| `kind` | a string literal | one of `validate`, `visible`, `required`, `enabled`, `compute`, `defaultCompute`, `gate`, `screen` |

## Examples

### Nothing blocks

The validation passes, so `no_blocking("validate")` answers `true` and the gate passes:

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

### A blocking failure answers false

The validation fails at block severity, so the fold answers `false`, the item fails and the gate
fails:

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

### An undecided rule blocks

No total leaves the validation `UNKNOWN`. The fold answers `false`, because an undecided check is
not a passed one; the gate fails while the validation itself reports `UNKNOWN`:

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

- [Every built-in](./README.md)
- [`no_blocking_in`](./no_blocking_in.md), the same question over one wizard step
- [`rule_ok`](./rule_ok.md), which returns the named rule's outcome rather than a fold
- [Rules and validation](../../authoring/rules-and-validation.md), including the severity fold
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

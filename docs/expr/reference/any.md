# `any`

At least one element of a list satisfies a predicate. It is the disjunction over a comprehension: a
decided `true` element wins, an undecided element leaves the answer undecided, and an empty list
returns `false` because no element satisfies anything.

- **Signature:** `any(xs: list<boolean>) -> boolean`, `any(x in xs: pred) -> boolean`
- **When an operand is undetermined:** An `UNKNOWN` or `DEFERRED` element makes the result that sentinel unless a decided `true` already wins; an absent or `null` list answers `UNKNOWN`.
- **Errors raised:** none at runtime; an empty list returns `false`.
- **Normative clauses:** `EXPR-10.2.1`, `EXPR-10.2.3`

## Examples

### One row satisfies the predicate

```axiom-schema
{
  "schema": {
    "schemaId": "s_any_pass",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_a", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_b", "primitive": "decimal", "control": "decimal" }
    ],
    "rules": [
      {
        "ruleId": "r_any",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.any",
        "expr": "any(x in [f_a, f_b]: x > decimal \"5\")"
      }
    ],
    "messages": { "m.any": { "en": "Neither amount is over 5." } }
  },
  "input": { "values": { "f_a": "2", "f_b": "8" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### No row satisfies the predicate

```axiom-schema
{
  "schema": {
    "schemaId": "s_any_fail",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_a", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_b", "primitive": "decimal", "control": "decimal" }
    ],
    "rules": [
      {
        "ruleId": "r_any",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.any",
        "expr": "any(x in [f_a, f_b]: x > decimal \"5\")"
      }
    ],
    "messages": { "m.any": { "en": "Neither amount is over 5." } }
  },
  "input": { "values": { "f_a": "2", "f_b": "3" } },
  "env": { "tier": "server" },
  "expect": { "status": "FAIL" }
}
```

### An empty list returns false

`any([])` returns `false` (so a `validate` rule over an empty list decides `FAIL`): nothing in the
list satisfies the predicate. This is the opposite identity of `all([])`, and the pair is why the
two names exist:

```axiom-schema
{
  "schema": {
    "schemaId": "s_any_empty",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_codes", "primitive": "array", "control": "tags", "rowKey": { "mode": "assigned" }, "items": { "primitive": "string" } }
    ],
    "rules": [
      {
        "ruleId": "r_any",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.any",
        "expr": "any(x in f_codes: x == \"approve\")"
      }
    ],
    "messages": { "m.any": { "en": "No code approves the record." } }
  },
  "input": { "values": { "f_codes": [] } },
  "env": { "tier": "server" },
  "expect": { "status": "FAIL" }
}
```

## See also

- [Every built-in](./README.md)
- [`all`](./all.md), the conjunction over the same predicate
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

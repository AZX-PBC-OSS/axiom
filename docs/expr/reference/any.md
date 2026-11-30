# `any`

Returns `true` if at least one element in a list satisfies a predicate. A `true` element wins over undetermined elements, an undetermined element propagates if no element is `true`, and an empty list returns `false`.

- **Signature:** `any(xs: list<boolean>) -> boolean`, `any(x in xs: pred) -> boolean`
- **When an operand is undetermined:** Propagates `UNKNOWN` or `DEFERRED` unless another element evaluates to `true`. An omitted or `null` list returns `UNKNOWN`.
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

### An empty list returns `false`

`any([])` returns `false` (so a `validate` rule over an empty list evaluates to `FAIL`) because no element satisfies the predicate:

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

- [All built-in functions](./README.md)
- [`all`](./all.md) (logical AND across list elements)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

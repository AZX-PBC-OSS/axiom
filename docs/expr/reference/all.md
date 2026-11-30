# `all`

Returns `true` if every element in a list satisfies a predicate. Uses four-valued logic so a missing value inside the list yields `UNKNOWN` unless another element evaluates to `false`.

- **Signature:** `all(xs: list<boolean>) -> boolean`, `all(x in xs: pred) -> boolean`
- **When an operand is undetermined:** Propagates `UNKNOWN` or `DEFERRED` unless another element evaluates to `false`. An omitted or `null` list returns `UNKNOWN`.
- **Errors raised:** none at runtime; an empty list returns `true`.
- **Normative clauses:** `EXPR-10.2.1`, `EXPR-10.2.3`

## Examples

### Every row passes

```axiom-schema
{
  "schema": {
    "schemaId": "s_all_pass",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_a", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_b", "primitive": "decimal", "control": "decimal" }
    ],
    "rules": [
      {
        "ruleId": "r_all",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.all",
        "expr": "all(x in [f_a, f_b]: x > decimal \"0\")"
      }
    ],
    "messages": { "m.all": { "en": "An amount is not positive." } }
  },
  "input": { "values": { "f_a": "2", "f_b": "8" } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### One failing row fails the result

```axiom-schema
{
  "schema": {
    "schemaId": "s_all_fail",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_a", "primitive": "decimal", "control": "decimal" },
      { "fieldId": "f_b", "primitive": "decimal", "control": "decimal" }
    ],
    "rules": [
      {
        "ruleId": "r_all",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.all",
        "expr": "all(x in [f_a, f_b]: x > decimal \"0\")"
      }
    ],
    "messages": { "m.all": { "en": "An amount is not positive." } }
  },
  "input": { "values": { "f_a": "2", "f_b": "0" } },
  "env": { "tier": "server" },
  "expect": { "status": "FAIL" }
}
```

### An empty list is vacuously true

`all([])` returns `true` (so a `validate` rule over an empty list evaluates to `PASS`) because no element fails the predicate. Use `minItems` on the array field when you need at least one item.

```axiom-schema
{
  "schema": {
    "schemaId": "s_all_empty",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_codes", "primitive": "array", "control": "tags", "rowKey": { "mode": "assigned" }, "items": { "primitive": "string" } }
    ],
    "rules": [
      {
        "ruleId": "r_all",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.all",
        "expr": "all(x in f_codes: x != \"skip\")"
      }
    ],
    "messages": { "m.all": { "en": "A code is skip." } }
  },
  "input": { "values": { "f_codes": [] } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### Missing lists return `UNKNOWN`

An omitted list evaluates to `UNKNOWN` because the list contents are unknown:

```axiom-schema
{
  "schema": {
    "schemaId": "s_all_absent",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_codes", "primitive": "array", "control": "tags", "rowKey": { "mode": "assigned" }, "items": { "primitive": "string" } }
    ],
    "rules": [
      {
        "ruleId": "r_all",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.all",
        "expr": "all(x in f_codes: x != \"skip\")"
      }
    ],
    "messages": { "m.all": { "en": "A code is skip." } }
  },
  "input": { "values": {} },
  "env": { "tier": "server" },
  "expect": { "status": "UNKNOWN" }
}
```

## See also

- [All built-in functions](./README.md)
- [`any`](./any.md) (logical OR across list elements)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)

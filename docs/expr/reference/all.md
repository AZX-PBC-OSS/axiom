# `all`

Every element of a list satisfies a predicate. `all` is the aggregate for "all of the rows pass", and
it folds the predicate's four outcomes with the lattice rather than filtering them: a missing reading
inside the list makes the whole answer `UNKNOWN`, never `true`.

- **Signature:** `all(xs: list<boolean>) -> boolean`, `all(x in xs: pred) -> boolean`
- **When an operand is undetermined:** An `UNKNOWN` or `DEFERRED` element makes the result that sentinel unless a decided `false` already wins; an absent or `null` list answers `UNKNOWN`.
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

### One row fails, so the fold fails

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

`all([])` returns `true` (so a `validate` rule over an empty list decides `PASS`): there is no
element that fails. An author who means "no items recorded" should use a `minItems` declaration,
not `all` over a list that may be empty.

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

### A missing list is not an empty list

An absent list answers `UNKNOWN`; the conjunction is undecided rather than vacuously true:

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

- [Every built-in](./README.md)
- [`any`](./any.md), the disjunction over the same predicate
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

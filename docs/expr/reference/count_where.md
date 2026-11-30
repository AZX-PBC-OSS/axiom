# `count_where`

How many elements satisfy a predicate. It is the aggregate to use for "how many rows are over the
limit", and it counts only decided `true` elements — a predicate that could not be decided makes the
count undecided rather than smaller.

- **Signature:** `count_where(x in xs: pred) -> integer`
- **When an operand is undetermined:** An `UNKNOWN` or `DEFERRED` element makes the result that sentinel; it never undercounts.
- **Errors raised:** none at runtime; a count over an empty list is `0`.
- **Normative clauses:** `EXPR-6.1.9`, `EXPR-10.1.3`

## Examples

### Count the rows that pass

```axiom-schema
{
  "schema": {
    "schemaId": "s_count_where",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_codes", "primitive": "array", "control": "tags", "rowKey": { "mode": "assigned" }, "items": { "primitive": "string" } }
    ],
    "rules": [
      {
        "ruleId": "r_count",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.count",
        "expr": "count_where(x in f_codes: x != \"skip\") == 2"
      }
    ],
    "messages": { "m.count": { "en": "There must be exactly two live codes." } }
  },
  "input": { "values": { "f_codes": ["a", "a", "skip"] } },
  "env": { "tier": "server" },
  "expect": { "status": "PASS" }
}
```

### Count where an undecided element keeps the count undecided

`count_where(r in f_rows: r.f_amount > decimal "0") == 0` is not `true` when the amounts are unreadable. The count
is `UNKNOWN`, so a comparison against `0` stays `UNKNOWN` rather than passing on a missing reading:

```axiom-schema
{
  "schema": {
    "schemaId": "s_count_where_unknown",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_rows", "primitive": "array", "rowKey": { "mode": "natural", "fieldId": "f_row" }, "fields": [ { "fieldId": "f_row", "primitive": "string", "control": "text" }, { "fieldId": "f_amount", "primitive": "decimal", "control": "decimal" } ] }
    ],
    "rules": [
      {
        "ruleId": "r_count",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "m.count",
        "expr": "count_where(r in f_rows: r.f_amount > decimal \"0\") == 0"
      }
    ],
    "messages": { "m.count": { "en": "No line is over zero." } }
  },
  "input": { "values": { "f_rows": [ { "f_row": "r1", "f_amount": "5" }, { "f_row": "r2" } ] } },
  "env": { "tier": "server" },
  "expect": { "status": "UNKNOWN" }
}
```

## See also

- [Every built-in](./README.md)
- [`count_distinct`](./count_distinct.md), which counts equality classes rather than matches
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)

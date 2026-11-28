# Computed fields

A computed field is a value the engine writes. The document declares the field and one writer rule;
a respondent never types the target, and the value the record arrived with is not an input to the
decision. A total, a reference number, a derived status and a server-computed stamp are the same
shape.

## Choose the rule kind

| Kind             | Who owns the value                 | A respondent may override |
| ---------------- | ---------------------------------- | ------------------------- |
| `compute`        | the rule, on every record          | never                     |
| `defaultCompute` | the rule, until an override exists | through `overrideFieldId` |

A field has one writer. Two rules writing one field are refused with `DUPLICATE_WRITER`, and a
writer that reads its own target is refused with `CYCLE_DETECTED`.

## The writer owns the value

The rule is the sole authority for its target. A stored total is not evidence about the lines it
once summed, so an arriving `f_total` of `999` is replaced by the computed value and the submission
carries the computed one. When the inputs are undetermined the rule produces no value: the result
status is `UNKNOWN` or `DEFERRED`, the report carries `value: null`, and the submission omits the
target. That omission is what separates "not known yet" from "zero".

## What the client sees

The field state names the writer, so a host does not have to infer it from the rules. A computed
field carries `systemComputed: true` and `fillable: false`. The access overlay's state still stands:
a `read_write` overlay leaves `access: "read_write"` and `writable: true`, and `fillable` stays
`false`. Paint the control by `fillable`; `access` alone admits a computed field.

A `server` writer is not evaluated on a device. On the client tier its result is `DEFERRED` with
`value: null`, the field's computation is `{ kind: "undetermined", status: "DEFERRED" }`, and the
submission omits the target until a server evaluates it.

`axiom-cli compile` targets `server` by default and keeps every rule. `axiom-cli compile --target
client` replaces each server-tier rule with a `DEFERRED` stub that keeps its id, kind, severity,
targets and message. The device therefore reports the check as deferred instead of silently running
server logic.

## A total over rows

`f_total` is computed from the line array. The writer is client-tier, so a device shows the total as
the respondent edits:

```axiom-schema
{
  "schema": {
    "schemaId": "s_computed_total",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_lines",
        "primitive": "array",
        "rowKey": { "mode": "natural", "fieldId": "f_line_code" },
        "fields": [
          { "fieldId": "f_line_code", "primitive": "string", "control": "text" },
          { "fieldId": "f_line_qty", "primitive": "integer", "control": "integer" },
          { "fieldId": "f_line_rate", "primitive": "decimal", "control": "decimal" }
        ]
      },
      { "fieldId": "f_total", "primitive": "decimal", "control": "decimal" }
    ],
    "rules": [
      {
        "ruleId": "r_total",
        "kind": "compute",
        "scope": "field",
        "fieldId": "f_total",
        "evaluateOn": "client",
        "expr": "sum(r in f_lines: to_decimal(r.f_line_qty) * r.f_line_rate)"
      }
    ],
    "messages": {}
  },
  "input": {
    "values": {
      "f_lines": [
        { "f_line_code": "A", "f_line_qty": 2, "f_line_rate": "3.5" },
        { "f_line_code": "B", "f_line_qty": 1, "f_line_rate": "4.25" }
      ]
    }
  },
  "env": { "tier": "server" },
  "expect": {
    "status": "PASS",
    "rules": { "r_total": "PASS" },
    "submission": {
      "f_lines": [
        { "f_line_code": "A", "f_line_qty": 2, "f_line_rate": "3.5" },
        { "f_line_code": "B", "f_line_qty": 1, "f_line_rate": "4.25" }
      ],
      "f_total": "11.25"
    }
  }
}
```

A money total multiplies minor units and converts once; the
[cookbook's line-total recipe](../expr/cookbook.md#line-totals-and-a-grand-total) states that
expression.

## A server-computed reference

A reference derived from server-held data belongs on the server. On the client the rule defers, the
field holds no value, and the submission omits it:

```axiom-schema
{
  "schema": {
    "schemaId": "s_computed_reference",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_name", "primitive": "string", "control": "text" },
      { "fieldId": "f_reference", "primitive": "string", "control": "text" }
    ],
    "rules": [
      {
        "ruleId": "r_reference",
        "kind": "compute",
        "scope": "field",
        "fieldId": "f_reference",
        "evaluateOn": "server",
        "expr": "concat(\"INT-\", f_name)"
      }
    ],
    "messages": {}
  },
  "input": { "values": { "f_name": "Ada" } },
  "env": { "tier": "client" },
  "expect": {
    "status": "DEFERRED",
    "rules": { "r_reference": "DEFERRED" },
    "submission": { "f_name": "Ada" }
  }
}
```

## Defaults a respondent can override

`defaultCompute` writes a default and keeps the respondent's value once one exists. Declare
`overrideFieldId` naming a companion field on the same row or record. While that companion is absent
or `null` the default applies; any value of it the evaluation can read, that is decided and not
`null`, activates the override, and then the field keeps the value the record already holds. A later
recompute does not clobber it, and the default rule reports the kept value.

The engine looks for no member inside the companion and interprets no member name, so the companion
is any value you can read: a string `"manual"`, an `integer` turn number, a `record`. An auditable
override is therefore yours to declare. Make the companion a `record` carrying
`original_computed`, `reason_code`, `note` and `overridden_by`, capture those members in your own
form, and authorise the act that wrote them. The engine derives neither the original value nor the
actor.

A companion this device may not read leaves the default unapplied, because the engine cannot tell
whether an override is active. The companion persists exactly when it is part of the hydrated,
synced or replayed record, which is what makes a hydrate, a sync and a replay keep the override.

## One row at a time

A member of an array holds one value per row, so a writer that addresses a member takes
`scope: "item"`, `fieldId` naming the top-level array, and `targetFieldId` naming the member:

```text
{ "ruleId": "r_row_total", "kind": "compute", "scope": "item",
  "fieldId": "f_lines", "targetFieldId": "f_line_total",
  "evaluateOn": "client", "expr": "$it.f_line_qty * $it.f_line_rate" }
```

The row's `rowKey` addresses the result. A natural key is in the record; an `assigned` key comes
from the host's `idFactory`, and an item writer whose row cannot be identified stays undetermined.
A writer outside `item` scope that names a row member is refused with `INVALID_RULE_SCOPE`.

## Prove it before publishing

A writer needs the same evidence as any other rule: one case that produces a value and one that
produces `UNKNOWN`. A money expectation is the wire object `{ minor, currency, scale }`. The
[publishing page](./publishing.md#a-worked-compute-case) has the worked money case and the
`verifyPublishReadiness` call that executes it.

## See also

- [Rules and validation](./rules-and-validation.md), the eight kinds and their outcome tables
- [Arrays and row keys](./arrays-and-row-keys.md), for `scope: "item"` and row identity
- [Publishing](./publishing.md), for the cases a writer needs
- [Expr guide: computed values](../expr/guide.md#12-computed-values), for the report and submission
  rules

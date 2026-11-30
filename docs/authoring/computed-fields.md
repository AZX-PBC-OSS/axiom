# Computed fields

A computed field's value is produced by the evaluation engine instead of typed by the user. Declare the field in `fields[]` and attach a single `compute` or `defaultCompute` rule to it. Totals, generated reference numbers, derived statuses, and server-side timestamps all use this pattern.

## Choose the rule kind

| Kind             | Who controls the value             | Can the user override it?  |
| ---------------- | ---------------------------------- | -------------------------- |
| `compute`        | The rule, on every evaluation      | No                         |
| `defaultCompute` | The rule, until an override is set | Yes, via `overrideFieldId` |

Each target field can have at most one writer rule. Attaching two writer rules to the same field fails compilation with `DUPLICATE_WRITER`, and referencing the target field inside its own expression fails with `CYCLE_DETECTED`.

## The writer owns the value

For a `compute` rule, the engine always recalculates the field from its inputs. If an incoming record contains a stale value such as `f_total: "999"`, the engine ignores it, writes the newly computed value, and emits the computed value in the submission.

When any input is missing or unreadable, the rule produces `UNKNOWN` or `DEFERRED`, records `value: null` in the rule result, and omits the field from the submission. Omitting the field keeps "not yet computable" distinct from `0`, `false`, or `""`.

## What the client sees

Field state metadata explicitly marks computed fields so your UI does not have to inspect rules:

- `systemComputed` is `true`.
- `fillable` is `false`.

Access overlays remain independent: even if an overlay grants `access: "read_write"` (`writable: true`), `fillable` stays `false`. Use `fillable` to decide whether to render an editable input.

A `server`-tier `compute` rule never executes on a client device. On the client tier, its rule status is `DEFERRED` with `value: null`, the field's computation state is `{ kind: "undetermined", status: "DEFERRED" }`, and the submission omits the field until the server evaluates it.

By default, `axiom-cli compile` targets `server` and keeps every rule intact. Running `axiom-cli compile --target client` replaces each `evaluateOn: "server"` rule with a `DEFERRED` stub that keeps its ID, kind, severity, targets, and message key while stripping the expression.

## A total over rows

In this example, `f_total` sums quantity times rate across every row in `f_lines`. Because `evaluateOn` is `"client"`, browsers and mobile apps recalculate the total live as the user edits rows:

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

For `money` totals, multiply minor units and convert once at the end. See the [cookbook's line-total recipe](../expr/cookbook.md#line-totals-and-a-grand-total) for the exact expression.

## A server-computed reference

When a computed value relies on server-only logic or data, set `evaluateOn: "server"`. On the client tier, the rule evaluates to `DEFERRED` and the field is omitted from the submission:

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

## Defaults a user can override

Use `defaultCompute` when you want the engine to suggest a calculated value while still letting the user override it. Set `overrideFieldId` to reference a companion field on the same record or array row:

- While the companion field is omitted or `null`, the `defaultCompute` rule writes its calculated default.
- As soon as the companion field holds any readable, non-null value, the override is active and the target field keeps its existing user value across future recalculations.

The engine does not require any specific shape or property names inside the companion field. It can be a string like `"manual"`, an integer, or a structured `record`. To build an auditable override trail, define the companion as a `record` containing `original_computed`, `reason_code`, `note`, and `overridden_by`, capture those fields in your form, and authorize the write on your backend. The engine does not populate the original value or actor automatically.

If the companion field is redacted from the client, the engine cannot determine whether an override is active, so it leaves the default unapplied. Because the companion field is stored inside the record itself, overrides automatically persist across hydration, sync, and replay.

## One row at a time

To compute a field inside each row of an array, set `scope: "item"`, put the top-level array ID in `fieldId`, and put the row member field ID in `targetFieldId`:

```text
{ "ruleId": "r_row_total", "kind": "compute", "scope": "item",
  "fieldId": "f_lines", "targetFieldId": "f_line_total",
  "evaluateOn": "client", "expr": "$it.f_line_qty * $it.f_line_rate" }
```

Each row's result is keyed by its `rowKey`. Natural keys come from the row's key field; `assigned` keys come from your app's `idFactory`. If a row cannot be identified, its item computation stays undetermined. Targeting an array member field from outside `item` scope fails compilation with `INVALID_RULE_SCOPE`.

## Prove it before publishing

Like other rules, a `compute` or `defaultCompute` rule needs test evidence covering both outcomes: one case that computes a value and one case that evaluates to `UNKNOWN`. When asserting a `money` result, provide the full JSON object `{ minor, currency, scale }`. See [Publishing: a worked compute case](./publishing.md#a-worked-compute-case) for a complete money example and `verifyPublishReadiness` call.

## See also

- [Rules and validation](./rules-and-validation.md): all eight rule kinds and outcome tables.
- [Arrays and row keys](./arrays-and-row-keys.md): `scope: "item"` and row identity.
- [Publishing](./publishing.md): required test coverage for computed rules.
- [Expr guide: computed values](../expr/guide.md#12-computed-values): detailed report and submission behavior.

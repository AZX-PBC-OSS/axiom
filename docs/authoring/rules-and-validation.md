# Rules and validation

A rule attaches a named condition to a field, an array, an array row, or the entire record. Every rule has a **kind** (what it controls), a **scope** (what it targets), a **tier** (where it runs), and an expression.

Every rule evaluates to one of four outcomes. Understanding the difference between the two undecided outcomes (`UNKNOWN` and `DEFERRED`) is essential when writing forms that work across devices and servers:

| Outcome    | Meaning                                                                  | How to interpret it          |
| ---------- | ------------------------------------------------------------------------ | ---------------------------- |
| `PASS`     | The check ran and succeeded                                              | Requirement is satisfied     |
| `FAIL`     | The check ran and failed                                                 | Requirement is not satisfied |
| `UNKNOWN`  | The check could not run because a local value is missing or unreadable   | Cannot be determined locally |
| `DEFERRED` | The check runs on the server, or its input was withheld from this device | Pending server evaluation    |

`UNKNOWN` takes precedence over `DEFERRED`: if an expression depends on both a missing local value and a deferred server check, the outcome is `UNKNOWN`. That ensures a missing local field is never hidden behind a server check. For the normative specification, see [`spec/semantics/rules-v1.md`](../../spec/semantics/rules-v1.md).

## The eight kinds

| Kind             | What it controls                            | On `PASS`                                                                                          | On `FAIL`                                                       | On `UNKNOWN` / `DEFERRED`                                                                                                                 |
| ---------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `validate`       | Whether a value is valid                    | Nothing reported                                                                                   | Reports a violation at the rule's `severity`                    | `UNKNOWN` blocks at `block` severity; `DEFERRED` hands off to the server and allows client submission                                     |
| `visible`        | Whether targets render                      | Targets are shown                                                                                  | Targets (and any nested fields) are hidden                      | Both keep targets **visible** so undetermined values are never hidden                                                                     |
| `required`       | When a value is required                    | Checks presence: omitted or `null` is missing; `""`, `false`, `0`, `[]`, and `{}` count as present | Field is optional                                               | `UNKNOWN` treats the field as optional and logs `REQUIRED_UNKNOWN`; `DEFERRED` stays optional on the client and is enforced on the server |
| `enabled`        | Whether a control is editable               | Control is enabled                                                                                 | Control is disabled                                             | Both disable the control as a safety default (v1 has no override to keep it enabled)                                                      |
| `compute`        | A value calculated by the engine            | Writes the computed value                                                                          | Not applicable                                                  | Writes `null` and records `UNKNOWN` or `DEFERRED` (omits the field from submission instead of writing `0`, `false`, or `""`)              |
| `defaultCompute` | A calculated default the user can override  | Writes the default while no override is active                                                     | Not applicable                                                  | Writes `null`; user overrides survive hydrate, sync, and replay                                                                           |
| `gate`           | A combined readiness check built from items | Gate passes                                                                                        | Gate reports `FAIL` and blocks at `block` severity              | `UNKNOWN` records `UNDETERMINED` at the gate's effective severity; `DEFERRED` flags for the server and allows client submission           |
| `screen`         | A five-state review decision                | `SCREEN_PASS`                                                                                      | `SCREEN_FAIL` or `SCREEN_REFER`; both report rule status `FAIL` | `UNKNOWN` and `DEFERRED` report their own status and outrank decided states                                                               |

Only blocking outcomes affect `report.status`. For `visible`, `required`, and `enabled` rules, a `FAIL` outcome simply selects a normal branch (the field is hidden, optional, or disabled) and does not count as a validation failure. By contrast, `UNKNOWN` and `DEFERRED` on those rule kinds do affect `report.status` because the branch could not be determined.

**Use `evaluateReadiness()` or `submissionVerdict()` to gate submission.** `report.status` summarizes rule outcomes only. Array `minItems` limits, media constraints, `rowsFrom` mismatches, missing required values, and fields inside hidden sections can all affect whether a form is submittable independently of `report.status`. Check `evaluateReadiness()` (`verdict`, `blockers`, and `undeterminedChecks`) or `submissionVerdict().outcome` to decide whether to allow submission.

## Scopes

| Scope    | Target              | Required properties                                                                       |
| -------- | ------------------- | ----------------------------------------------------------------------------------------- |
| `field`  | One field           | `fieldId`                                                                                 |
| `record` | The entire record   | None (`visible` and `enabled` rules may optionally target multiple fields via `fieldIds`) |
| `array`  | An array as a whole | `fieldId` referencing the array                                                           |
| `item`   | One row of an array | `fieldId` referencing a top-level array, plus `targetFieldId` for writers or constraints  |

Scope constraints enforced by the compiler:

- `visible` rules apply to whole field declarations and are rejected at `item` scope.
- `gate` and `screen` rules always run at `record` scope and report under their `ruleId`.
- `item` rules are only supported on top-level arrays. Placing an `item` rule on a nested array fails compilation with `INVALID_RULE_SCOPE` (flatten the array to the top level or remove the item rule). Row results are keyed by each row's `rowKey`, independently of array index.
- `compute` and `defaultCompute` rules targeting an array member field must use `scope: "item"` with the array in `fieldId` and the member field in `targetFieldId`. Targeting a row member from outside `item` scope fails compilation.

## Rule properties

| Property             | Purpose                                                                                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ruleId`             | Permanent, document-unique identifier. Stored reports and gate overrides reference it, so keep published IDs stable and avoid reusing them.                                                   |
| `kind`               | One of the eight rule kinds listed above.                                                                                                                                                     |
| `scope`              | One of the four scopes listed above.                                                                                                                                                          |
| `evaluateOn`         | `client` or `server`. Server rules return `DEFERRED` when evaluated on client devices.                                                                                                        |
| `severity`           | `block`, `warn`, or `info`. Required on `validate` rules; defaults to `block` on other kinds.                                                                                                 |
| `messageKey`         | A key declared in `messages`. Required on `validate`, `gate`, and `screen` rules.                                                                                                             |
| `params`             | Expressions bound to placeholders in `messageKey`. Unbound placeholders fail compilation.                                                                                                     |
| `withheldMessageKey` | A key declared in `messages` for the parameter-free sentence shown when a `params` expression reads a withheld value. Requires `messageKey` and a non-empty `params`; it may not interpolate. |
| `note`               | Internal engineering note explaining why the rule exists. Plain text (1 to 500 characters after trimming); never rendered or translated.                                                      |
| `testCases`          | Embedded test cases checked by `axiom-cli test`. See [Publishing](./publishing.md).                                                                                                           |
| `suggests`           | Optional guided fixes offered when a `validate` rule fails. See below and [Configurators](./configurators.md).                                                                                |

You do not author `reads[]` by hand. The compiler automatically extracts every `(fieldId, rowKey?)` read by each expression, including inside comprehensions, so `axiom-cli explain-deps` can report exact field and context dependencies.

## Messages when a value is withheld

When a `params` expression reads a value the reader may not see, such as a `write_only` field, a hidden field, or a value the server redacted, the engine omits the whole argument list and reports `paramsWithheld: true`. Without an authored sentence, the host's `onMissingArgument` handler and then its generic withheld copy provide the fallback, which tells the reader that a value is restricted but not which check it supports.

Declare `withheldMessageKey` beside the message to state that sentence yourself:

```json
"messageKey": "validate.amount_limit",
"withheldMessageKey": "validate.amount_limit.hidden",
"params": { "limit": "f_account_limit" }
```

The alternate is parameter-free by design: it may not interpolate anything, because the values it would read are the ones being withheld. The engine selects it only when the arguments are withheld, so a record whose values the reader can see still shows the primary sentence. Gate items and screen reasons declare the same member for their own messages, and a declared option declares `unavailableWithheldMessageKey` for its unavailable reason. Gate alternates and screen-reason alternates follow the same rule: they require a non-empty `params` block and a primary message.

## Where a note goes

Use the right channel depending on who needs to read the note:

- **`note` on a rule:** explains why a rule exists for future engineers. It takes plain text (1 to 500 characters after trimming), travels into the compiled artifact, and is excluded from `behaviorHash` and `reportHash` so editing a note never invalidates hashes or seals.
- **`descriptionKey` on a field:** explains a field to the end user. It is a localized message key from `messages` that renderers display on screen.
- **YAML comments:** explain file-level context (such as where a schema was cloned from or which migration created it). Comments are stripped during compilation and never enter the artifact.

Expressions themselves do not support inline comments because the compiler reprints expressions from the parsed AST. Put rule-specific rationale in `note`.

## Declarations that compile to rules

Common constraints can be declared directly on a field instead of writing a full rule object. The compiler generates a rule with a predictable ID for each declaration:

| Field declaration                  | Synthesized rule ID                                   |
| ---------------------------------- | ----------------------------------------------------- |
| `required: true` or `requiredWhen` | `r_<fieldId>_required`                                |
| `visibleWhen`                      | `r_<fieldId>_visible`                                 |
| `minimum` / `maximum`              | `r_<fieldId>_minimum` / `r_<fieldId>_maximum`         |
| `minLength` / `maxLength`          | `r_<fieldId>_min_length` / `r_<fieldId>_max_length`   |
| `minItems` / `maxItems`            | Direct cardinality check (does not synthesize a rule) |

Synthesized rules require the same branch test coverage as hand-written rules. Add test cases beside each declaration using `requiredTestCases`, `visibleWhenTestCases`, `minimumTestCases`, `maximumTestCases`, `minLengthTestCases`, or `maxLengthTestCases`. `minItems` and `maxItems` take no test-case property.

### Distinguishing required from non-blank

A `required` rule expression defines _when_ a field is required, and presence checks treat an empty string `""` as present. If you want to reject blank text:

- For a field that is always present, declare `minLength: 1` (with `minLengthMessageKey`).
- For a field that may be omitted, write a `validate` rule so missing values pass while `""` fails:

```text
absent(f_note) or len(f_note) > 0
```

Here, `absent(f_note)` allows an omitted field to pass while `len(f_note) > 0` rejects `""`. Avoid writing `empty(f_note) or len(f_note) > 0` because `empty` returns `true` for `""` as well as omitted fields, which would let blank strings pass. Writing `len(f_note) > 0` by itself also behaves differently because `len` returns `UNKNOWN` on an omitted field. See [Absence](./absence.md) for the complete comparison of all five record states.

An empty or whitespace-only `requiredWhen` or `visibleWhen` string fails compilation with `SCHEMA_INVALID`. Provide a valid expression, use `required: true` for always-required fields, or omit `visibleWhen` for always-visible fields.

## Alternatives to a failure

A `validate` rule can declare `suggests`, an ordered list of guided fixes your app can offer when the rule evaluates to `FAIL`. Each suggestion has a `labelKey` and one or more operations targeting declared fields: `value`, `null`, `remove`, `append`, or `removeRow`.

Suggestions are evaluated only when the rule returns `FAIL`. The evaluation report includes concrete JSON values so your app can apply a user's chosen fix directly without evaluating expressions itself. The engine never mutates values automatically, never clears invalid selections on its own, and never chains one accepted fix into another.

`suggests` is allowed only on `validate` rules (and on individual declared `options`, where suggestions appear on the readiness blocker). See [Configurators](./configurators.md) for full details on operations, access filtering, and compile errors.

## Gates and screens

A **gate** combines multiple check items into a single pass/fail decision. Each item defines an `itemId`, `messageKey`, `expr`, optional `params`, and optional `withheldMessageKey` for the case its arguments read a withheld value. Setting `hard: true` prevents any app-supplied override from bypassing the gate; non-hard gates accept an approved override passed into evaluation. Setting `activeWhen` allows a gate to deactivate conditionally: when inactive, it reports `active: false` with no item verdicts and skips reading its items' inputs.

Inside a gate expression, you can query other rules and wizard steps without repeating their expressions:

- `rule_ok(ruleId)`: checks whether a specific rule passed.
- `rule_ok_in(stepId)`: checks every rule belonging to a wizard step.
- `no_blocking(kind)`: checks whether any blocking rule of the given kind is failing (excluding the gate itself).
- `no_blocking_in(stepId)`: checks whether any blocking rule in a wizard step is failing.
- `required_in(stepId)`: checks whether every active `required` rule in a wizard step has a present value.

Referencing an undeclared step ID returns `ENGINE_ERROR` at runtime instead of passing vacuously. (The compiler checks that the argument is a quoted string and leaves step existence validation to runtime evaluation.) Gate overrides must be authorized by your backend and bound to the exact `inputHash`, `ruleHash`, and `behaviorHash`; if any hash drifts, the override is rejected.

A **screen** produces a five-state review decision where `SCREEN_REFER` means "requires human review." Outcomes combine by priority from highest to lowest: `UNKNOWN` > `DEFERRED` > `SCREEN_FAIL` > `SCREEN_REFER` > `SCREEN_PASS`. A `referWhen` expression contributes `SCREEN_REFER` when `true`, an undecided state when `UNKNOWN` or `DEFERRED`, and nothing when `false`. A `block`-severity screen blocks client submission on `SCREEN_FAIL` or `SCREEN_REFER`, marks the record undecided on `UNKNOWN`, and hands off to the server on `DEFERRED`.

Here is a complete example combining a `validate` rule and a `gate` rule:

```axiom-schema
{
  "schema": {
    "schemaId": "s_rules_example",
    "schemaVersion": 1,
    "exprVersion": 1,
    "primaryGateId": "r_ready",
    "messages": {
      "field.total": { "en": "Total" },
      "validate.total": { "en": "The total must be 1000 or less." },
      "gate.ready": { "en": "The record is not ready." },
      "gate.item.total": { "en": "The total is over the limit." }
    },
    "fields": [
      { "fieldId": "f_total", "primitive": "decimal", "control": "decimal", "labelKey": "field.total" }
    ],
    "rules": [
      {
        "ruleId": "r_total",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_total",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.total",
        "expr": "f_total <= decimal \"1000\"",
        "testCases": [
          { "caseId": "c_over", "values": { "f_total": "1200" }, "expected": "FAIL" },
          { "caseId": "c_within", "values": { "f_total": "10" }, "expected": "PASS" }
        ]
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
              "itemId": "g_total",
              "messageKey": "gate.item.total",
              "expr": "f_total <= decimal \"1000\""
            }
          ]
        }
      }
    ],
    "layout": [{ "kind": "field", "fieldId": "f_total" }]
  },
  "input": { "values": { "f_total": "10" } },
  "env": { "tier": "client" },
  "expect": { "status": "PASS", "rules": { "r_total": "PASS" }, "gates": { "r_ready": "PASS" } }
}
```

With `f_total` set to `"10"`, both rules pass. Changing `f_total` to `"1200"` causes `r_total` and gate item `g_total` to fail, changing the report status to `FAIL`.

## Tiers

Use `evaluateOn` to control where each rule executes:

- `evaluateOn: "client"` runs on both client devices and servers.
- `evaluateOn: "server"` runs only on the server. On a client device, it returns `DEFERRED` with a `DEFERRED_SERVER_CHECK` diagnostic so users can still finish and submit forms offline while the server enforces the rule on arrival. A record whose only non-passing checks are deferred server checks produces a client submission verdict of `SUBMIT`.

When shipping to browsers or mobile devices, compile two separate artifacts from the same source schema:

- **Server artifact** (`compile(source)` or `axiom-cli compile schema.json --target server`, the default): keeps all server-tier expressions and embedded test cases for backend evaluation and `verifyPublishReadiness`.
- **Client artifact** (`compile(source, { target: 'client' })` or `axiom-cli compile schema.json --target client`): replaces every `evaluateOn: "server"` rule with a `DEFERRED` stub and strips its expression, suggestions, and embedded test cases so server-only logic stays off client devices.

## Common compile errors

| Error code               | Cause                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `UNRESOLVED_MESSAGE_KEY` | A `messageKey` does not exist in `messages`.                                                                   |
| `MESSAGE_BINDING`        | A message placeholder is missing from `params`, or its expression has an incompatible type.                    |
| `DUPLICATE_WRITER`       | Two `compute` or `defaultCompute` rules target the same field or `(array, targetFieldId)` pair.                |
| `CYCLE_DETECTED`         | A computed rule reads its own target, or a `rule_ok` chain cycles back to the calling rule.                    |
| `INVALID_RULE_SCOPE`     | An `item` rule on a nested array, a `visible` rule at `item` scope, or an item writer missing `targetFieldId`. |
| `RULE_REFERENCE`         | A gate query function is used outside a `gate` rule, or references an undeclared rule or step.                 |
| `SIGNATURE_COVERAGE`     | A `digest` argument list differs from the signature's `covers` list, or omits `context.schema_version`.        |

## Reference

- [Rules specification](../../spec/semantics/rules-v1.md): normative rule definitions.
- [Expression author guide](../expr/guide.md): writing Axiom Expr by task.
- [Built-in reference index](../expr/reference/README.md): every Expr v1 built-in function.
- Gate and step query functions: [`rule_ok`](../expr/reference/rule_ok.md),
  [`no_blocking`](../expr/reference/no_blocking.md),
  [`rule_ok_in`](../expr/reference/rule_ok_in.md),
  [`no_blocking_in`](../expr/reference/no_blocking_in.md), and
  [`required_in`](../expr/reference/required_in.md).
- [Publishing](./publishing.md): required test evidence before release.
- [Diagnostics catalogue](../expr/diagnostics.md): every compile and runtime diagnostic code.

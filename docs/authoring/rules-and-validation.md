# Rules and validation

A rule is a named condition attached to a field, an array item, an array or the whole record. It
has a **kind** (what the condition decides), a **scope** (what it is about), a **tier** (where it
runs) and one expression. Every rule produces one of four outcomes, and the difference between
the two undecided outcomes is the most important idea in the language.

| Outcome    | Meaning                                                                     | What an author should assume |
| ---------- | --------------------------------------------------------------------------- | ---------------------------- |
| `PASS`     | The value was checked and is acceptable                                     | The requirement is met       |
| `FAIL`     | The value was checked and is not acceptable                                 | The requirement is not met   |
| `UNKNOWN`  | The check could not run because a local reading is missing or unreadable    | Nothing is known             |
| `DEFERRED` | The check belongs to the server, or its input was withheld from this device | Nothing is known yet         |

`UNKNOWN` beats `DEFERRED`: if a computation could be either, it is `UNKNOWN`. A missing local
reading must never hide behind a deferred server check. The normative table is
[`spec/semantics/rules-v1.md`](../../spec/semantics/rules-v1.md); this page is the task map.

## The eight kinds

| Kind             | It decides                                    | On `PASS`                                                                                                    | On `FAIL`                                                       | On `UNKNOWN` / `DEFERRED`                                                                                                                  |
| ---------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `validate`       | Whether a value is acceptable                 | nothing is reported                                                                                          | a violation at the declared severity                            | `UNKNOWN` is undecided and blocks at `block` severity; `DEFERRED` is a server handoff and does not block a client submit                   |
| `visible`        | Whether a target renders                      | the target shows                                                                                             | every target hides, and everything it declares hides with it    | both leave the target **visible**; hiding is never used to make an undetermined value disappear                                            |
| `required`       | The condition under which a value is required | the engine checks presence: absent or `null` is missing, while `''`, `false`, `0`, `[]` and `{}` are present | the requirement is not in force                                 | `UNKNOWN` fails optional and records `REQUIRED_UNKNOWN`; `DEFERRED` is optional on the client and enforced on the server                   |
| `enabled`        | Whether a control is open                     | the control is open                                                                                          | the control is disabled                                         | both disable it; v1 declares no authoring override for a safety shutoff                                                                    |
| `compute`        | A value the engine writes                     | the computed value is written                                                                                | not a writer outcome                                            | writes `null` and states `UNKNOWN` or `DEFERRED`; never writes `0`, `false` or `''` for an undecided computation                           |
| `defaultCompute` | A default a user may override                 | the default is written while no active override exists                                                       | not a writer outcome                                            | writes `null`; a user override survives hydrate, sync and replay                                                                           |
| `gate`           | A close-out decision composed from items      | the gate folds to pass                                                                                       | the gate reports `FAIL` and blocks at `block` severity          | `UNKNOWN` records `UNDETERMINED` at the gate's effective severity; `DEFERRED` is flagged for the server and does not block a client submit |
| `screen`         | A five-state review decision                  | `SCREEN_PASS`                                                                                                | `SCREEN_FAIL` or `SCREEN_REFER`; both report rule status `FAIL` | `UNKNOWN` and `DEFERRED` report their own status and outrank every decided state                                                           |

Only a result that **blocks** counts towards `report.status`. A `visible`, `required` or `enabled`
rule that fires on `FAIL` states a branch — the field is hidden, the requirement does not apply,
the control is closed — not a failure. `UNKNOWN` and `DEFERRED` do count for those kinds, because
nothing was decided.

`report.status` is the **rules fold**, never the admission answer. A declared `minItems`, a media
constraint, a `rowsFrom` mismatch, a missing `required` value or a field inside a hidden section can
block without failing a rule. Read `evaluateReadiness()` for the admission answer — `verdict`,
`blockers` and `undeterminedChecks` — or the `outcome` of `submissionVerdict()`; the report's `status`
can still say `PASS` when the record is not ready to submit.

## Scopes

| Scope    | The rule is about    | Required members                                                                     |
| -------- | -------------------- | ------------------------------------------------------------------------------------ |
| `field`  | one field            | `fieldId`                                                                            |
| `record` | the whole submission | none; a `visible`/`enabled` rule may instead name `fieldIds`                         |
| `array`  | the array as a whole | `fieldId` naming the array                                                           |
| `item`   | one row              | `fieldId` naming the top-level array, and `targetFieldId` for a writer or constraint |

A `visible` rule decides per declaration and is refused at `item` scope. `gate` and `screen` are
record rules and report under their `ruleId`, never per row. An `item` rule on an array declared
inside another array is refused with `INVALID_RULE_SCOPE`; the repair is to move the array to the
top level or remove the item rule. Row results carry the row's `rowKey`, never its position.

A `compute` or `defaultCompute` rule outside `item` scope that names a row member is refused: a
member holds one value per row, so a writer that addresses no row cannot say which row's value it
produced. The repair is `scope: "item"` with the array in `fieldId` and the member in
`targetFieldId`.

## Metadata every rule carries

| Member       | What it states                                                                                                                                           |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ruleId`     | Unique in the document and permanent. A gate override and a stored report reference it, so a published id is never reused for a different meaning.       |
| `kind`       | One of the eight names above.                                                                                                                            |
| `scope`      | One of the four names above.                                                                                                                             |
| `evaluateOn` | `client` or `server`. A server rule reports `DEFERRED` on a device.                                                                                      |
| `severity`   | `block`, `warn` or `info`; a `validate` rule must declare it, and an undeclared severity elsewhere is `block`.                                           |
| `messageKey` | A declared catalogue key. A `validate`, `gate` and `screen` rule require one.                                                                            |
| `params`     | Expressions that bind the message's arguments. A required argument that is not bound is a compile error.                                                 |
| `note`       | Why the rule exists, for the next engineer. Author-facing only: never rendered, never translated and no message key. 1 to 500 characters after trimming. |
| `testCases`  | The evidence a publish gate executes. See [Publishing](./publishing.md).                                                                                 |
| `suggests`   | The alternatives offered when a `validate` rule decides `FAIL`. See below and [Configurators](./configurators.md).                                       |

`reads[]` is derived, never authored. The compiler records every `(fieldId, rowKey?)` an
expression reads, including through a comprehension binder, so a dependency report can name the
fields and context roots a rule uses.

## Where a note goes

Writers need a place to say why a rule exists, and there are three channels. Use the one that
matches who the note is for:

- **`note` on the rule** — why the rule exists, for the next engineer. It is plain text of 1 to
  500 characters after trimming, it travels into the compiled artifact, and it is excluded from
  `behaviorHash` and `reportHash`, so annotating a rule cannot change a decision or a seal.
- **`descriptionKey`** — the respondent-facing description of a field. It is a catalogue key, so
  it is translated and rendered, and a respondent reads it.
- **A YAML comment in the authoring file** — a note about the file rather than any one rule: why
  this document was cloned, which migration it came from, who to ask. It never reaches an
  artifact.

An expression holds no comments because the printer rewrites it from the AST: a comment inside
one disappears on the first structural edit, which is why the reason a rule exists belongs in
`note` rather than beside the expression.

## Declarations that compile to rules

The common validations do not need a hand-written rule. These field members synthesize one with a
deterministic id, and each carries an evidence member of its own:

| Declaration                        | Synthesized rule                                    |
| ---------------------------------- | --------------------------------------------------- |
| `required: true` or `requiredWhen` | `r_<fieldId>_required`                              |
| `visibleWhen`                      | `r_<fieldId>_visible`                               |
| `minimum` / `maximum`              | `r_<fieldId>_minimum` / `r_<fieldId>_maximum`       |
| `minLength` / `maxLength`          | `r_<fieldId>_min_length` / `r_<fieldId>_max_length` |
| `minItems` / `maxItems`            | a decided cardinality fact, not a rule              |

The compiled artifact carries one rule per declaration even when the author wrote no rule. The
publish gate asks for the same two branches, and the cases sit beside the declaration in
`requiredTestCases`, `visibleWhenTestCases`, `minimumTestCases`, `maximumTestCases`,
`minLengthTestCases` or `maxLengthTestCases`. `minItems` and `maxItems` take no evidence member.

A `required` rule's expression is the **condition under which the value is required**, not a
presence test. `required` asks whether a value is present, and `''` is a value present on the
record, so a required note accepts an empty string. To refuse a blank answer, declare
`minLength: 1` when the field is always present; when the field may be absent, write a `validate`
so an absent value passes:

```text
absent(f_note) or len(f_note) > 0
```

`absent` lets the never-captured case pass; `len` refuses `""`. Because `empty` treats both `""`
and absent values as empty, `empty(f_note) or len(f_note) > 0` would accept blank text. Reading
`len(p) > 0` alone is not equivalent either, because an absent path makes `len` undetermined. Both
recipes follow the same distinction: `minLength: 1` refuses blank text on a captured value, while
the `validate` rule explicitly admits the absent case. The five record states — a value, `""`, an
explicit `null`, a never-captured reading, and a value withheld by the host — and what each test
returns on them are detailed in [Absence](./absence.md).

An empty or whitespace-only `requiredWhen` or `visibleWhen` is refused at the member as
`SCHEMA_INVALID`: it names no condition, so the generated rule would never state the requirement or
reveal the author meant. Write the condition, or use `required: true` for an always-required field
and remove `visibleWhen` for an always-shown one.

## Alternatives to a failure

A `validate` rule may state `suggests`, an ordered list of the alternatives a host may offer when
the rule decides `FAIL`. Each alternative has a `labelKey` and one or more operations, and every
operation names a binding the document declares: `value`, `null`, `remove`, `append` or
`removeRow`.

Alternatives are evaluated only on `FAIL`, and the report carries concrete wire values, so a host
applies data instead of compiling source text. The engine applies none of them: it never clears an
ineligible value, never assigns one on its own, and never chains an accepted alternative into a
second one. `suggests` is refused on every kind other than `validate`, because the other kinds state
a branch rather than a verdict. A declared option states its own alternatives, and they travel on
the readiness blocker instead of a rule result.

The operations, access filtering, and compile refusals are detailed in
[Configurators](./configurators.md).

## Gates and screens

A **gate** composes items. Each item has an `itemId`, a `messageKey`, an expression and optional
`params`. A hard gate refuses a host override; a non-hard gate accepts one the host approved and
passed in. A gate's `activeWhen` switches it off: an inactive gate reports `active: false` and no
item verdicts, because nothing it would have judged was read.

A gate can fold other rules without listing them by hand:

- `rule_ok(ruleId)` — the named rule's outcome.
- `rule_ok_in(stepId)` — every rule placed in that wizard step.
- `no_blocking(kind)` — whether any block rule of that kind blocks, excluding the asker.
- `no_blocking_in(stepId)` — the same question over one step.
- `required_in(stepId)` — whether every active `required` rule in the step has a present target.

A step id the artifact does not declare is refused with `ENGINE_ERROR` when the gate runs, never
folded as an empty set: silence must not read as permission. The compiler checks that the argument
is a quoted step id and leaves the declared-step check to the gate, so a misspelt id is a runtime
refusal rather than a compile diagnostic. A gate override is approved by the host, not the engine,
and carries the `inputHash`, `ruleHash` and `behaviorHash` it belongs to; a record whose hashes no
longer match is refused.

A **screen** is a five-state decision. `SCREEN_REFER` means “needs human review” and is distinct
from pass and fail. The five states fold highest first: `UNKNOWN` > `DEFERRED` > `SCREEN_FAIL` >
`SCREEN_REFER` > `SCREEN_PASS`. A `referWhen` condition contributes a referral when it holds, an
undecided state when it cannot be decided, and nothing when it fails. A block-severity screen
refuses a local submission on `SCREEN_FAIL` or `SCREEN_REFER`; `UNKNOWN` makes the record
undecided, and `DEFERRED` is a server handoff.

A worked validate-and-gate document:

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

The block compiles the document and evaluates the record. Change `f_total` to `"1200"` and the
validation fails, the gate item fails, and the report folds to `FAIL`.

## Tiers

`evaluateOn: "client"` ships the rule to the device; `evaluateOn: "server"` defers it to the
server. On a device, a server-tier rule reports `DEFERRED` with a `DEFERRED_SERVER_CHECK`
diagnostic, so a form can be completed offline and the server still enforces the rule when the
submission arrives. A clean record with a deferred server check has submission verdict `SUBMIT`,
because nothing the device can evaluate blocks; the server settles the deferred check on receipt.

Compile two artifacts from the same document when shipping to untrusted clients:

- **Server artifact** (the default: `compile(source)` or `axiom-cli compile schema.json --target server`):
  retains every server-tier expression and embedded test cases for backend evaluation and
  `verifyPublishReadiness`.
- **Client artifact** (`compile(source, { target: 'client' })` or
  `axiom-cli compile schema.json --target client`): replaces every `evaluateOn: "server"` rule with
  a `DEFERRED` stub and strips its expression, alternatives, and embedded test cases so server-only
  logic never ships to devices.

## What a compile refuses

| Refusal                  | Cause                                                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `UNRESOLVED_MESSAGE_KEY` | A `messageKey` no catalogue entry declares.                                                                |
| `MESSAGE_BINDING`        | A message argument the declaration does not bind, or a parameter of the wrong type.                        |
| `DUPLICATE_WRITER`       | Two writers own one `(array, target)` pair.                                                                |
| `CYCLE_DETECTED`         | A writer reads its own target, or a `rule_ok` chain reaches the asking rule.                               |
| `INVALID_RULE_SCOPE`     | An item rule on a nested array, a `visible` rule at item scope, or an item writer with no `targetFieldId`. |
| `RULE_REFERENCE`         | A fold reads the gate fold outside a gate rule, or names a rule or step the document does not declare.     |
| `SIGNATURE_COVERAGE`     | A `digest` list differs from the signature's `covers` list, or does not bind `context.schema_version`.     |

## Reference

- [Rules specification](../../spec/semantics/rules-v1.md) — the normative rule clauses.
- [Expression author guide](../expr/guide.md) — the expression language, by task.
- [Built-in reference index](../expr/reference/README.md) — every Expr v1 built-in function.
- Gate and step fold queries: [`rule_ok`](../expr/reference/rule_ok.md),
  [`no_blocking`](../expr/reference/no_blocking.md),
  [`rule_ok_in`](../expr/reference/rule_ok_in.md),
  [`no_blocking_in`](../expr/reference/no_blocking_in.md), and
  [`required_in`](../expr/reference/required_in.md).
- [Publishing](./publishing.md) — the evidence a rule needs before it ships.
- [Diagnostics catalogue](../expr/diagnostics.md) — every compile and runtime diagnostic code.

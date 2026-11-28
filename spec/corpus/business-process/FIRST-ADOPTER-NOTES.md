# The first-adopter fixtures

Three documents that are one journey — **request → schedule → assess** — written the way an
adopting team would write it. They are not ledger witnesses; they are authored-surface witnesses.
Each directory carries the corpus contract: authored `schema.json`, the CLI-compiled
`artifact.json`, the compiled `dataset.json` where it declares a table, `fixture.json` pins, and
`vector.json` whose `expectedReport` is what the runtime answers.

| Fixture | Scenario |
| --- | --- |
| `request-assessment` | applicant and property, a tenure branch that reveals the landlord fields, an appliance array whose every row must be complete, a progressive access-notes section |
| `book-visit` | a host-loaded timeslot inside a requested window, a capability-gated dispatch field, a computed days-until-visit |
| `site-visit` | per-measure eligibility computed from a decision table, a same-unit area total, a gate that cannot pass while any measure is undecided |

`test/first-adopter-fixtures.test.ts` is the drift gate: it recompiles every schema with the
compiler and byte-compares `artifact.json`, canonical-compares `dataset.json`, verifies both pins,
and re-answers `vector.json`. A stale file fails there. To regenerate after an authored change:

```sh
# artifact.json (and dataset.json where the fixture declares one)
cd spec/corpus/business-process/site-visit
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --dataset measure-policy.v1.json --producer-version none --out artifact.json
node ../../../../packages/compiler/dist/cli.js compile-dataset \
  measure-policy.v1.json --out dataset.json
```

`fixture.json` takes the SHA-256 of the artifact bytes and of its canonical restricted JSON; the
test reports both when they disagree. `vector.json` is re-derived by the test from the compiled
artifact and the store, and a mismatch prints the vector to commit.

Each of the three is registered in `spec/corpus/manifest.json` as a `hand` derivation, because the
oracle refuses row-scoped rules (`request-assessment`, `site-visit`), reads no capability flags
(`book-visit`), and models no host store (`site-visit`). The oracle replays each committed
derivation and verifies its digest.

## What the author paid for

Ranked by how much it would cost a first adopter. Numeric evidence is from these three documents.

### 1. A missing required value: the report and the blocker list answer differently

*Resolved for the UI and the submission decision; still true of the report's `diagnostics`.*

`required` is a *condition* (`RULES-2.1.5`), not a presence test, so the rule reports the condition
and says nothing about the value. Evaluate `request-assessment` with `f_applicant_name` deleted and
the report says:

```
status: FAIL
diagnostics: []
r_name_required: PASS
g_applicant: FAIL   (messageKey gate.item.applicant)
```

That is unchanged and deliberate: the report states rule facts, and a presence gap is not a rule
failure. What changed since this note was first written is the other answers a host actually reads:

- `describeFormState` states `f_applicant_name.missingRequired: "missing"`, and its `blockers` list
  carries `{ kind: 'required', fieldId: 'f_applicant_name', messageKey }` — with the sentence when
  the declaration or the rule supplied one (`requiredMessageKey`);
- `submissionVerdict` folds the report and that state into one `BLOCKED` answer with `blockers`, so
  a host cannot submit a record with a missing required value by reading only the report;
- per row the same holds: `f_appliance_make` on one row yields a `required` blocker carrying that
  `rowKey`, and `required_in("step_appliances")` folds the step without listing rows by hand.

So a react-hook-form-style `errors[id].message` comes from `blockers`, not from `diagnostics`. The
remaining cost is real but smaller than this note first claimed: a consumer that archives **only**
the report loses the attribution, because the report is the rule record and the blockers are the
readiness record. A host that wants one object archives the `SubmissionDecision`, which carries both.


### 2. There is no declaration for "this field must be present", "at least one row", or a range

`request-assessment` declares 11 `required` rules; the measured count of literal `"expr": "true"`
is **eight** (five field rules and three item rules), not the nine this note first stated;
`site-visit` writes it **six** times, not seven. Every mandatory field costs a rule object of
its own:

```json
{
  "ruleId": "r_appliance_make_required",
  "kind": "required",
  "scope": "item",
  "fieldId": "f_garage_appliances",
  "targetFieldId": "f_appliance_make",
  "evaluateOn": "client",
  "expr": "true"
}
```

The array's cardinality is a rule too — `"expr": "len(f_measures) > 0"` — and an integer range is
another (`"1890 <= $it.f_appliance_year and $it.f_appliance_year <= 2100"`). zod says
`z.string().min(1)`, `z.array(...).min(1)`, `z.number().int().min(1890)`.

The landlord branch shows one more asymmetry: `fieldIds` lets one `visible` rule decide two
fields, but `required` does not, so "name and phone are required on a rental" is two rules with the
same condition.

**What landed.** `required: true`/`requiredWhen`, `minItems`/`maxItems`,
`minimum`/`maximum`, `visibleWhen`/`requiredWhen` and `minLength`/`maxLength` are field
declarations that compile to the rules they mean (`MODEL-2.1.16`–`MODEL-2.1.19`). Against these
fixtures:

| Fixture | Authored rules before | Authored rules after | What replaced them |
| --- | --- | --- | --- |
| `request-assessment` | 17 | 4 | 11 `required` rules → 8 `required`/`requiredWhen` declarations; `r_appliance_year_range` → `minimum`/`maximum`; `r_access_notes_visible` → `visibleWhen` |
| `site-visit` | 12 | 4 | 6 `required` rules → declarations; `r_measures_present` → `minItems: 1`; `r_quantity_positive` → `minimum: 1` |
| `pet-branch` | 5 | 1 | 4 `visible`/`required` rules → `visibleWhen`/`requiredWhen` on two fields |

The compiled artifact still carries one rule per declaration — that is the point: the runtime,
the report and the report hash have one shape, and the author writes a fact rather than a rule.
`request-assessment` therefore compiles 18 rules, `site-visit` 11 and `pet-branch` 5.
The land that remains is policy: `r_email_shape`, `r_phone_shape`, `r_landlord_visible` (one
`visible` rule over two fields; the declaration names one field), the two computes, the
cross-field total, and each gate. `r_landlord_visible` stays a rule because a multi-target
`visible` rule has no field declaration, and the two computed fields stay rules because a writer
is a rule by definition.

### 3. "Every appliance row is complete" needs a rule per member — and the row key is an implicit one

Declaratively, the answer is **no**. Three item-scoped `required` rules (make, model, year) are the
only spelling; the serial cannot be one, because it is the natural key and a key cannot be
constrained by an item rule: `INVALID_RULE_SCOPE` — "a row key identifies the row and cannot be
written or constrained by an item-scoped rule". When the serial is absent the whole row loses
identity, and one missing value produces seven diagnostics:

```
ROW_IDENTITY      r_appliance_make_required     f_garage_appliances
ROW_IDENTITY      r_appliance_model_required    f_garage_appliances
ROW_IDENTITY      r_appliance_year_range        f_garage_appliances
ROW_IDENTITY      r_appliance_year_required     f_garage_appliances
REQUIRED_UNKNOWN  r_appliance_make_required     f_appliance_make
REQUIRED_UNKNOWN  r_appliance_model_required    f_appliance_model
REQUIRED_UNKNOWN  r_appliance_year_required     f_appliance_year
```

Every item rule collapses to one array-level `UNKNOWN`; the three unrelated members are reported
`REQUIRED_UNKNOWN` as well. The gate item is the only useful line.

**Smallest fix:** a natural key is required by identity, so report a missing key as that member's
own required diagnostic (`fieldId: f_appliance_serial`, `rowKey`: absent) instead of a
`ROW_IDENTITY` collapse, and do not fold the row's other rules to `UNKNOWN` on that account. With
`required: true` on the declaration (finding 2) the author never writes the member rules at all.

### 4. Summed totals repeat themselves, and a rule-local name does not exist

The field-scope total is computed and then validated against the same expression, and the message
parameters state it a third time:

```json
"expr": "f_total_area_sqm == sum0(m in f_measures: to_decimal(m.f_quantity) if m.f_unit == \"sqm\")",
"params": {
  "total": "f_total_area_sqm",
  "sum": "sum0(m in f_measures: to_decimal(m.f_quantity) if m.f_unit == \"sqm\")"
}
```

`sum0(` appears three times in `site-visit/schema.json`; the equality is the compute plus the
validate. There is no `let`, no rule reference usable as a value, and no invariant form. The
compute also fixes the total's primitive: `sum0` returns `decimal`, so an `integer` total is a
`TYPE_MISMATCH` ("this rule writes field `f_total_area_sqm`, whose primitive is integer, but the
expression produces decimal") — a good message, but it forces a decimal control for a whole count.

**Smallest fix:** admit a rule-local `let` — `{ "let": { "sum": "sum0(...)" } }` — with `expr` and
`params` both reading `sum`. That is one grammar production and no semantic change.

### 5. Per-measure computation on a nested array is refused

The requested shape — rooms, each with its own measures — is declarable and *readable*: a
record-level rule may sum across both levels, which `nested-measures.readable.json` compiles and
evaluates to 29. What cannot exist is the per-measure writer. Adding one item-scoped `compute` on
the inner array is refused at `$.rules[0].fieldId`:

```
INVALID_RULE_SCOPE: Item-scoped rules on nested record arrays are not supported in v1;
move this array to the top level or remove the item-scoped rule.
```

The compiled fixture therefore flattens: one `f_measures` array, each row carrying `f_room_name`.
The room is no longer a container, so the room name repeats on every measure, no rule can speak
about a room as a whole, and nothing checks that a measure's room was actually declared. This is
the one requirement these three documents could not express as asked.

**Smallest fix:** v2 row addressing — an item rule whose `fieldId` is a nested array and whose
`rowKey` is the composite `[roomKey, measureKey]`. The spec already anticipates it ("admitting a
composite row path later changes no v1 `fieldId`"); until then, flat measures with a room member is
the honest shape.

### 6. A table cannot publish an option domain, so a typo becomes "undecided"

`site-visit` is asked for a measure type from a decision table. `optionSource` admits only
`host` and `field` (`MODEL-3.1.8`), so the three type codes are written twice: once in the field's
`options`, once in the decision table's keys. A code that disagrees is not a compile error: the
lookup misses, eligibility is `UNKNOWN`, and the gate says "A measure is not eligible, or its
eligibility is undecided". The author cannot tell a typo from a missing table row from a quantity
over the limit.

```json
"expr": "$it.f_quantity <= decide_keys(t_measure_policy, [$it.f_measure_type, $it.f_condition]).max_quantity"
```

**Smallest fix:** a compile-time cross-check between a select's `options` and a declared `set`
table's values (or `optionSource: { kind: "table", tableId, columnId }`), plus a diagnostic when a
decision-table call can miss for a combination the option domain admits.

### 7. A section hides through its own `visibleWhen`, and its values stay data

*Resolved.* A layout `section` can declare `visibleWhen` (`MODEL-3.1.9`), and so can a `callout`, a
`sop_block`, a `summary_card` and an instruction-only `step`. A `group`, a `wizard`, a `field`, a
`heading`, a `divider` and any `step` carrying a gate or an interactive field cannot, because
presentation must not remove data. The compiler admits the section predicate
(`packages/compiler/src/layout/compile.ts`) and the derived form state folds it
(`packages/runtime/src/eval/layout-visibility.ts`): a hidden section's fields are not painted, and
their missing-required, validation and declared-fact blockers leave the verdict, because a control
the page does not show is not one a respondent can repair.

So "show this section while the tenure says rental" is one declaration on the section, and a field
added to that section later is revealed by it with no second edit:

```json
{
  "kind": "section",
  "titleKey": "layout.landlord",
  "visibleWhen": "f_tenure == \"rental\"",
  "children": [
    { "kind": "field", "fieldId": "f_landlord_name" },
    { "kind": "field", "fieldId": "f_landlord_phone" }
  ]
}
```

Two distinctions decide what a program writes next. A section predicate is presentation: the values
still evaluate, still appear in the report, and still project into the submission under each field's
own `onHide` policy, so a hidden section is not a way to keep an answer out of the submission. Where
the values must leave the submission, declare `visibleWhen` on a `record` container with
`onHide: "exclude"`, or put one `visible` rule on fields whose effective policy is
`onHide: "exclude"`. And `annotations.sectionId` still owns section access (`ACCESS-2.1.4`), so a
layout section is never an access authority and moving a field between sections changes no grant.

The per-field spelling remains available and is still the one to reach for outside a section: one
`visible` rule over `fieldIds` decides several fields at once, and every field added to that list
later must be appended to it.

```json
{
  "ruleId": "r_landlord_visible",
  "kind": "visible",
  "scope": "record",
  "fieldIds": ["f_landlord_name", "f_landlord_phone"],
  "evaluateOn": "client",
  "expr": "f_tenure == \"rental\""
}
```

`docs/authoring/layout.md` carries the section spelling with its readiness fold,
`packages/runtime/src/__tests__/conditional-section.test.ts` proves the fold, and
`spec/corpus/example/branching/` is an executed document whose section is revealed by an answer.

### 8. Every hard gate states `"expr": "true"`

The gate's condition is its activation switch; an always-on gate must still declare the expression:

```json
{ "ruleId": "r_gate_request", "kind": "gate", "scope": "record", "evaluateOn": "client",
  "severity": "block", "messageKey": "gate.request", "expr": "true", "gate": { "hard": true, ... } }
```

**Smallest fix:** let a gate omit `expr` and mean `true`, exactly as `activeWhen` is optional.

### 9. An undecided computation no longer poisons an unrelated row

*Resolved.* The shape that used to fail — a natural-key array with an item `compute` and an item
`required` on a member the compute can leave undecided — now answers per row. With rows
`[{ a, qty 1 }, { b }]` and an item compute writing `f_ok = $it.f_qty > 0`, the report states
`r_ok: PASS a, UNKNOWN b` and `r_qty: PASS a, PASS b`, and the only blocker is
`{ kind: 'required', fieldId: 'f_qty', rowKey: 'b' }`. The row that could not be computed is the row
that reports `UNKNOWN`; the requirement on the other row is not folded into the array's state.

A repeated evaluate of the same artifact and record also states the same answer, so the fix is not
order-dependent. This note stays as the record of what the shape used to do, because the committed
vectors use complete rows and would not otherwise assert it.

## What felt better than expected

- `fieldIds` on a `visible` rule: one rule hides both landlord fields.
- `required_in("step_appliances")`: one gate item folds every per-row requirement, and a rule added
  to the step is weighed without editing the gate. It is the declarative "every row is complete"
  answer — it just cannot say *which* row.
- The compiler's refusals name the path, the cause and the repair. `sum0` over integers into an
  `integer` field, an item rule on a nested array, and a natural key as an item target were all
  diagnosed in one round each.
- `context.record_date` plus `days_between` is exactly the computed "days until visit" the demo
  needs, with no clock read.

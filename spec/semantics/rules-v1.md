# Axiom Rules v1 — Normative Semantics

**Status:** Normative. **Applies to:** every schema document with `exprVersion: 1`.

This document defines rule kinds and their metadata, how each kind handles the four outcomes, how gates
and screens compose, how computed defaults carry user overrides, and how rules are hashed. RFC 2119
keywords apply. Each clause carries a permanent `[RULES-x.y.z]` identifier.

## 1. Rule metadata

[RULES-1.1.1] Every rule declares `ruleId`, `kind`, `scope`, `evaluateOn` and `expr`. A `validate` rule
also declares `severity` and `messageKey`. A `gate` rule also declares `gate` and `messageKey`, and
MAY declare the `gate.activeWhen` condition that switches it off (`RULES-2.1.14`). A `screen` rule also
declares `messageKey` and MAY declare the `reasons[]` it states (`RULES-2.1.3`).

[RULES-1.1.2] `ruleId` is unique within a schema and permanent: a published `ruleId` MUST NOT be
reused for a rule that means something else, because gate overrides and reports reference it.

[RULES-1.1.3] `kind` is one of `validate`, `visible`, `required`, `enabled`, `compute`,
`defaultCompute`, `gate`, `screen`.

[RULES-1.1.4] `scope` is one of `field`, `record`, `array`, `item`. Every scope except `record`
declares the `fieldId` the rule is about; an `item` rule's `fieldId` is the array field whose items it
addresses, and a rule addressing one member of a row also declares that member as `targetFieldId`
(`RULES-1.1.11`).

A `visible` or `enabled` rule that decides several fields declares `fieldIds` instead: the list of the
fields it decides, admitted only on those two kinds, holding at least one entry, free of duplicates,
and naming only declared fields. A rule declaring `fieldIds` is `record`-scoped and MUST NOT also
declare `fieldId`, so one target is never stated twice. Every `visible` and `enabled` rule names at
least one field: a rule that decides nothing has no effect an author could have meant. The compiler
emits the list in code-point order, so two rules that name the same targets in another order are one
rule (`RULES-5.1.1`).

[RULES-1.1.5] `severity` is one of `block`, `warn`, `info`. It is a property of every rule for reporting
purposes; a `validate` rule MUST declare it. A rule that declares no `severity` is `block`, and an
implementation MUST report that value in the rule result. A `block` severity makes the rule count
towards blocking outcomes; a `warn` or `info` rule never does, because an author opts out of blocking
explicitly and an undeclared severity must fail closed rather than open.

Only a result that blocks counts. A `visible`, `required` or `enabled` rule states a branch on `FAIL`
(`RULES-2.1.4`, `RULES-2.1.5`, `RULES-2.1.6`): the field is hidden, the requirement does not apply,
or the control is not enabled. A whole record may take any of those branches — the rule that fires on
`PASS` is doing its work — so none of them makes an outcome blocking and `report.status` does not fold
them (`ENGINE-3.1.7`). The report still states the rule's own result, so a consumer reads the
decision — the field is hidden, the requirement is not in force — without reading it as a failure.
The `UNKNOWN` and `DEFERRED` arms of those kinds do count, because nothing was decided. This is also
the classification `no_blocking(kind)` folds (`RULES-1.1.9`), so the two queries cannot disagree about
one result.

A diagnostic a rule records keeps the severity its code declares, with one exception: the
undecidedness a gate states about its own composed verdict is a cause the gate owns, so
`UNDETERMINED` carries the gate's effective severity (`RULES-2.1.2`) and a `warn` or `info` gate
reports that cause without folding it. Every other cause keeps the severity its code declares:
`REQUIRED_UNKNOWN` stays `warn` and `DEFERRED_SERVER_CHECK` stays `info`, so neither folds a `block`
severity onto the rule that carried it. An engine refusal is not a rule's verdict — the engine did not
decide anything, whatever severity the rule declares — so `ENGINE_ERROR` keeps its own `block` severity
(`RULES-2.1.9`, `ENGINE-3.1.7`).

[RULES-1.1.6] `evaluateOn` is `client` or `server`. The compiler MUST strip server-tier rules from
device artifacts and MUST mark their results `DEFERRED` on the device, so a device never silently
enforces a rule it does not hold and never silently skips one it cannot run.

[RULES-1.1.7] The compiler extracts `reads[]`, the set of `(fieldId, rowKey?)` an expression reads. It
is derived, never authored, and it MUST include every path read, directly or through a comprehension
binder.

[RULES-1.1.8] `messageKey` and each `params` entry resolve to declared messages and expressions. An
unresolved key or a `params` value of the wrong type is a compile error. A `params` value in a report
is a wire value: the evaluator re-reads every parameter through the wire reader before sealing, and a
parameter it cannot state — an expression error or a value outside `WireValue` — makes the whole
payload absent and is reported as an `ENGINE_ERROR` diagnostic. An absent or undetermined operand
likewise makes the whole payload absent without replacing the rule's verdict. When any parameter is
omitted because its expression read a `write_only` or otherwise withheld binding (including a
hidden-and-excluded field, an access-withheld field, a server-redacted field, or a session-written
`write_only` value, directly or through a binder), the whole `params` payload is omitted and the
result (`RuleResult`, `GateItemResult`, `ScreenReason`, and derived message, blocker, undetermined
check, and unavailable-option surfaces) MUST state `paramsWithheld: true`. When all parameters
resolve or the omission was not caused by withholding, `paramsWithheld` MUST be omitted so sealed
reports without withheld arguments keep identical canonical bytes and `reportHash`. A message
argument is therefore never a value the report's own restricted reader would refuse
(`CANON-3.1.5`, `ACCESS-1.3.4`).

A rule, gate item or screen reason MAY also declare `withheldMessageKey`, and a declared option MAY
declare `unavailableWithheldMessageKey`, as the parameter-free sentence a reader sees in place of
the primary message. The runtime MUST select it into the message key of the result or availability
answer strictly when the argument list is withheld, and MUST keep `paramsWithheld: true` while
omitting `params`. On every other outcome the primary key stands. An alternate binds no arguments,
so it MUST resolve to a declared message and MUST NOT interpolate anything. A result or
availability answer that names an authored alternate renders it directly, so no host
missing-argument fallback is consulted for it.

[RULES-1.1.9] `no_blocking(kind)` reads every block rule of that kind other than the rule asking the
question, so a `warn` or `info` rule of the same kind may `FAIL` without making it `false`. It is a
folding query, not a filter: a `block` rule that is `UNKNOWN` or `DEFERRED` makes it `false`, because
"nothing blocks" is false when nothing was decided, and a `block` rule whose `FAIL` states a branch
(`RULES-1.1.5`) leaves it `true`, because that result was decided and blocks nothing. An
`item`-scoped rule of a folded kind contributes its per-row outcomes to that same fold, and zero rows
contribute nothing: the empty fold is `PASS`, because `all([])` is `PASS`. A rule whose target a
`visible` rule hides contributes nothing either (`RULES-2.1.10`): the fold is about the form the
respondent can repair, not every fact the record holds.

The asking rule is the one exclusion, and it is why `no_blocking("gate")` is admissible inside a gate
item: the asker has no outcome until the fold answers, so reading it would be the cycle the evaluation
refuses. Every other block rule of the kind is read, including one the evaluation is already inside
because a `rule_ok` chain reached the asker through it — that reference is a genuine cycle, and the
query MUST fail closed with `ENGINE_ERROR` rather than skip a rule nobody has decided. Only the asker
is excluded; a rule in progress for any other reason is read, and reaching it is the cycle above.

[RULES-1.1.10] An `item`-scoped rule is evaluated once per row of the array its `fieldId` names. Its
expression reads the row through the implicit `$it`, `$i`, `$prev` and `$next` binders of that row's
scope, and every result and diagnostic it produces for a row carries that row's `rowKey` (`IDENT-4.1.3`)
— never an array position. A consumer resolves a row result's target from the rule declaration the
artifact carries: `(rule.targetFieldId ?? rule.fieldId, result.rowKey)` (`RULES-1.1.11`). The result
states only its `rowKey`, because the target member is artifact data a caller already holds, and a report
that repeated it would state one declaration twice. A row whose `rowKey` cannot be
resolved, or two rows carrying one, fails the rule closed: an engine that cannot name the row cannot
report about it. An `item` rule whose `fieldId` names an array declared inside another array is
refused (`RULES-1.1.11`). An `array`-scoped rule is evaluated once against the container as a whole
and reports no `rowKey`. `gate` and `screen` rules report through the keyed `gates`/`screens` section
under their `ruleId`, so they MUST NOT be item-scoped.

The target formula is the row case, and it is total only for a result that states a `rowKey`. A no-row
result of an `item` rule is the rule's answer about its array rather than about a row: a rule over a
present, **empty** array produces no result at all, and one over an **absent** or `null` array reports
once against the array (`RULES-2.1.15`). An array this device may not read is answered the same way —
once against the array — `UNKNOWN` for a masked, hidden or stored `write_only` value (`EXPR-9.1.7`) and
`DEFERRED` for a redacted one (`EXPR-9.1.8`). A present array whose rows this device can name is none of
those cases when a writer cannot produce one member: that undetermined value is the state of its
`(member, rowKey)` (`RULES-1.1.11`, `EXPR-5.1.7`), so the rule still answers once per row and the
member's own read carries the sentinel. A result that carries no `rowKey` therefore resolves, for
an `item` rule, to its `fieldId` with no row — the container itself — because the row member
`targetFieldId` names addresses a row and no row was addressed. A `record`-scoped rule declares no
`fieldId` and states no `rowKey`, so the formula does not describe it; an `array`-scoped rule's target
is its declared container with no row, which is the same statement without a row rather than a row the
formula failed to total.

A `visible` rule MUST NOT be item-scoped either: visibility decides whether a host renders a field and
whether a submission carries it, and this version answers both per declaration (`RULES-2.1.4`). The
compiler refuses an item-scoped `gate`, `screen` or `visible` rule with `INVALID_RULE_SCOPE` rather
than leaving it inert — for `visible` the gap is worse than inert, because under `onHide: "exclude"`
the values the author withheld from a row would still travel.

[RULES-1.1.11] An `item`-scoped `compute`, `defaultCompute`, `required` or `enabled` rule MUST declare
`targetFieldId`: the direct member of the row the rule writes or constrains. `fieldId` remains the
array field (`RULES-1.1.4`), and a `defaultCompute`'s `overrideFieldId` MUST be a sibling member of
the same row. A `validate` rule MAY declare `targetFieldId`: absent, the rule speaks about the row as
a whole; present, it localizes its diagnostic to that member.

The target MUST be a direct, non-natural-key member of the array `fieldId` names, and that array MUST
be top level in `exprVersion: 1`: a natural key identifies the row rather than holding a value a rule
has any business writing or constraining (`MODEL-4.1.2`). An `item` rule whose `fieldId` names an
array declared inside another array is `INVALID_RULE_SCOPE` at `$.rules[n].fieldId`, and a
`targetFieldId` that crosses an inner array boundary is `INVALID_RULE_SCOPE` at
`$.rules[n].targetFieldId`, each with the message: "Item-scoped rules on nested record arrays are not
supported in v1; move this array to the top level or remove the item-scoped rule." An array that a
record holds is not top level either: an `item` rule whose `fieldId` names one is `INVALID_RULE_SCOPE`
at `$.rules[n].fieldId`, with a detail naming the record that holds it and the same repair, so the
refusal states why the id is unusable rather than calling a declared array undeclared.

One writer owns each `(arrayFieldId, targetFieldId)` (`RULES-5.1.4`). Row identity stays inside the
single `FieldRef`/`fieldKey` abstraction, so admitting a composite row path later changes no v1
`fieldId` and no `behaviorHash`.

[RULES-1.1.12] The three step-scoped predicates are `rule_ok_in(stepId)`, `no_blocking_in(stepId)` and
`required_in(stepId)`. They are admitted only inside a gate rule, exactly as `rule_ok` and
`no_blocking` are, and their argument is a literal step id the layout declares. A rule is _in_ a step
when a field it decides (`ruleTargets`) is placed anywhere in that step's subtree; a rule that decides
no field is in no step. A step id the artifact does not declare is refused with `ENGINE_ERROR` naming
the step rather than folding an empty set, because silence must never read as permission.

- `rule_ok_in(stepId)` folds every rule in the step to its **admission** outcome (`RULES-1.1.5`): a
  `visible`, `required` or `enabled` `FAIL` is a branch and contributes `PASS`, while an `UNKNOWN` or
  `DEFERRED` contributes its own outcome. It is `PASS` over an empty set.
- `no_blocking_in(stepId)` is `true` when no `block`-severity rule in the step blocks, using the same
  classification as `no_blocking` (`RULES-1.1.9`).
- `required_in(stepId)` is `true` when every `required` rule in the step whose condition decided `PASS`
  has a present target, in every addressed row for an item rule. A rule whose condition decided `FAIL`
  requires nothing; an undecided condition is `false`, because an unreadable input must not present as
  a satisfied requirement (`RULES-2.1.5`). This is the one foldable form of `required`: a gate can ask
  it for a whole step instead of listing each `required` rule id, and a rule added to the step is
  weighed without editing the gate.

The asking rule is excluded from all three folds, for the reason `RULES-1.1.9` gives: its outcome does
not exist until the fold answers, and reading it would be a cycle.

A `compute` or `defaultCompute` rule outside `item` scope that names a row member is
`INVALID_RULE_SCOPE` at `$.rules[n].fieldId`, with a detail naming the array that declares the member
and the repair: declare `scope: "item"` with the array in `fieldId` and the member in
`targetFieldId`, or write the container itself. A member holds one value per row and none of its own,
so a writer that addresses no row cannot say which row's value it produced, and the container writer
is already the one writer of every member's value (`RULES-5.1.4`).

A `required` rule outside `item` scope that names a row member is refused the same way, at
`$.rules[n].fieldId`: its expression runs once against the record, so the row facts never see the
requirement and it cannot say which row it constrains. The repair is the same spelling, with the
array in `fieldId` and the member in `targetFieldId`. An `item`-scoped `required` reads the same
presence answer as a field-scope rule, per `(targetFieldId, rowKey)`; when the member is text, the
non-blank question is the `validate` idiom `RULES-2.1.5` states, reading the member through `$it`.

[RULES-1.1.13] A rule declaration MAY state `note`, author-facing documentation of why the rule
exists. `MODEL-1.1.7` states the text its bound admits, the refusal a blank one earns and its place
outside the hashes; a note changes no decision and no seal.

## 2. Outcome handling by kind

[RULES-2.1.1] A `validate` rule with outcome `FAIL` emits a violation at its declared severity. With
`PASS` it emits nothing. With `UNKNOWN` it emits no violation, because no check completed: a separate
`required` rule catches a missing input. It is not a pass either. A block-severity `validate` left
`UNKNOWN` by an expression that did not raise — no `block` diagnostic — makes the record **undecided**:
local readiness MUST report it as an undetermined check and MUST NOT submit the record, while keeping
it distinct from a `FAIL`, because the form is not wrong, an open question remains. An expression that
raised is the decided refusal of `RULES-2.1.9`, not an open question. With `DEFERRED` the rule emits a
non-blocking notice on the client and is enforced on the server.

An `UNKNOWN` has two causes, and readiness MUST tell them apart from the refusals and unfilled inputs
that rule's own reads observed:

- **A read the client may never perform.** `[ACCESS-1.3.2]` and `[ACCESS-1.3.3]` refuse a stored
  `write_only` value, and a `masked` or `hidden` value the overlay does not lift, so the expression
  answers `UNKNOWN`. No respondent action can settle that check. Readiness MUST **skip** it: it is
  neither a blocker nor an open question, the verdict is not held back by it, and `ready` stays true.
- **A readable input that held no decided value.** An absent path, a computation no writer produced, a
  member no row carries: the respondent or the server can still settle the check. Readiness MUST
  report it as an undetermined check and MUST NOT submit. A `null` the record holds is the same
  readable gap when an expression cannot decide from it; a predicate that decides from the null
  still decides its check, and `required` states its presence gap (`RULES-2.1.5`).

When both are present the **unfilled input wins**. A record that also holds a readable gap is not one
this device may pass on as submitted, and skipping it would let a check nobody could decide read as a
pass.

The disposition is readiness's alone. The sealed report keeps stating `UNKNOWN` for an access-denied
read, and `[RULES-2.1.10]` keeps holding: no report member, `RequiredStatus` arm or scenario
vocabulary moves. A `required` condition, a `screen` and a declared option's `availableWhen` decide
their readiness answer from the same attribution: a condition only a refusal left undecided holds
nobody to the requirement, opens no screen question and refuses no option code, while one that also
read an unfilled input stays an open question.

A server handoff is stated even where the check is skipped. A value the record redacted
(`[ACCESS-3.1.2]`) reads as `DEFERRED`, and a connective folds that against an `UNKNOWN` into
`UNKNOWN`, so the result alone no longer says whether the server still owes the record an answer. A
rule that **did not decide** and whose own reads observed a redacted input therefore leaves
`hasDeferredChecks` true, whatever the report states for it: a `warn` gate's policy reports `PASS`
for an undecided gate and still leaves the handoff. A rule that reached a decided `PASS` or `FAIL`
beside a redacted read states none, because the answer it gave does not depend on the value the
server holds. The same holds for a held option whose availability condition read one
(`[ENGINE-7.1.7]`).

A `gate` keeps its own rule: an access-caused `UNKNOWN` follows `onReadOnlyError`
(`[ACCESS-6.1.2]`), because a gate's policy is exactly the author's answer to a read this device
cannot perform.

[RULES-2.1.2] A `gate` rule composes items and returns every declared item with
`{ itemId, ruleId?, status, messageKey, params?, fields[] }`, not only blocking ones. `UNKNOWN` records
`UNDETERMINED` at the gate's effective severity (`RULES-1.1.5`) and blocks only where that severity is
`block`. An expression error BLOCKS with `ENGINE_ERROR`. `DEFERRED` does not block a client
submit and is flagged for server evaluation. The two diagnostics describe different things and
are not alternatives: the failing item records `ENGINE_ERROR` (its expression raised), and if the gate
is left `UNKNOWN` it also records `UNDETERMINED` (the gate is blocked by an undecided item, where its
severity is `block`). An implementation MUST report both rather than letting one mask the other.

A `warn` or `info` gate therefore reports its undecidedness without folding it, and `report.status` is
left to the rules that do block — exactly the answer `no_blocking("gate")` gives for it. An item's
`ENGINE_ERROR` stays `block`, because an engine refusal is not a verdict any severity can make decided
(`RULES-2.1.9`).

[RULES-2.1.3] A `screen` rule returns a five-state `ScreenOutcome` (`SCREEN_PASS`, `SCREEN_FAIL`,
`SCREEN_REFER`, `UNKNOWN`, `DEFERRED`) plus structured `reasons[]`. An authored reason is
`{ code, messageKey, params?, withheldMessageKey?, when }`; its `withheldMessageKey` replaces
`messageKey` when the reason's arguments are withheld, exactly as a rule's alternate does
(`RULES-1.1.8`). `SCREEN_REFER` is produced when the
rule's `referWhen` expression is `true` and models "needs manual review" as distinct from binary pass
or fail. `SCREEN_REFER` never masks `UNKNOWN` or `DEFERRED`.

A block-severity screen refuses a local submission when it decides `SCREEN_FAIL` or `SCREEN_REFER`; a
referral is a decision that the record needs a human. `UNKNOWN` makes the record undecided rather than
failed, and `DEFERRED` is a server handoff; neither is a failure a control announces, and local
readiness reports both (`ENGINE-7.1.5`).

The five states fold in one precedence, highest first: `UNKNOWN` > `DEFERRED` > `SCREEN_FAIL` >
`SCREEN_REFER` > `SCREEN_PASS`. `referWhen` is a condition rather than a decision: it either holds
(contributing `SCREEN_REFER`), is undecided (contributing `UNKNOWN` or `DEFERRED`), or does not hold
(contributing nothing), and the highest-ranked state wins. The two undecided states therefore
outrank every decided state, a failure always beats a referral, and an undecided screen is never
promoted to a pass. `SCREEN_FAIL` and `SCREEN_REFER` both report rule status `FAIL`, because a referral is a
decision rather than a pass; `UNKNOWN` and `DEFERRED` report their own status.

A reason is one of two origins, and the reason list is the only place both appear. An **authored**
reason is declared by the rule as
`{ code, messageKey, params?, withheldMessageKey?, when }` and is a value the artifact stores: it
is reported when its own `when` condition decides `true`, in declaration order, and an
undecided condition states nothing. An **engine** reason is derived from the diagnostics the
evaluation recorded while deciding the screen, and is never stored a second time. Every engine reason
therefore corresponds to a diagnostic in the report with the same `code`; a cause the engine reports
without attributing it to a rule (`STALE_DATA` from a table that would not resolve, `ACCESS_DENIED`
from a refused read) corresponds by code, and a cause it attributes to the rule also matches its
`ruleId`.

[RULES-2.1.4] A `visible` rule fails visible: `UNKNOWN` and `DEFERRED` both leave the field visible.
Hiding is never used to make an undetermined value disappear.

A rule that decides `FAIL` hides every target it names (`RULES-1.1.4`), and everything a target
declares: hiding a `record` hides its members, and hiding an `array` hides the fields its items carry,
at any nesting level. A field is hidden when any `visible` rule reaching it decides `FAIL`; a rule that
is `UNKNOWN` or `DEFERRED` hides nothing. Hiding is a presentation decision and leaves the captured
value in `values` (`RULES-2.1.10`).

[RULES-2.1.5] A `required` rule fails optional on `UNKNOWN` and raises a configuration diagnostic,
because an unreadable input must not present as a satisfied requirement. On the client it is optional
when `DEFERRED`; it is enforced on the server. An `UNKNOWN` that only a refused read caused is
skipped rather than undecided (`RULES-2.1.1`): the condition cannot be settled by any respondent
action, so it holds nobody to the requirement and the field states no open question.

A `required` rule's `expr` is the condition under which the field is required, not a presence test.
The rule fires on `PASS` (`docs/llms.txt`, "Publish contract"), and the engine decides presence
itself: for a field-scope rule an absent or `null` value is missing, while every other present value
is satisfied — `''`, `false`, `0`, `[]` and an empty record are values a respondent entered, not gaps
(`packages/runtime/src/eval/state/field-state.ts`). A `required` rule MAY be `item`-scoped with a
`targetFieldId` (`RULES-1.1.11`), and the same requirement applies per `(targetFieldId, rowKey)`. A
condition that cannot read its own row is `REQUIRED_UNKNOWN`, and the requirement is undetermined
rather than satisfied. Because the expression is the condition rather than the verdict, a condition
that reads its own target can never make the field required: the compiler refuses it at every scope
(`RULES-5.1.3`), and `true` states an unconditional requirement.

Only a gap the respondent may close is a blocker. Presence is asked of every binding, but an absent
or `null` value on a binding a stated access answer does not permit a user write is `deferred` rather
than `missing`, exactly as a redacted value is (`ACCESS-3.1.2`): a `read_only` control with no value
can only be filled by the tier that holds it, and a `masked` or `hidden` one is not the respondent's
to fill at all. A required gap on such a binding MUST NOT produce a blocker no respondent can clear.
The fail-closed default access is not a statement about ownership, so a binding no access statement
names keeps answering `missing`.

`required` is presence, never content. An author who needs "this text must not be blank" declares a
`validate` whose expression is `absent(p) or len(p) > 0`: the `absent` arm lets a never-captured
value pass, and the `len` arm refuses a typed-then-cleared `''`. `empty(p)` no longer separates those
cases — `""` has no content, so `empty(p) or len(p) > 0` would accept blank text. Reading
`len(p) > 0` alone is not equivalent either — an absent path makes `len` undetermined
(`RULES-2.1.1`) — so the two rules are the contract, not alternatives: `required` catches absence,
the `validate` catches a cleared value, and on an item member both read the member through `$it`. An
author who wants an undecided check to block nothing declares the `validate` at `warn` or `info`
severity (`RULES-1.1.5`).

[RULES-2.1.6] An `enabled` rule is fail-disabled. `UNKNOWN` and `DEFERRED` disable the control. v1
declares no authoring override for this: a safety shutoff that can be configured open is not a shutoff.
An implementation MUST NOT add such an override within `exprVersion: 1`.

An `enabled` rule MAY be `item`-scoped with a `targetFieldId` (`RULES-1.1.11`), and fail-disabled is
decided per `(targetFieldId, rowKey)`: the control and the write guard report the same fact, so a row
the rule disables is refused with `DISABLED` (`ACCESS-1.2.4`) rather than permitted by one surface and
refused by the other. A rule reading its own target is `CYCLE_DETECTED`, because it self-locks the
control (`RULES-5.1.3`).

[RULES-2.1.7] A `compute` rule with `UNKNOWN` writes `null` and reports status `UNKNOWN`. With
`DEFERRED` it writes `null` and reports status `DEFERRED`. It MUST NOT write `0`, `false` or an empty
string for an undetermined computation. The report states the fact once: `kind` says a value was
computed and `status` says the value is undetermined, and a consumer derives "undetermined" from those
two rather than from a second flag that could disagree with the status.

[RULES-2.1.8] A `defaultCompute` rule declares `overrideFieldId`, a companion field in plain `values`.
While the companion is absent or `null` the computed default applies. Any companion value the
implementation can read, that is decided and not `null`, activates the override: the target keeps the
value the record already holds, and a later system recompute MUST NOT clobber it. The companion's
shape is not part of the contract: the implementation requires no member of it and interprets no
member name, so a document that wants an auditable record declares a `record` companion carrying
`original_computed`, `reason_code`, `note` and `overridden_by`; capturing and authorising those
members is the host's, and neither the original value nor the actor is written to the record or the
sealed report by the engine. A companion the evaluation cannot read leaves the default unapplied,
because the implementation cannot tell whether an override is active. The companion persists when it
is part of the hydrated, synced or replayed record.

An explanation door MAY accept an explicit opt-in (`includePreOverrideDefaults: true`) to derive
explanation-only `preOverrideDefault` evidence for overridden `defaultCompute` rules without altering
the record, the sealed report, `reportHash`, or committed state. Without that opt-in, no overridden
default expression is evaluated for evidence. When opted in, each overridden default's expression is
evaluated on an isolated pass at its writer point, and its evidence entry states one of three
outcomes: `value` carrying the rendered `WireValue` and the lowercase SHA-256 hex digest of its
RFC 8785 canonical JSON; `undetermined` with `reason: 'absent'` (`status: 'UNKNOWN'`),
`reason: 'sentinel'` (`status: 'UNKNOWN' | 'DEFERRED'`), or `reason: 'error'` (`status: 'UNKNOWN'`
and its `DiagnosticCode`); or `withheld` when the target is not deliverable or quotable or when
deriving the value touched any withheld, redacted, masked, or `write_only` binding directly or
through a computed dependency. `withheld` takes precedence over both `undetermined` and `error`, and
`rowKey` is omitted whenever `[ACCESS-1.3.4]` forbids stating the row identity.

[RULES-2.1.9] A rule or gate item whose expression raises `ENGINE_ERROR` reports status `UNKNOWN` and
carries the `ENGINE_ERROR` diagnostic, so it blocks exactly as `RULES-2.1.2` and
`spec/semantics/expr-v1.md` `EXPR-16.1.1` say. A `compute` rule in that state writes no value and
reports `value: null` under status `UNKNOWN` (`RULES-2.1.7`). `FAIL` would be a different claim — that
the value was checked and rejected — and no check completed.

[RULES-2.1.10] `onHide` is the policy that decides what a hidden field's captured value does in the
submission projection. It is `preserve` or `exclude`. The document declares it once and it defaults to
`preserve`; a field declaration MAY override it for its own value. An absent member states the policy
its declaration inherits — the document's at every depth, nested members included, and `preserve` where
the document declares none — so the artifact materialises exactly the policies that differ from what
they inherit: the root member is written only as `exclude`, and a field's member only when its own
policy differs from the inherited one. A field that repeats the inherited policy, `preserve` under a
`preserve` document included, is one behaviour stated twice and is omitted; a `preserve` declared under
a document `exclude` is a difference and travels as that field's member.

The policy is behaviour rather than presentation, so it participates in `behaviorHash`
(`RULES-5.1.2`): two artifacts that project different submissions are two behaviours.

Independently of the policy, hiding never destroys captured data. A hidden field's value stays in
`values` and in return-visit history, and an expression may still read it; the policy decides only
what a submission carries (`spec/semantics/canonical-v1.md` `CANON-6.1.5`). `exclude` drops a hidden
field from the projection and `preserve` keeps it.

A field's own policy decides its own value. When a container is hidden and excluded, its members are
never projected and their policies are not consulted; a member of a container that is preserved is
still decided by the member's own policy.

A hidden field is not one a host presents or validates: the host leaves it out of the fields it shows
and enforces, and reads its visibility from the same rules (`RULES-2.1.4`). The report still states
the result of every declared rule about it, because a rule result is a fact about the record rather
than a claim that the field is on screen; suppressing the rule would let a visibility decision erase
a finding.

Relevance also governs admission. An admission fold — `rule_ok(ruleId)`, `no_blocking(kind)` and the
step folds of `RULES-1.1.12` — does not ask a rule whose target a `visible` rule hides, because the
respondent cannot correct a control that is not on screen: `rule_ok` answers `PASS`, and the other
folds skip the rule. The rule's own result stays in the report as the fact above. The access overlay
is not part of this question: a `masked` field is still on screen, and a row-level restriction must
not erase a rule about the array that holds it. A gate item that reads a hidden value directly is
unaffected: reading never depended on visibility, and the item's own condition decides it. Hiding is
therefore never a way to erase a finding, and never a way to hold a record to a condition its author
cannot see.

[RULES-2.1.11] A `compute` or `defaultCompute` rule that declares the `fieldId` of the field its
value is written to MUST produce that field's own primitive: a `field`-scope writer names its own
field, and an `array`-scope writer names the container it computes (`RULES-1.1.10`).
The value it writes is the field's value, so an expression of another primitive is a compile error
(`TYPE_MISMATCH`) naming the target and both types, never a runtime coercion: `integer` widened to
`decimal`, `decimal` rendered as text and `null` substituted for a missing number are all conversion
the wire contract does not perform. `null` is the empty value of every domain, so it is a value
every target admits; an unproduced value is reported as undetermined (`RULES-2.1.7`), not as a
converted one. A container target admits a value whose members are all declared members of it with
matching primitives, because a member the declaration does not name is refused by the wire reader
and a declared member the value omits is simply absent. An `item`-scope writer names the member it
writes in `targetFieldId` (`RULES-1.1.11`), so its target's primitive is required and a mismatch is
the same `TYPE_MISMATCH` naming both types.

[RULES-2.1.12] The `visible` rules that name a field decide `is_relevant(p)` for that field
(`spec/semantics/expr-v1.md` `EXPR-9.1.6`): a rule whose outcome is `FAIL` makes the field
irrelevant, and a rule that is `UNKNOWN`, `DEFERRED` or absent from this device's artifact leaves it
relevant, exactly as `RULES-2.1.4` leaves it visible. A rule that names a container decides relevance
for the fields that container declares, at any nesting level (`RULES-2.1.4`). This is the same fact a
host reads to render the control, so an expression and a control never disagree about whether a field
is on screen.

Answering the question evaluates that rule once, wherever in the artifact the question is asked, and
the diagnostics it records stay its own: they do not enter the `reasons[]` a `screen` states
(`RULES-2.1.3`) or the read-only policy a `gate` applies (`spec/semantics/access-v1.md`
`ACCESS-6.1.2`), whose sections speak for the rule that raised them. A rule pulled in by a question
therefore changes no other rule's verdict, and moving it in the declaration order changes none.

[RULES-2.1.13] A schema MAY declare any number of `gate` rules and any number of `screen` rules.
Each reports through the keyed section of the report under its own `ruleId`, so a `gateId` or a
`screenId` **is** the rule's `ruleId` and the record key is the only identity an entry states.

A document that declares at least one gate MUST designate exactly one of them at the document root
in `primaryGateId`; a document that declares at least one screen MUST do the same in
`primaryScreenId`. A designation names a declared rule of that kind, and a root scalar makes a second
designation of the same kind unrepresentable. The compiler refuses a missing designation and one that
names no declared rule at the root member's path, naming the declared ids, and there is no
declaration-order fallback: a presentation decision is never inferred from where an author wrote a
declaration. A document that declares no gate states neither `gates` nor `primaryGateId`, and the
same holds for screens. A host that wants the gate a caller should act on derives it from
`report.gates[report.primaryGateId]`.

The designation is a document-root scalar and not a member of the rule it names, so it takes no part
in `ruleHash` or `behaviorHash`. Re-designating the primary therefore changes `primaryGateId` and
`reportHash` — and neither the section's entries nor any recorded gate override.

[RULES-2.1.14] A `gate` rule MAY declare `activeWhen`, the condition that switches the gate off.
Only a decided `false` deactivates it: an `UNKNOWN` or `DEFERRED` condition leaves the gate in force,
because an inactive gate's verdict is `PASS` and a gate nobody could switch off is not one an author
switched off.

An inactive gate is not a fifth `Outcome`. It reports `active: false` on its entry in `gates` and no
item verdicts, because nothing it judges is read: an item status would be a claim about a check that
did not run. Its rule result is `PASS`, so `rule_ok` answers `true` and a gate folding it opens, and
it records no diagnostic of its own. The result still states the rule's dependency set, as every rule
result does: the condition it read is what turns the gate back on, so a consumer that recomputes from
those fields must revisit a gate that is currently off. `report.rules[gateId].status` is therefore
`PASS` and the gate's entry is what states that the gate never ran.

[RULES-2.1.15] An `item`-scoped rule's outcome is the fold of its row results with `and`
(`spec/semantics/expr-v1.md` `EXPR-8.1.2`), whose precedence is `FAIL` > `UNKNOWN` > `DEFERRED` >
`PASS`. That one answer is what `rule_ok` reads, so a rule whose rows all pass satisfies it, a decided
failure beside an undecided row answers `FAIL`, and an undecided row beside a passing one answers
`UNKNOWN` rather than `PASS`. `report.status` and `no_blocking(kind)` instead classify every row result
under `RULES-1.1.5` and fold the results that block (`RULES-1.1.9`). The distinction matters when a
branch `FAIL` beside an `UNKNOWN` makes `rule_ok` answer `FAIL`: the branch itself blocks nothing, but
the undecided row still makes `report.status` `UNKNOWN` and `no_blocking` `false`. Every row's own
result is still reported under its `rowKey` (`RULES-1.1.10`); the fold decides only the rule's single
answer.

The two boundary cases are part of that contract. A rule over a present, **empty** array produces no
row result at all — no row ran — and the empty fold of `EXPR-10.2.1` is `PASS`, so an empty list
neither blocks nor contributes to `report.status`. A rule over an **absent or `null`** array is not a
rule over an empty one: it reports one undetermined result against the array itself, which does not
fold to `PASS` (`EXPR-10.1.5`).

A test vector states that folded answer: `axiom-cli test` compares the rule's folded outcome with the
case's `expected`, and publishes readiness (`RULES-3.1.2`) counts the same declared expectation. A
case whose record produced no row result at all proves nothing and is refused rather than read as
agreement with a `PASS` fold: the empty fold is a statement about the rule, not evidence that it ran.

## 3. Test cases

[RULES-3.1.1] A rule MAY embed `testCases`. Each case declares `caseId`, `values`, optional `context`,
optional `redacted`, optional `sessionWrites`, optional `accessOverlay` and `expected`, where
`expected` is an outcome or a canonical value. `context` is keyed by declared context root with the
leading `context.` segment omitted; `redacted` lists the `(fieldId, rowKey?)` pairs withheld from the
device; `sessionWrites` lists the pairs this session wrote; and `accessOverlay` states the
host-resolved access overlay the case is read under. A case MAY also declare the environment it runs
under: optional `capabilities` names the capability flags `has_cap` reports for the case
(`spec/semantics/expr-v1.md` `EXPR-7.1.4`); optional `recordDate` states the local record date a
data-bound set table resolves an `in_set` membership against (`spec/semantics/datasets-v1.md`
`DATA-2.1.4`), never a clock; and optional `tier` names the tier the case evaluates on, `server`
when absent (`RULES-1.1.6`).

A field declaration MAY state the evidence for the rule it compiles in the sibling
`<member>TestCases` member — `requiredTestCases` with `required: true` or `requiredWhen`,
`visibleWhenTestCases`, `minimumTestCases`, `maximumTestCases`, `minLengthTestCases` or
`maxLengthTestCases` — and the compiler copies that list onto the synthesized rule as the rule's own
`testCases`. The two spellings are one evidence list: the artifact, the rule's hash and the
readiness fold do not distinguish a declaration's cases from a hand-written rule's, and a member
whose declaration is absent is refused. `minItems` and `maxItems` state a decided fact rather than a
rule (`MODEL-2.1.17`) and carry no evidence member.

[RULES-3.1.2] Publishing a schema REQUIRES at least one case on every branch of a rule's firing
table that a record can reach, and "firing" is the kind's own firing outcome:

- `validate`, `gate` and `screen`: a firing case is one whose expected outcome is `FAIL` (for a
  `screen`, `SCREEN_FAIL` or `SCREEN_REFER`), and a non-firing case is one where the rule does not fire.
- `visible`, `required` and `enabled`: a firing case is one whose expected outcome is `PASS` (the
  field is visible, required or enabled), and a non-firing case is one whose outcome is `FAIL`.
- `compute` and `defaultCompute`: a firing case is one whose expected result is a value, and a
  non-firing case is one whose expected result is `UNKNOWN`.

A branch no record can reach is not required. A `validate`, `visible`, `required` or `enabled`
rule's outcome is its expression's answer, so an expression that is the literal `true` can only pass
and one that is the literal `false` can only fail: the other branch has no case a record could
state, and requiring one would make the rule permanently unpublishable. Such a rule is covered by a
case on the branch it can take, and a conditional rule is always covered by both.

The cases that satisfy this are **executed** evidence, never a declared or stored summary: a passing
embedded vector, or a passing scenario-suite assertion the runner executed against the same compiled
artifact and the same resolved table versions, and that is causal evidence about that rule. The two
sets are unioned, so a rule may be covered by its embedded vectors, by external scenarios, or by
both, and nothing else counts. A failing case is not evidence of the branch it asserted; a suite the
runner refuses against this artifact was executed by nothing; a case whose `expected` states nothing
about the rule that carries it (a screen outcome on a rule that is not a screen, a value on a rule
that decides an outcome) is evidence of neither branch; an assertion that proves nothing about the
rule, an observation no assertion stated, and evidence bound to another artifact's `behaviorHash` or
to a table version this artifact does not pin are not evidence and never satisfy the requirement.

A consequence assertion is evidence of the rule that decided the consequence. The derived form
state a suite reads states what a `visible`, `required` or `enabled` rule decided — a field is
visible or hidden, required or missing a value, enabled or disabled, and a row reports the same
facts — so an assertion about one of those facts credits the one rule of that kind that decided it,
with the branch the runtime's firing table reports for that rule's result. Where no single rule
decided the fact — no rule of that kind, two of them, a container cascade, or an access answer — the
assertion is ambiguous and earns nothing, and a rule the device deferred earns nothing either.

`compile()` executes nothing, so it states declared evidence rather than a readiness verdict: the
branches an artifact's embedded vectors declare, and the gaps those declarations leave
(`declaredEvidence`, which has no `ready` member). A rule whose vectors are omitted or do not cover
every reachable branch therefore shows a gap at compile time even when a scenario suite would cover
it. `verifyPublishReadiness()` is the only entry that states `ready`, and it derives it from the
union it executed. A rule MAY omit `testCases` entirely, and an embedded `testCases` list MUST hold
at least one case: an empty list states no case and is refused.

[RULES-3.1.3] A test case MUST be deterministic: the same compiled schema, complete evaluation input
and environment produce the same result on every target. A case that depends on a clock, a locale or
a random value is invalid.

## 4. Gate overrides and hard gates

[RULES-4.1.1] A gate override records
`{ gateId, actor, reasonCode, inputHash, ruleHash, behaviorHash }` where `gateId` is the `ruleId` of
the gate rule the override applies to (a gate item id is not a gate). The record states no approval
state: approval is a host decision, and Axiom records only the host's decision and the hashes it was
computed against. The gate door `evaluateGate()` weighs
each record against the named gate and refuses a hard gate, a gate its own `activeWhen` switched
off, a stale hash, an unknown gate or an input it cannot read. It also folds the record's declared,
decided blocking facts — an array outside `minItems`/`maxItems`, a `decimal` value above its
`maxScale`, a media constraint, a `rowsFrom` mismatch, and a held value the option domain refuses —
reading the same host facts the caller hands `describeFormState` (an assigned array's manifest and
a loaded `optionSource` domain), so it answers `OPEN` only when readiness, derived from those same
facts, has no decided blocker of those kinds either; an approved override waives its gate, never
those facts. The lower-level
`applyApprovedOverrides()` applies only records whose `gateId`,
`ruleHash` and `behaviorHash` match the report's gate, and throws `AxiomError` at `$.gateRuleId` or
`$.accepted` when no gate or no matching record survives. It cannot weigh `inputHash` (the report
does not carry the record) or a gate's `hard` declaration (the report does not carry the artifact),
so a host MUST use `evaluateGate()` for an untrusted record and MUST NOT expose the low-level call
to one.

`inputHash` is the SHA-256 of the restricted-JCS canonical form of:

```text
{ values, projected, context?, redacted?, recordDate?, tier, capabilities, gateStatus?, gateItems, tables }
```

- `values` is the value tree supplied with the record — the tree the gate was evaluated against. A
  `visible` rule never stops an expression reading a hidden field (`RULES-2.1.10`), so the record the
  gate judged is not the submission, and hashing only the submission would leave a value the gate
  depended on unbound.
- `projected` is the submission the same record and access snapshot would export
  (`CANON-6.1.1`), so a value that stops travelling — a hidden field under an `exclude` policy, a
  value the overlay withholds — changes the hash even though no stored value changed.
- `context` is the context supplied with the record and `redacted` is the set of targets withheld
  from the device, sorted by `(fieldId, rowKey)` so the order a host lists them in cannot move the
  hash.
- `recordDate` is the host's record date, because a data-bound table resolves against it.
- `tier` and `capabilities` are the environment the gate's verdict was decided under, in the one
  order and multiplicity a hash may depend on. A gate's verdict is a function of them, so a
  client-tier approval is not replayable against the server-tier verdict it deferred to.
- `gateStatus` and `gateItems` are the named gate's own decision: the status the report decided
  before any override, and every declared item's status sorted by `itemId`. An approval therefore
  belongs to the verdict it replaced rather than to a fold that happens to be unchanged, and an item
  whose verdict moved is not hidden by an aggregate that did not. They are the **named gate's**, not
  the primary's, so re-designating which gate is primary (`RULES-2.1.13`) leaves every recorded
  approval valid.
- `tables` is every table the evaluation resolved, deduplicated and canonically sorted: for a
  resolved table the commitment `(tableId, tableVersion, tableSha256)`, and for a table that could
  not answer `(tableId, reason)`. Every lookup, miss and `in_set` test contributes
  (`DATA-4.1.1`–`DATA-4.1.5`), so a republished table, a version the artifact did not pin, a new
  hit where there was a miss and a stale table where there was a resolved one all change the hash.
  `asOfDate` is not bound: the record date derives it, and it stays in the provenance as audit
  evidence.

Access is not bound as a member of its own: it reaches the hash only through the submission it
projects (`CANON-6.1.3`), so an overlay that withholds a value that used to travel invalidates the
approval. A record the wire contract cannot read has no `inputHash`, and the caller MUST refuse the
override rather than bind an approval to a record it could not reduce to canonical form. A document
whose signature would travel without a value it binds makes the projection itself refuse
(`CANON-6.1.5`); that is an authoring defect rather than an unreadable record, so its named refusal
reaches the caller instead.

[RULES-4.1.2] A gate declared `hard: true` refuses overrides. The runtime MUST NOT record an override
for a hard gate. A gate its `activeWhen` switched off decided nothing, so the runtime MUST also
refuse an override for it (`inactive_gate`) rather than record an approval for a verdict that never
existed.

[RULES-4.1.3] An override MUST be invalidated when `inputHash`, `ruleHash` or `behaviorHash` no longer
matches; a stale override MUST NOT satisfy a gate. Because `inputHash` binds the record, its record
date, every resolved table version and the gate's own decision inputs (`RULES-4.1.1`), an approval
recorded against one state does not satisfy a gate judging another state — including one where a
set-membership miss became a hit.

[RULES-4.1.4] An override is weighed against the gate its `gateId` names, not only against the
designated primary (`RULES-2.1.13`). A declaration that names no gate the artifact declares is
refused as `unknown_gate` rather than ignored, and an accepted override rewrites the status of its
own gate alone: every other gate's verdict, items and overrides are the ones that evaluation decided.

## 5. Hashes and cycles

[RULES-5.1.1] Every rule has a `ruleHash`: the SHA-256 of its restricted-JCS canonical form (see
`spec/semantics/canonical-v1.md`). The hash covers the rule's identity and meaning, not presentation.
A `visible` or `enabled` rule's `fieldIds` takes part in that form in code-point order
(`RULES-1.1.4`), so listing the same targets in another order leaves the hash unchanged.

[RULES-5.1.2] The schema has a `behaviorHash`: the hash of the artifact's behaviour members together
with the sorted `(ruleId, ruleHash)` pairs (`CANON-3.1.2`). The artifact is projected by inclusion, so
every member participates unless it is named as presentation: `layout`, `messages`, `locales`,
`defaultLocale`, `titleKey`, `labelKey`, `descriptionKey`, `placeholderKey`, a rule's `testCases`
and `note`, the root `primaryGateId`/`primaryScreenId` designation, the `producerVersion` release
stamp and the
`target` packaging tier. A gate's `activeWhen` and a screen's declared
`reasons` are rule members, so they are behaviour and travel in that rule's `ruleHash`. The
withheld alternate a rule, gate item, screen reason or declared option states is behaviour too: it
changes the sentence a result or an availability answer names, so it travels in `behaviorHash`
and, for a rule owner, in that rule's `ruleHash`. A declaration
list of fields is stated in `fieldId` order, and a `visible` or `enabled` rule's `fieldIds` takes part
in that form in code-point order (`RULES-1.1.4`), so listing the same targets in another order leaves
the hash unchanged. Layout, labels, message text and the designation are excluded, so relabelling a
form or designating another gate as the one a caller acts on does not change its behaviour hash, and
every recorded approval stays valid (`RULES-2.1.13`).

[RULES-5.1.3] A `compute`, `defaultCompute`, `required` or `enabled` rule whose transitive read set
contains its own target — directly, through a bare `$it`, `$prev` or `$next`, or through another
computed value — is `CYCLE_DETECTED` at compile time, reported at `$.rules[n].expr` with a detail
naming the rule, the target and the read chain. One code covers each behaviour: a writer that reads
what it writes has no first value, a `required` rule whose condition reads its target can never make
the field required independently of its presence, and an `enabled` rule reading its target self-locks
the control. The `required` refusal applies at every scope, because its expression is the condition
under which the field is required (`RULES-2.1.5`). A cycle MUST NOT be broken by evaluation order or
by a visited-node guard.

The binders are counted by what they head, not by their spelling. `$it.member` and a bare `$it` read
this row, so both reach this row's target. `$prev.member` and `$next.member` read the _sibling_ row's
value and name no part of this row, so they are not binder self-reads; only a bare `$prev` or `$next`
reads a whole row, and a whole row carries every member of it, this row's target included. The
field-level transitive graph does not distinguish rows, so a writer that reads the same member it
writes through `$prev` or `$next` is still `CYCLE_DETECTED`; reading a sibling row's other member is
admitted. A comprehension rebinds all three binders for the elements it iterates, so a path inside its
body is not a read of the enclosing item row.

A `validate` rule is exempt: reading the value it judges is its function.

[RULES-5.1.4] Two rules writing one field is `DUPLICATE_WRITER` at compile time. The compiler MUST
refuse the schema rather than pick one writer. Writers are keyed by their target, so two writers of one
`(arrayFieldId, targetFieldId)` are the same refusal (`RULES-1.1.11`). A container's value carries its
members (`RULES-2.1.11`), so a writer of a container — a record, or the array an item writer
addresses — and a writer of one of its members are two writers of one value and the same refusal,
whichever is declared first.

[RULES-5.1.5] A rule that references a rule id through `rule_ok` MUST reference a declared rule in the
same schema; a dangling reference is `UNKNOWN_IDENTIFIER`.

## 6. Alternatives

[RULES-6.1.1] A `validate` rule MAY declare `suggests`, an ordered list of the alternatives a host may
offer when the rule decides `FAIL`. Each alternative states a `labelKey` and at least one operation;
an alternative that writes nothing offers nothing. `suggests` is admitted on `kind: validate` and
refused on every other kind, because the other kinds state a branch rather than a verdict and an
alternative to one names nothing a host could act on. An empty list is refused. A rule that declares
no alternatives states no `suggests` member, so a document without them compiles to the bytes it always
compiled to.

An alternative is data. The engine evaluates it and reports it, and applies nothing: it never applies
an alternative on its own, never clears an ineligible value because one exists, and never chains an
accepted alternative into a second evaluation that applies another. A host applies exactly the
operations of the alternative a person accepted, as one batch.

[RULES-6.1.2] An operation names a binding the document already declares and writes it:

- `value` sets the binding to the evaluated result of its expression.
- `null` sets the binding to JSON null.
- `remove` removes the binding's value, so the value is absent.
- `append` adds one row to the named array, from a row template whose members are expressions.
- `removeRow` removes one row of the named array, named by a literal key or by the symbolic `current`
  row.

A binding is a `fieldId` and, inside an array, the row it writes. `current` stands for the row the
item-scoped rule judged, which the engine resolves at evaluation, so a compiled artifact states the
relation and a report states the key it resolved to. Two operations of one alternative MUST NOT name
the same binding.

These are compile refusals, each naming the member, the cause and the repair: a target the document
does not declare; a value expression whose type does not match the target's declaration; a target a
`compute` or `defaultCompute` writer owns; a target that is a `signature_ref`; an `append` whose row
template omits the declared natural key; a `removeRow` whose array is `assigned` and whose key is not
`current`; and a `current` row reference in a rule that is not `item`-scoped.

[RULES-6.1.3] Alternatives are evaluated only when the rule decides `FAIL`, against the record as it
is. A rule that decides `PASS`, `UNKNOWN` or `DEFERRED` evaluates none of them, because an
alternative is offered only for a decided failure. Evaluation produces a concrete wire value for
every operation, so a report carries data a host applies rather than source text.

Report assembly filters an alternative by access before it states it. An alternative whose operation
targets a `hidden`, `masked` or `redacted` binding is omitted whole, because a disabled stub is still
an answer about a value the reader may not see. An alternative whose value expression reads a withheld
value is omitted for the same reason. An alternative whose target is visibly `read_only` stays, with
`disabledReason: "read_only"`, so a reader learns the alternative exists while the write guard remains
authoritative at apply. No withheld value appears in an alternative's label, its arguments or its
operations.

The rule blocker readiness states for the same failure carries the alternatives that result does, and
states none when the result states none. The report and the blocker describe one failure, so they
cannot offer different ways to clear it (`ENGINE-7.1.5`).

[RULES-6.1.4] A declared option MAY also state `suggests` (`RULES-7.1.4`). Those alternatives use the
same operation type, the same access filtering and the same apply path as a rule's alternatives. An
option suggestion is not a rule result: it travels on the blocker that states the unavailable code.

## 7. Option availability

[RULES-7.1.1] A declared option MAY state `availableWhen`, the condition under which its code may be
chosen, together with `unavailableMessageKey` and optional `unavailableParams` stating why it may not.
It MAY also state `unavailableWithheldMessageKey`, the parameter-free sentence selected in place of
`unavailableMessageKey` when the reason's arguments are withheld (`RULES-1.1.8`). The condition is
an Expr v1 boolean evaluated in the scope of the field that declares the option,
against the record as it is.

Availability has three states. An option is available when its condition decides true, unavailable
with its reason when it decides false, and undetermined with a cause, `deferred` or `unknown`, when its
condition decides neither. An undetermined option MUST NOT be treated as available. The engine never
clears a code at an unavailable option on the reader's behalf: a value already chosen is retained.

[RULES-7.1.2] Availability is evaluated once per record, on the same access-safe reader the rules
read, after computed writers have produced their values and in the same pass that produces the row
counts an array states. The answer is held on the form snapshot, and it is not a member of the sealed
evaluation report: it states what a control may offer now, while the report carries the decisions the
record was judged by.

[RULES-7.1.3] `availableWhen` is admitted on a declared option only. The compiler refuses it on a
field whose domain comes from `optionSource`, because a host-loaded code is not known at compile time
and no declaration exists to evaluate. It refuses a condition that is not boolean, an unresolved
`unavailableMessageKey`, and a field reference the document does not declare.

[RULES-7.1.4] An option's alternatives are evaluated only for the code the record holds, and only
while that code is unavailable. They clear that blocker through the same operations a rule's
alternative applies (`RULES-6.1.2`). An alternative offered by an option that is available, or by a
code the record does not hold, is not evaluated.

[RULES-7.1.5] A host-loaded option page answers availability itself, because its codes live in the
host's data rather than in the document. An item of such a page is a wire value with a `labelKey`
rather than a code: one whose value spells a code (a `string`, a safe integer, a boolean's `true` or
`false`, or a duration's amount) is named by that code, and a record-valued item (`money`,
`media_ref`, `timeslot`) has no code spelling. An item MAY state `available: false` with
`unavailableMessageKey` and optional `unavailableParams`; the engine takes that answer as given and
evaluates no declaration for a code it does not know. The page answers availability whether or not
it exhausts its domain: an item a partial page carries with `available: false` populates
`unavailableOptions` and can still emit an `unavailableOption` blocker, because the page's own
answer needs no completeness to be decided (`DATA-5.1.2`). A record-valued item's `available: false`
therefore states no code, so it appears in no `unavailableOptions` entry and no `unavailableOption`
blocker, and a consumer that needs a code to name it has no spelling for one. A host page's items
carry no alternatives in this cut, because an alternative a host supplies is a change set the
document did not author.

[RULES-7.1.6] When the record holds a code whose availability is false, the record is blocked: the
readiness view states the `unavailableOption` blocker, and `ENGINE-7.1.7` states its members, why it
is a decided local failure, and how its cause is told apart from `invalidOption`.

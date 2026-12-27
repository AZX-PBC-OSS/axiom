# Axiom Engine v1 — Normative Semantics

**Status:** Normative. **Applies to:** every stateful session over a schema document with
`exprVersion: 1`.

This document defines the session a host holds between evaluations: what an engine is given, the
operations that change it, the pass that follows a change, the patches and subscriptions it emits,
row identity, what it reports, and how a preview differs from a commit. Evaluation is defined by
`spec/semantics/context-v1.md`, `expr-v1.md` and `rules-v1.md`; this document consumes those answers
and never restates them. RFC 2119 keywords apply. Each clause carries a permanent
`[ENGINE-x.y.z]` identifier.

## 1. The session and its inputs

[ENGINE-1.1.1] A **session** is the mutable state one host holds over exactly one compiled artifact:
record, context, overlay, environment and row identity. One engine owns one session; two engines over
one artifact are two independent sessions and the artifact is read-only in both.

[ENGINE-1.1.2] An engine is given the artifact, the initial record, declared context, overlay,
environment (tier, record date, capabilities, lookup port) and ports: an `idFactory` (the only source of
assigned ids, `IDENT-2.1.2`), a scheduler, a cancellation signal, the declared option sources
(`MODEL-3.1.8`) and an evaluation observer. A needed port is refused at open, and no clock, locale,
randomness or ambient state is read (`CTX-1.1.2`, `CTX-4.1.1`).

[ENGINE-1.1.3] The record and context are canonicalised and validated at the boundary before any rule
reads them (`MODEL-7.1.1`, `MODEL-7.1.2`, `CTX-3.1.6`), and a refused value names its path. The overlay
and flattened projection are alternative access inputs (`ACCESS-2.1.1`), and the overlay's
`accessVersion` is what a report states; two access sources, or a disagreeing version, are refused. Artifact-derived structures MAY be shared between
sessions. The session holds client state, and what it withholds is not confidential from the principal
(`ACCESS-7.1.1`).

## 2. Operations and commit

[ENGINE-2.1.1] The session changes only through `setValue`, `setNull`, `removeValue`, `setContext`,
`setEnv`, `setAccess`, `batch`, and `append`, `insert`, `remove`, `move` and `moveRow`. `setNull`
writes an explicit `null` while `removeValue` makes the field absent, a distinction
`CTX-3.1.1` keeps. Another effect is a schema rule, not a new mutation.

[ENGINE-2.1.2] Every value write carries an explicit `MutationOrigin`, which decides the guard exactly
as `ACCESS-1.2.1`–`ACCESS-1.2.3` state: a `user` write to a `signature_ref` field is refused, and
`hydrate` or `sync` is never rejected by a user guard. A signature is a member of the record or
array row that holds it, so a `user` write whose reference is that container and whose value would
set or drop the nested `signature_ref` is the same refusal, named against the container the caller
wrote: a writable container is never the way around the denial, and only the host's `system`-origin
capture ceremony writes a signature.

A structural operation is governed by container access (`ENGINE-2.1.7`), and container access is not
its only guard: an `append` or `insert` whose row carries a `signature_ref` member at any depth, and a
`remove` of a row that carries one, are refused for a `user` origin exactly as a value write is
(`ACCESS-1.2.4`) — the same `checkWrite` answer, `ACCESS_DENIED` named against the array the caller
wrote — because a writable container MUST NOT become the way to set a signature on the way in or to
drop one on the way out. `move` and `moveRow` carry and drop no member, so container access alone
governs them, and only a `user` origin is guarded: `system`, `hydrate` and `sync` are never
access-refused.

[ENGINE-2.1.3] **Staging and atomicity.** An operation computes its whole effect against committed
state before any part is assigned; `batch` stages every operation in issue order and commits once. If
any is refused, the call commits nothing, and the tagged refusal states the code, the field, row or
root it judged where it names one, and the position of the refused operation in issue order, `0` for a
single-operation door (`ACCESS-1.2.4`).

[ENGINE-2.1.4] **Commit point.** A commit is the instant staged effects become committed state; the
pass follows it and reads only committed state. Patches and notifications are emitted from that pass,
never during staging.

[ENGINE-2.1.5] `setContext` replaces one declared root, refusing an undeclared one; the reserved roots
keep their environment-only channel (`CTX-1.2.2`). A root change recomputes the rules reading it and
their closure, and no other rule (`CTX-2.1.7`). `setEnv` changes record date, tier, capabilities or
lookup port and so the environment identity, invalidating every retained result.

[ENGINE-2.1.6] `setAccess` applies the atomic patch of `ACCESS-4.1.1`: it bumps `accessVersion`,
re-resolves every reference, removes the subscriptions `ACCESS-4.1.3` names before the next emission,
and re-checks queued operations. One no longer permitted is dropped with `ACCESS_DENIED`, never
replayed under a later overlay (`ACCESS-4.1.4`).

[ENGINE-2.1.7] Array structural operations are governed by container access (`ACCESS-2.1.6`),
independently of the row members'. An operation identifies a row by identity where one exists; a
position orders the result but never identifies a row (`IDENT-2.1.4`).

[ENGINE-2.1.8] **Listener-write queue.** A write issued from a listener during an emission is queued,
not applied re-entrantly, and commits after that emission in issue order as one batch under
`ENGINE-2.1.3`. Its pass notifies again from committed state, so a listener never sees its own write.
A failing listener is reported to the host and never rolls back the commit. A queued write that is no
longer permitted when it commits is dropped with `ACCESS_DENIED` and named in the pass trace
(`ENGINE-7.1.1`), never replayed under a later overlay.

[ENGINE-2.1.9] **Hydration.** `hydrate(values, manifest?)` replaces the record from a stored payload
and reconciles row identity under `IDENT-3.1.1`: a manifest the payload supplies restores an assigned
array's identity, and a payload that supplies none leaves that array's reconciliation unsupported
rather than inferred. A hydrated payload is stored data, not this session's writes, so the
`write_only` unlock set is cleared.

[ENGINE-2.1.10] **Refusals.** Every operation returns the committed patches, a `queued`
acknowledgement when a listener issued it during an emission (`ENGINE-2.1.8`), or a tagged refusal
carrying the code and, where it names one, the field, row or root it judged: `ACCESS_DENIED`,
`DISABLED`, `ROW_UNADDRESSABLE`, `INVALID_VALUE`, `ROW_KEY_DUPLICATE`, `ROW_KEY_NOT_FOUND`,
`IDENTITY_UNSUPPORTED`, `ID_FACTORY_REQUIRED`, `ROW_INDEX_OUT_OF_RANGE`, `UNKNOWN_CONTEXT_ROOT`,
`STALE_BASIS`, `DRAIN_BUDGET_EXCEEDED` and `EMISSION_IN_PROGRESS`. A value that is valid JSON but
outside its declaration is `INVALID_VALUE` with the path it failed at, and a value write is judged
against the record before any part of it is assigned. An identity the artifact cannot support at
open raises a refusal carrying the same structured code, so no report is ever produced for it.

## 3. The pass

[ENGINE-3.1.1] Every commit is followed by one pass in four phases: **rebuild**, **recalculate**,
**revalidate**, **refresh**. None is observable from outside and no caller may run one alone.

[ENGINE-3.1.2] **Rebuild** produces the computed values in dependency order as an overlay over the
submitted record (`RULES-2.1.7`). A `compute` owns its target unconditionally: no read falls back to a
covered submitted value. `UNKNOWN` and `DEFERRED` propagate as their kinds state, and a
`defaultCompute` with an active override contributes no entry (`RULES-2.1.8`).

[ENGINE-3.1.3] **Recalculate** evaluates the rules in the change set's closure and only those; one
inside runs once even where several questions reach it (`RULES-2.1.12`). **Revalidate** folds diagnosed
facts into status, blockers and readiness without scheduling an expression. **Refresh** derives the
per-binding view, patches and report and notifies section 5; it is the only phase that emits.

[ENGINE-3.1.4] The **dependency closure** is the transitive closure of each rule's record reads
(`RULES-1.1.7`) and context reads (`CTX-2.1.7`), every `rule_ok` target it names (`RULES-5.1.5`), every
block-severity rule of a kind a `no_blocking` query folds (`RULES-1.1.9`) other than the querying rule
itself, and every `visible` rule deciding a field an `is_relevant` or container read consults,
array-of-field targets included (`RULES-2.1.4`, `RULES-2.1.12`). The querying rule is excluded because
its outcome depends on the answer: folding it would make a gate its own dependency, and the clause says
a gate may ask about its own kind.

[ENGINE-3.1.5] A **memo** lives until its pass ends, and nothing derived in one pass is read by a later
one unless keyed by an identity that still holds. An **access-version change** or
**environment-identity change** invalidates every retained result; the environment identity binds record
date, tier, capabilities and every resolved table's commitment (`RULES-4.1.1`, `DATA-4.1.1`–`DATA-4.1.5`).
A retained result replays as its contribution, in evaluation order (`ENGINE-7.1.4`).

[ENGINE-3.1.6] Determinism is a property of state, not history: two sessions reaching the same record,
context, overlay, environment and identity produce the same report bytes and `reportHash`
(`CANON-3.1.3`).

[ENGINE-3.1.7] Status folds through one lattice, highest first: `FAIL` > `UNKNOWN` > `DEFERRED` >
`PASS`, and zero rows fold to `PASS`. `rule_ok(ruleId)` preserves the four-valued outcome, so a
client-deferred server check stays `DEFERRED` rather than collapsing to `false`. `report.status` folds
the `block` rules and the `block` diagnostics through that same lattice, a diagnostic folding as
`UNKNOWN`. A `FAIL` is not always a blocking fact: a `visible`, `required` or `enabled` rule states a
branch on `FAIL` (`RULES-2.1.4`, `RULES-2.1.5`, `RULES-2.1.6`) — the field is hidden, the requirement
does not apply or the control is not enabled — a whole and valid record that contributes nothing to
`report.status` (`RULES-1.1.5`). The same kinds' `UNKNOWN` and `DEFERRED` results still fold, because
nothing was decided, and the report still states each result so a consumer reads the branch.
`no_blocking(kind)` stays boolean (`RULES-1.1.9`) and folds that same classification: it is `false`
for an `UNKNOWN` or `DEFERRED` result and for a `FAIL` that blocks, and `true` when the only failures
are branches. A diagnostic reaches the fold on its own severity, which is why a gate's `UNDETERMINED`
cause is recorded at the gate's effective severity: a `warn` or `info` gate states the same cause
without folding it, and a `block` one blocks through it (`RULES-1.1.5`, `RULES-2.1.2`).

[ENGINE-3.1.8] The fold answers two questions that MUST be asked separately, and an author MUST NOT use
one to model the other. A gate that may be submitted offline composes its server check with
`rule_ok(r_srv)`: the gate verdict is `DEFERRED` on the client and the check is enforced on the server,
so the device hands the decision on rather than refusing it. A gate that asks whether every local
check is decided asks `no_blocking(kind)`, which is `false` for an undecided local rule. `no_blocking`
is a predicate over what this device decided and never a handoff: using it for a server check refuses
the offline submission `rule_ok` exists to admit, and using `rule_ok` for a local refusal lets an
undecided local rule pass.

## 4. Patches

[ENGINE-4.1.1] A patch names the `fieldId` it applies to and, for a row value, that row's `rowKey` with
its wire type preserved (`IDENT-2.1.3`, `IDENT-4.1.3`); one resolving to no single row is invalid. An
array's ordered identity changes when a structural operation moves a row and when a value write
re-keys a natural-key or value-identified row, and either way the commit that changed it carries one
patch naming the array and its new ordered identity beside the values it may deliver (`IDENT-2.1.4`).
A row the commit removed, or a key it no longer addresses, is the absence of that identity, so no
row patch states it.

[ENGINE-4.1.2] There is no patch for an unchanged value: writing what committed state already holds
emits, notifies and evaluates nothing, since equality is canonical wire equality. A patch MUST NOT carry
a value its binding may not receive — a stored `write_only` value, masked plaintext or hidden value, its
length or anything derived from it (`ACCESS-1.3.3`, `ACCESS-1.3.4`). Patches describe one commit, follow
it and precede the next staging.

## 5. Subscriptions

[ENGINE-5.1.1] A subscription is keyed by one **binding key**: the `fieldId` alone, or the `fieldId`
with the row's `rowKey` for a row binding. The key preserves the row key's wire type, so an integer key
and a text key of the same digits are two bindings (`IDENT-4.1.3`).

[ENGINE-5.1.2] Release is idempotent: releasing twice is not an error, releases nothing else, and leaves
every other subscription in place. A subscription whose field became `write_only`, `masked` or `hidden`
is evicted before the next emission (`ACCESS-4.1.3`) — released, not muted: its count becomes zero. A
binding this session stops delivering for another reason — a hydrated record that cleared the writes
it was unlocked by, a write that re-keyed its row — releases the subscriptions it had delivered, and
leaves one it never delivered to, because nothing about that binding changed.

[ENGINE-5.1.3] A listener is notified when, and only when, a fact it is delivered changed in committed
state: the value it may read, its access, its visibility, or the diagnostics the binding carries. A rule
re-evaluated to the same answer, a sibling's change and a message-only change notify nobody. Notification
is at most once per pass per binding, after the commit, and the live subscription count is observable.

## 6. Identity

[ENGINE-6.1.1] Row identity follows the declaration (`MODEL-4.1.1`). A record array declares
`rowKey.mode: "natural"` or `"assigned"` and nothing else: a natural identity is the canonical wire value
of the declared member, an assigned one is minted by the host's `idFactory` (`IDENT-2.1.2`). A scalar or
attachment array with a value domain declares no row key; its identity is the canonical item value.

[ENGINE-6.1.2] An **ordered manifest** exists only for an assigned array (`IDENT-2.1.5`) and is the sole
authority for its order; a natural or value-identified array keeps no parallel list, because a second
list in lockstep is the desynchronisation `IDENT-3.1.2` forbids. A structural operation moves values and
the manifest in one commit, and identity is never written into `values` (`IDENT-1.1.1`).

[ENGINE-6.1.3] Identities are unique within an array (`IDENT-2.1.6`). A repeated natural key or value
identity is a duplicate row key, refused at open and at hydrate, naming the array and the key, and no
session opens. A reference naming no row is row-not-found, never matched to a neighbour.

[ENGINE-6.1.4] A payload without the manifest an assigned array needs hydrates as unsupported
reconciliation (`IDENT-3.1.1`); the engine MUST NOT infer identity from position or value equality
(`IDENT-3.1.2`, `IDENT-3.1.3`). An assigned array present without an `idFactory` is refused at open.

## 7. Observation

[ENGINE-7.1.1] Each committed pass records a **last-pass trace** of counted facts: rule evaluations per
rule, considered record reads, considered context reads, patches emitted, bindings notified and
queued writes dropped. Counts are the contract; no duration or clock reading is normative, and the
trace is the seam that proves only the closure was evaluated. The trace's members are
`ruleEvaluations`, `consideredReads`, `consideredContextReads`, `patches`, `notified` and `dropped`.

[ENGINE-7.1.2] `getField(fieldId, rowKey?)` is the session's per-field accessor and its only per-binding
cache: it returns one binding's frozen derived state (the facts the field entry `deriveFormState`
defines, and for a row binding that row's access, value, requirement, delivery, messages, and effective
visibility, conjuncting the field's visibility with that row's resolved access not being `hidden`, beside
the field's computation) and never evaluates a rule or bumps a version. Two reads of one binding
over one committed state return the same snapshot; a sibling's change leaves it identical, and a
change to that binding replaces it once per pass. Form state is likewise derived, adding no evaluation
(`RULES-2.1.5`, `RULES-2.1.12`).

[ENGINE-7.1.3] `explainField(fieldId, rowKey?, options?)` reports the rules, hashes, provenance,
witness booleans and non-leaking inputs behind one binding's result; `inspectFieldDeps(fieldId)`
reports the closure section 3 uses, context reads included. By default both read the last pass and
derived graph and store no second graph. Each explained rule carries its declared target metadata
(`fieldId`, `targetFieldId` and `overrideFieldId` when declared) and `overridden: true` when the
selected result was produced under an active `defaultCompute` companion override (`RULES-2.1.8`).
Result selection is strictly row-exact (preserving wire type, so integer `1` and string `'1'` are
distinct): when `rowKey` is omitted, an `item`-scoped rule selects no row result and reports
`status: 'UNKNOWN'` with neither `overridden` nor `preOverrideDefault`, never borrowing an arbitrary
row's status or evidence even when `[ACCESS-1.3.4]` omits per-row keys. When a caller opts in with
`{ includePreOverrideDefaults: true }`, `explainField` evaluates only the selected binding's
overridden `defaultCompute` rules on demand at their writer point on an isolated pass (evaluating
only the named `rowKey` for an `item`-scoped rule and skipping `item`-scoped rules when `rowKey` is
omitted) and attaches the resulting `preOverrideDefault` evidence to those rule entries. Reading an
observation changes nothing: no version bump, write, notification, `lastPass()` change, `reportHash`
change, or memo beyond its pass.

[ENGINE-7.1.4] The session's report is sealed from committed state and equals, byte for byte, the
report a stateless evaluation of the same artifact, record, context and environment produces: `access`,
diagnostics, lookups, gates, screens, rules and `reportHash` included (`ACCESS-5.1.1`, `CANON-3.1.3`,
`CANON-3.1.5`). An incremental pass may cache contributions but not change it, and no seam reveals a
`write_only` or masked value (`ACCESS-1.3.4`).

A pass assembles the report **body** and a derived form state carries that body; sealing — the
canonicalisation and SHA-256 that state `reportHash` (`CANON-3.1.3`) — happens once per committed
state, on the first `report()` of that state. Canonicalising is the cost of proving a decision, not of
describing one, so a keystroke that never asks for the report never pays it. The body a form state
carries is frozen like a sealed report and holds every fact `reportHash` is computed over, so the
two cannot disagree; only the digest is added by the seal.

[ENGINE-7.1.5] Readiness is not `report.status`. A `validate` rule that fails on a hidden field still
folds into `report.status` (`RULES-2.1.10`), while readiness presents nothing for a caller to fix there,
so a report may state a finding the host does not act on and neither erases the other. Per-row hidden
bindings (`row.access === 'hidden'`) are excluded from readiness alongside hidden fields, including
blockers, undetermined checks, deferred requirements, undetermined computations, held-option availability,
and declared value refusals. A client may be
ready with a server handoff outstanding: readiness states whether this device holds everything it needs
to pass the record on, never whether every declared rule has passed. A deferred check is a handoff,
not a failure — it is reported for the server to enforce, never as something the client must repair —
and `hasDeferredChecks` states that the handoff exists, so `ready` with `hasDeferredChecks` is
distinguishable from `ready` with nothing deferred.

A stateless `evaluateReadiness()` states the readiness fold apart from the sealed report, because the
report's `status` may not carry it: a declared `minItems`, a media constraint or a `rowsFrom` count is
not a rule result, and a v1 report's status may not change meaning (`EXPR-1.1.4`). The readiness view is
not a report member and is not covered by `reportHash`; it is the same fold `submissionVerdict()` states
as its `outcome`, so the two doors name one verdict and one set of blockers.

Readiness is also not the report on an undecided answer. A block-severity `validate` or `screen` left
`UNKNOWN` by an expression that did not raise is not a failure and not a pass: the record is
**undecided**. The verdict therefore has three arms: `SUBMIT` when nothing local blocks and nothing is
undecided, `BLOCKED` when a decided cause does (and `blockers` names it), and `UNDETERMINED` when
nothing decided is wrong but at least one block check could not be decided. The derived state states
every open question in `undeterminedChecks` — a rule, a required presence, or a screen — and separately
every computed value it could not produce in `undeterminedComputations`; a computation never refuses a
submission, because a writer is not a check the respondent can satisfy (`RULES-2.1.7`). An author who
needs a computed value to be required declares `required` on it, and the requirement is then the open
question. `hasUndeterminedChecks` exists because a record can be `BLOCKED` and undecided at once, so
the verdict alone cannot state the second fact.

A check whose only undecided cause is a read this device may never perform is **skipped**
(`RULES-2.1.1`): it contributes no blocker and no open question, and it does not hold `ready` back. A
check that also read a readable input holding no value stays an open question. The attribution is the
evaluation's own, recorded per rule and per row from the refusals and the unfilled reads each rule's
expressions observed; the sealed report still states `UNKNOWN` and gains no member for it, so a
replayed or re-derived report answers readiness the same way.

[ENGINE-7.1.6] The derived form state an agent reads — the entry `getField` returns (`ENGINE-7.1.2`)
and the summary it belongs to — states whether the control is `fillable`, its required verdict as the
four-state `missingRequired` — `missing`, `satisfied`, `undetermined` or `deferred` (`RULES-2.1.5`) —
with an array member's folded `missingRequired` excluding per-row hidden bindings
(`row.access === 'hidden'`), the
`invalidValue` when a written value left the declared domain, the `options` or `optionSource` it offers
(`MODEL-3.1.8`), and `ready` with `hasDeferredChecks`, `verdict` with `undeterminedChecks` and
`hasUndeterminedChecks`, and the `undeterminedComputations` it could not produce. `deferred` is the
server's value, not an open question: the requirement is enforced where the value lives. An agent therefore
discovers what it may fill, what is missing, what is invalid and what is still undecided from the same
snapshot a renderer draws, without reading a report or a withheld value (`ACCESS-1.3.4`). It formats and
parses a money value from the field's declared `(currency, scale)` (`MODEL-2.1.15`), never from
host-supplied format configuration, and it reports a deferred check as the handoff `ENGINE-7.1.5`
describes rather than retrying it.

[ENGINE-7.1.7] The derived form state states availability beside the domain it belongs to: a field's
`unavailableOptions` lists each declared or host-loaded code whose availability is not true, whether
the record holds it or only offers it, with its state (`unavailable` or `undetermined`), the reason
it states where it states one, and the `cause`
(`deferred` or `unknown`) when it is undetermined. Readiness states a blocker whose kind is
`unavailableOption` for a held code that decided unavailable, naming the field, the row, the code and
the reason, and carrying the alternatives the option offers (`RULES-7.1.4`). The blocker is a decided
local failure, so a record with one is `BLOCKED` and never `UNDETERMINED` on that count. A held code
whose availability is undetermined is an open question rather than a failure: it appears in
`undeterminedChecks` with its field, row, code and cause, and readiness is `UNDETERMINED` for it,
never `SUBMIT`.

The value is retained in every case. Readiness states that the held code may not be used; it never
clears it, and the record, the draft, the submission projection and every recorded approval keep the
value that was chosen. A code a complete domain does not offer stays `invalidOption`, so a host
tells "this domain no longer offers your code" from "this code is offered and this record may not
hold it". A code the loaded pages do not show while the host's domain is incomplete states no
refusal at all: the answer waits until the domain completes (`DATA-5.1.3`), because absence from
partial evidence is not evidence of removal. The availability answers the loaded pages do carry
decide on their own, complete domain or not (`RULES-7.1.5`).

`RULES-7.1.2` states where the availability answer is held and why the sealed report does not carry
it; this clause consumes that answer.

## 8. Preview and commit

[ENGINE-8.1.1] A **candidate** is a derived view of committed state with proposed operations applied,
produced without assigning committed state, bumping a version, emitting a patch or notifying a listener,
and it names the basis it came from. A discarded candidate commits nothing: an abandoned render,
transition or preview leaves committed state and trace byte-identical.

[ENGINE-8.1.2] A write issued from a candidate whose basis is no longer committed state is refused
with `STALE_BASIS`, not applied: a preview may propose, and only the current basis may accept. A
candidate belongs to the session whose `preview` produced it; another session refuses it the same
way even when its numeric basis matches. The refusal names the stale basis and the caller re-derives
— `ENGINE-2.1.3`'s rule, applied to time. Committing a candidate is one commit under `ENGINE-2.1.4`,
staged as a batch, and a candidate is never observable to another subscriber.

### Candidate delta

[ENGINE-8.2.1] `propose` states a candidate together with the delta applying it would move. The delta
is one member per fact: `baseReportHash` and `candidateReportHash` are the digests of the two reports;
`addedBlockers` is the blockers the candidate states that committed state does not, and
`clearedBlockers` the ones committed state states that the candidate does not; `changedComputations`
is every system-computed value the change set moves, each with its before and after value, a side
absent where the writer produced none, and `withheld` in place of both when the access answer keeps a
side from this reader; `pendingChecks` is every check whose candidate status is `DEFERRED` or `UNKNOWN`
and whose committed status was not that same one, named by rule and status and by no row;
`overwrittenValues` is every value, `null` or `remove` target whose committed value the change set
replaces, excluding a target the record does not hold, one the write does not change, and one whose
delivery withholds the committed value; `structuralChanges` is every row the change set appended or
removed, with the row key the array addresses it by where one resolves; and `staleDomains` is every
host option source's `sourceId` whose `dependsOn` names a field the change set touches, where touching
follows the declaration tree to a written field's declared ancestors and descendants, and a write of
the value committed state already holds touches them too, because a page is answered for the state it
was loaded against. An insert states no structural change, because the shape names append and
removeRow, and a move only reorders rows. The delta is a pure fact about committed state and the
candidate: every member is read from the two derived states, the two report digests they state and the
operations the caller proposed, so it neither evaluates a second time nor assigns anything. `propose`
states `addedBlockers` eagerly, because a staging decision reads only that set, and builds the rest of
the delta on the first read of its `delta` member, so a caller that never reads it seals neither
report.

[ENGINE-8.2.2] A blocker's identity is its kind and the facts that decided it, arm by arm: a `rule`
blocker's `ruleId`, `fieldId`, row and `messageKey`; a `required` blocker's `fieldId`, row and
`messageKey`; a `gate` blocker's `gateId`, `itemId` and `messageKey`; a `screen` blocker's `screenId`
and `messageKey`; a `cardinality` blocker's `fieldId` and `bound`; a `scale` blocker's `fieldId`, row
and `member`; a `media` blocker's `fieldId`, row, `index` and `member`; a `rowCount` blocker's
`fieldId`; an `unavailableOption` blocker's `fieldId`, row, held `code` and `messageKey`; and an
`invalidOption` blocker's `fieldId`, row and the refused `value` or `path`. A message payload
(`params`) is not identity, and the identity is compared as canonical text, so an integer row key and
its text spelling never collide. Two blockers with one identity are one failure, so replacing
unavailable code A with code B on one binding is one cleared blocker and one added blocker even when
the reason is identical or absent, and a failure that survives a change set is neither added nor
cleared. A computed value the access answer withholds states `withheld` in place of its two sides, and
a change set the engine refuses states no delta at all.

[ENGINE-8.2.3] A candidate commits the state it displayed. An appended row's key is minted once,
when the candidate is derived, and the commit installs that key, its manifest and its report instead
of deriving the batch a second time. `commit` accepts only a candidate this session derived for its
current basis: either the candidate object returned by `preview` or `propose`, or a by-value copy
carrying this session, the current basis, and the canonical operations and displayed form state
matching a candidate derived on that basis. The per-basis lookup is cleared when the basis advances,
and an unknown or un-derived candidate is refused with `STALE_BASIS` rather than re-derived from its
operations.

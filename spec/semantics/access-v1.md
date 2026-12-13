# Axiom Access v1 — Normative Semantics

**Status:** Normative. **Applies to:** every schema document with `exprVersion: 1`.

This document defines the five access states, the four-level overlay precedence, what each state means
for reads and writes, what mid-session revocation must do atomically, and where access appears in the
evaluation report. RFC 2119 keywords apply. Each clause carries a permanent `[ACCESS-x.y.z]`
identifier.

RBAC stays outside the schema: the host owns roles, and it passes an overlay. Axiom resolves access
for presentation and consistency — which controls render, which are editable, which values the UI and
the rules may answer from. It is never the mechanism that keeps a value confidential or a write
authorised: client code is untrusted, so the host API redacts on read and authorises on write, and a
server re-derives any value it acts on (`ACCESS-7.1.1`–`ACCESS-7.1.6`).

## 1. Access states and write origins

[ACCESS-1.1.1] `FieldAccess` is exactly `read_write`, `read_only`, `write_only`, `masked` or `hidden`.

[ACCESS-1.1.2] `MutationOrigin` is exactly `user`, `system`, `hydrate` or `sync`.

[ACCESS-1.2.1] Only `origin: 'user'` writes are access-guarded. A user write to `read_write` or
`write_only` succeeds; a user write to `read_only`, `masked` or `hidden` fails with `ACCESS_DENIED`.

[ACCESS-1.2.2] A `system` write (a computed value, or a server enrichment pipeline) succeeds on a
`read_only` field. It MUST NOT make a `masked`, `hidden` or stored `write_only` value readable.

[ACCESS-1.2.3] `hydrate` and `sync` writes are data ingestion, not user intent. They MUST NOT be
rejected by user write guards, and they MUST NOT change access state.

[ACCESS-1.2.4] A refused write MUST report exactly one code and the reference it named, never the
value, its length or any property derived from it: `ACCESS_DENIED` when the resolved access does not
permit the write, when a `user` write targets `signature_ref` regardless of overlay, or when a `user`
write names a value a `compute` or `defaultCompute` rule owns (`RULES-2.1.7`) — the pass replaces
what a writer owns, so the control and the refusal agree that the session keeps the computed value
rather than the typed one; `DISABLED` when access permits the write but an `enabled` rule fails;
`ROW_UNADDRESSABLE` when the value exists once per row and the reference names no row; and
`INVALID_VALUE` when a `hydrate` or `sync` write would change a value it may only confirm. A reference
the artifact does not declare, and a structural operation on a field that is not a declared array, are
`ACCESS_DENIED` as well, because no access answer could permit a write no host can address. The write
predicate is `checkWrite`; `user` is the only guarded origin, `system` writes are never access-refused,
and `hydrate`/`sync` confirm only an unchanged value.

[ACCESS-1.3.1] `write_only` lets a user write the field. The UI and the rules may see only the value
written in the current session, or a stored value the host names in `sessionWrites` to resume a
draft it is allowed to read, so a format check on a newly typed value still runs. A stored or
hydrated value that neither the session nor `sessionWrites` names is never shown, never sent to
subscriptions or diagnostics, and never exported. A value this session wrote reaches its control,
every rule expression, an availability or visibility predicate and the submission projection; it is
still never quoted into a message parameter, a suggestion value, a presentation readout or a dataset
lookup key, because a session write unlocks delivery and never quoting (`ACCESS-1.3.4`).

[ACCESS-1.3.5] An access answer is per reference, and an array is asked two ways. A rule that
answers once per row asks about that row: a row-exact restriction is the row's answer, a member the
server holds is `DEFERRED` for its row, and the rows beside it keep their own answers. A read of the
container as one value is refused (`UNKNOWN`) or deferred whole when any row of it withholds a cell,
because the list an expression would receive is missing part of a row. Both answers are the same
access algebra; they differ in the question, never in the rule that decides it.

[ACCESS-1.3.2] An expression that reads a stored `write_only` value returns `UNKNOWN` and records
`ACCESS_DENIED`, unless the value was written in the current session or the host names it in
`sessionWrites`. `allowMaskedRead` never unlocks a stored `write_only` value.

[ACCESS-1.3.3] A `masked` field delivers `value: undefined` plus `maskedDisplay` to the UI, and a
`hidden` field is not delivered at all. Both read as `UNKNOWN` to expressions unless the field is
listed in `allowMaskedRead`.

[ACCESS-1.3.4] A mask, hide or write-only refusal MUST NOT leak the refused value, its length, or any
property derived from it into a diagnostic, a report or an error message. The one exception is a
value an expression derives from a read `allowMaskedRead` lifts (`ACCESS-1.3.3`): that value is the
expression's own output and MAY be emitted on a target whose own access permits delivery. A payload
that would quote the lifted read itself — a message parameter, a lookup key or a presentation
readout — is still refused, and a stored `write_only` value is never lifted (`ACCESS-1.3.2`).

A `write_only` value this session wrote is delivered and is quotable by nothing: the same parameter,
suggestion value, presentation readout or lookup-key refusal applies to it, and a dataset call whose
key or as-of operand is such a value resolves `UNKNOWN` with no provenance, because a decided
lookup states the key it resolved on and a report cannot omit one of its own members. A natural row
key is a value too: a row whose key declaration answers `write_only` is a row the report, the
diagnostics and the derived row entries never name, while every rule about it still decides — the
refusal is the identity's spelling, never the verdict.

An author may state a parameter-free sentence for the case the arguments are withheld
(`RULES-1.1.8`). It names no value and interpolates nothing, because the compiler refuses any
interpolation in a params-less slot, so selecting it discloses no more than the fact that a value
the reader may not see was read. Where the author declared none, the host's missing-argument
handler and then its generic withheld copy provide the answer.

## 2. The overlay and precedence

[ACCESS-2.1.1] The overlay is
`{ accessVersion, defaultAccess, allowMaskedRead?, rules[] }` where each rule is
`{ kind, match, access }` and `kind` is `exact`, `template`, `container` or `section`. The
`accessVersion` is a member of the overlay and nowhere else: a report derives the version from the
resolved overlay, and a caller that also states `env.accessVersion` disagrees with the overlay is
refused with `ENGINE_ERROR` rather than allowed to report a version its overlay never had. A
flattened `AccessEntry[]` projection is a second first-class input for a host that has already
resolved access per reference rather than keeping role rules as an overlay. Neither input is
deprecated. A call that supplies both is refused for the same reason, because one of the two could
be a stale answer.

[ACCESS-2.1.2] `defaultAccess` MUST be fail-closed. A host that does not say otherwise gets
`read_only`.

[ACCESS-2.1.3] The specificity order is `exact` > `template` (`fieldId@*`) > `container`
(`recordFieldId.*`) > `section` (`sectionId`) > `defaultAccess`. The most specific matching rule set
wins.

[ACCESS-2.1.4] Matches are resolved against immutable identifiers, never against display paths: `exact`
matches a scalar `fieldId`, an array-container `fieldId`, or `fieldId@rowKey` for one item; `template`
matches every row of one array field; `container` matches a nested record subtree even when that
subtree is in no section; `section` is inherited by every member field of the section. An `exact`
rule's row suffix carries the row key's wire type — the integer `7` is `fieldId@number:7` and the text
`"7"` is `fieldId@string:7` — so a rule and a session write cannot name two different rows with one
spelling. A `section` rule inherits through a record that declares the section, and matches
`annotations.sectionId` only: a layout `sectionId` is a presentation anchor and never an access
authority, so moving a control in the layout or renaming a display section cannot change a grant.

[ACCESS-2.1.5] Two rules of the same specificity intersect orthogonally on
`(canRead: 'full' | 'masked' | 'none', canWrite: boolean)`, where `read_write` is `(full, true)`,
`read_only` is `(full, false)`, `write_only` is `(none, true)`, `masked` is `(masked, false)` and
`hidden` is `(none, false)`. `canRead` meets by taking the more restrictive of the two (`none` beats
`masked` beats `full`) and `canWrite` meets by AND. The complete meet table is:

| meet             | `read_write` | `read_only` | `write_only` | `masked` | `hidden` |
| ---------------- | ------------ | ----------- | ------------ | -------- | -------- |
| **`read_write`** | `read_write` | `read_only` | `write_only` | `masked` | `hidden` |
| **`read_only`**  | `read_only`  | `read_only` | `hidden`     | `masked` | `hidden` |
| **`write_only`** | `write_only` | `hidden`    | `write_only` | `hidden` | `hidden` |
| **`masked`**     | `masked`     | `masked`    | `hidden`     | `masked` | `hidden` |
| **`hidden`**     | `hidden`     | `hidden`    | `hidden`     | `hidden` | `hidden` |

The meet is commutative and idempotent, and it MUST NOT widen access: a value absent from the table's
own cell would be a widening.

[ACCESS-2.1.6] Array container structural operations (`append`, `insert`, `remove`, `move`) are governed
by an `exact` rule on the container's `fieldId`, independently of the access of the row child fields.

## 3. Reads, presence and redaction

[ACCESS-3.1.1] `present(p)` and `absent(p)` read presence metadata and never the value. A masked or
hidden field that is present reports present, and never reports `absent === true`, so a rule cannot
conclude "nothing recorded" from an access decision. A stored `write_only` value is present in the same
way: `present(p)` is `true` while the value read is denied, because presence is metadata and the value
is what `ACCESS-1.3.3` withholds.

[ACCESS-3.1.2] A server-omitted (`redacted`) field reads as `DEFERRED`, not `UNKNOWN`, because its
value exists and belongs to a server-tier evaluation.

[ACCESS-3.1.3] Validation diagnostics are the only place a refusal becomes visible, and they carry a
code, a message key and a field reference — never a value.

## 4. Atomic mid-session revocation

[ACCESS-4.1.1] `setAccess(next)` bumps `accessVersion` and applies in one atomic patch: effective
access, visibility, available options, diagnostics, subscription removal for newly `write_only`,
`masked` or `hidden` fields, and a re-check of every queued draft operation.

[ACCESS-4.1.2] After revocation, a write to a downgraded field MUST fail with `ACCESS_DENIED` in the
same turn. It MUST NOT be applied and then filtered later.

[ACCESS-4.1.3] A subscription whose field became `write_only`, `masked` or `hidden` MUST be removed
before the next emission, so a stale listener cannot observe a value it may no longer see.

[ACCESS-4.1.4] A queued operation that is no longer permitted MUST be dropped with an `ACCESS_DENIED`
refusal, named in the pass trace's `dropped` list (`ENGINE-7.1.1`, `ENGINE-2.1.8`). It MUST NOT be
retained and replayed against a later, more permissive overlay.

## 5. Reporting and the metaschema

[ACCESS-5.1.1] The evaluation report records `accessVersion` and the effective access projection for
every field the evaluation considered, as `{ fieldId, access }`. The version is derived from the
resolved overlay, never read from the environment as an authority. The answer is per declaration,
never per row: a container read carries every row it holds, so an entry that withholds one row
already answers the container, and a row key would restate only part of an answer the entry already
gives. The projection states the resolved state only; it never states the overlay's rules.

[ACCESS-5.1.2] A server that receives a report MUST NOT accept the client's projection as evidence
that a field was readable, that a gate passed or that the record is complete. It re-derives the
projection from its own overlay and re-evaluates the record, treating a mismatched `accessVersion` as
one more reason to do so (`ACCESS-7.1.4`).

[ACCESS-5.1.4] A projection carries at most one entry per field, in `fieldId` code-point order
(`CANON-3.1.6`). Two entries for one field would make the effective access depend on lookup order, and
the report hash would pin whichever order happened to win.

[ACCESS-5.1.3] Because access is never a schema concern, the report metaschema
(`spec/metaschema/report.v1.json`) is the only wire contract that declares `FieldAccess`. The overlay
itself is a host-supplied runtime value, not a schema document.

## 6. Read-only diagnostics and gate policy

[ACCESS-6.1.1] `readOnlyDiagnostics` is a UI display bucket, never an enforcement mechanism. It holds
the diagnostics a `read_only` or `masked` field produced for display beside the control, and it is
never consulted when deciding whether a gate blocks.

[ACCESS-6.1.2] A non-hard gate declares how a read-only diagnostic affects it:
`onReadOnlyError: 'defer' | 'warn' | 'block'`. `defer` reports the diagnostic and hands an
undecided verdict to the server: the gate reports `DEFERRED`, which does not block a client submit
and is enforced on the server (`RULES-2.1.2`). `warn` reports it and opens the gate, so a gate whose
items were undecided is `PASS` on this device without blocking. `block` fails the gate. A decided
`FAIL` stays a failure under every policy, because the policy governs an undecided verdict rather
than a decided one. A hard gate always blocks (`RULES-4.1.2`); it declares no policy because it has
no permissive setting, and the compiler refuses a hard gate that declares one.

[ACCESS-6.1.3] A gate that declares no `onReadOnlyError` is `block`. Silence must fail closed: an
undeclared policy on a safety gate may never be read as permission.

[ACCESS-6.1.4] The projection a report carries (`ACCESS-5.1.1`) is what the host re-checks a
`readOnlyDiagnostics` bucket against; the bucket itself is display state and is never hashed into the
report.

## 7. The security boundary

[ACCESS-7.1.1] Client code is untrusted code. A principal can read everything the device holds and
submit anything it chooses. The overlay, the write predicates (`ACCESS-1.2.1`–`ACCESS-1.2.4`), the
report projection (`ACCESS-5.1.1`) and `readOnlyDiagnostics` (`ACCESS-6.1.1`) are consistency and
presentation state: they keep the controls, the rules and the refusals agreeing with a decision the
host API already made. They are never an authorisation or confidentiality mechanism, and no clause in
this document may be read as one.

[ACCESS-7.1.2] A host MUST redact or omit a value on read, before the record reaches the device. The
engine's handling of `hidden`, `masked`, a stored `write_only` value and a server-`redacted` value is
consistency plus non-amplification: it never delivers a value it was given to a place the resolved
access withholds, and it cannot detect a host that sent too much. A host that delivers a value it
should have withheld has disclosed it; no engine answer is a remedy.

[ACCESS-7.1.3] A host MUST validate and authorise every write itself, and reject a write it does not
accept rather than filter it afterwards. The four client write refusals (`ACCESS-1.2.4`) exist so the
control and the refusal agree; a client that ignores them can still submit, so the host's write path
is the only one that decides whether a change is committed.

[ACCESS-7.1.4] A server MUST NOT accept a client-produced `reportHash`, `accessVersion`, access
projection, gate verdict, override record or submission projection as evidence of authorisation,
completeness or freshness. It re-derives each of them from its own overlay, environment, record date
and tier, and treats a mismatch as a reason to re-evaluate (`ACCESS-5.1.2`).

[ACCESS-7.1.5] A `signature_ref` verification recomputes the binding digest over the covered values,
their target list and the recorded schema version, and compares it with the stored `dataHash`. It
proves integrity of the covered values relative to that digest: not who signed them, not that the
signature is authentic, and never permission. Signing, key custody, blob storage and the policy over
`status`, `signerRole` and revocation are the host's; a server applies that policy with its own trust
material, and a client verification answer, including a `system`-origin capture the engine accepted
(`ACCESS-1.2.4`), states only that the covered values on this device still match the recorded digest.

[ACCESS-7.1.6] No engine output is confidential. Diagnostics, explanations, option labels and message
arguments are visible to the principal, so the engine MUST NOT spell a value its access answer
withholds (`ACCESS-1.3.4`): the refusal exists so the engine does not amplify a value it happens to
hold, not so it can keep one.

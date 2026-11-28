# Axiom Evolution v1 — Normative Semantics

**Status:** Normative. **Applies to:** every schema document with `exprVersion: 1`.

This document defines how a schema changes without destroying recorded history: schema versions,
identifier-keyed upcasters, deprecation instead of deletion, layered overlay compilation, and the
in-flight rule that decides which version a draft is judged against. RFC 2119 keywords apply. Each
clause carries a permanent `[EVOL-x.y.z]` identifier.

## 1. Versions

[EVOL-1.1.1] `schemaVersion` increases on every published change to values, validation or computed
behaviour. A change to layout or message text alone MAY publish without a version bump, because it
changes neither the behaviour hash nor a signature's coverage.

[EVOL-1.1.2] Every report records the `schemaVersion` and `behaviorHash` it was produced under. A server
MUST NOT accept a report produced under a version it cannot resolve.

[EVOL-1.1.3] Published schema documents are retained for the retention window. A published version is
readable forever; it is never rewritten.

## 2. Identifier-keyed upcasters

[EVOL-2.1.1] A version transition is expressed as a set of upcasters keyed by `fieldId`, never by path.
Moving a field in the layout therefore never requires an upcaster.

[EVOL-2.1.2] An upcaster maps a value recorded at version `n` to its value at version `n+1`. Upcasters
MUST be total over recorded values, MUST be deterministic and MUST NOT read a clock, a locale or a
random source.

[EVOL-2.1.3] Upcasting runs before validation of the new version. A value that cannot be upcast MUST
fail with an explicit diagnostic naming the field and the versions involved; it MUST NOT be dropped or
replaced with a default silently.

[EVOL-2.1.4] A `money` field whose currency or scale changes needs an upcaster that states the
conversion. A silent scale change would silently change the recorded amount. The same rule covers
every member that decides how a value parses: a `quantity` field whose declared `units` or `scale`
changes, and a `duration` field whose `unit` changes, need an upcaster, because those members are
part of the value the declaration admitted (`MODEL-2.1.21`, `MODEL-2.1.24`). An array's item domain
is compared the same way, so a change to a scalar array's item money, quantity or duration domain is
refused without one. A unit list that admits the same codes in another order is one domain: `units`
is a set, and its declaration order is presentation.

[EVOL-2.1.5] The runtime represents an upcaster set as `Upcasters = ReadonlyMap<sourceVersion,
ReadonlyMap<fieldId, Upcaster>>` and the retained artifacts as `SchemaCatalogue =
ReadonlyMap<schemaVersion, CompiledSchema>`. Both are runtime vocabulary; the _values_ of both — the
published artifacts and the transforms — are the host's retained history. An absent map for a version
the catalogue retains is an identity hop: the version validates differently but changes no recorded
value, so a host may publish a version for a new rule without publishing a transform.

[EVOL-2.1.6] A declaration that holds a value of its own — no declared members — is a leaf. Upcasting
moves each leaf's recorded value from the path the source version gives its `fieldId` to the path the
target version gives it; a leaf inside an array is carried row for row, and the row is never an
upcaster key or an upcaster input. A record container and a record array are rebuilt from their
leaves, so a field that moved between containers leaves no stale copy behind. What the record holds
is kept as it was recorded: an empty record, an empty list, the authored `null` and every row —
including a row whose declared values are all absent — keep their place, while a container the
record does not hold is never invented. A hop that changes no value therefore carries the record
back unchanged, which is what makes an identity hop an identity.

[EVOL-2.1.7] `upcastRecord()` is total and returns a tagged outcome: `{ kind: "upcasted", values,
schemaVersion }` — the values and the version they now satisfy — or exactly one refusal —
`version_not_retained` (a version the catalogue does not hold, including one between the record's and
the requested version), `no_path` (a request for an older version), `field_unresolved` (a declaration
or stored member one of the two versions does not name, a field whose row structure cannot be paired,
or a value domain that changed without an upcaster), or `value_refused` (an upcaster declined the
value). Every refusal names the `fieldId` and the `from`/`to` versions where they apply, and
`value_refused` names the cause and never the value. The request's record is never mutated. A
same-version request is still a request about a version: it answers `upcasted` only when the catalogue
retains that version, and `version_not_retained` otherwise, so `upcasted` never names an artifact the
host cannot resolve later.

[EVOL-2.1.8] A money upcaster reads a host-supplied `CurrencyContext`: an `asOf` civil date and the
rates the host states for that date. The runtime never infers a rate, an as-of date or a rounding
mode, because a conversion it invented would be a recorded amount it changed.

[EVOL-2.1.9] Signature verification runs on the record as it was recorded, before any upcaster runs:
the verifier resolves `signature_ref.schemaVersion` through the catalogue and recomputes the binding
from the values that version's declarations locate (`CANON-4.1.3`). A signature therefore survives a
layout change and an upcast that transforms a covered value, and an edit made after the upcast
requires re-signing at the new version.

## 3. Deprecate, never delete

[EVOL-3.1.1] A retired field is marked `annotations.deprecated: true` and kept. Its `fieldId` remains
reserved forever, because signatures, digests and historical reports bind to it.

[EVOL-3.1.2] Deleting a `fieldId`, reusing it for a different meaning, or renaming it is forbidden. A
renamed field is a new `fieldId` plus a deprecated old one plus an upcaster.

[EVOL-3.1.3] A deprecated field MUST NOT acquire new rules or become required.

[EVOL-3.1.4] A message key used by a retained report MUST remain resolvable for the retention window,
even when no current field uses it.

## 4. Overlay compilation

[EVOL-4.1.1] A configuration is compiled from a base schema plus an ordered set of overlays (for
example tenant then process). Overlays compose; they do not replace the base.

[EVOL-4.1.2] An overlay MUST NOT remove a field that a retained signature covers, and MUST NOT rename
a `fieldId`. The compiler MUST refuse such an overlay and name the covered target it would break.

[EVOL-4.1.3] An overlay MAY narrow a validation, hide a field, or add a rule. It MUST NOT widen a safety
shutoff or turn a `block` severity into something weaker without a new schema version.

[EVOL-4.1.4] The compiled result reports the base version and each applied overlay version, so a
dispute can be resolved by naming exactly which configuration produced the artifact.

## 5. Drafts in flight

[EVOL-5.1.1] A draft records the `schemaVersion` it was created under. Validation of a reopened draft
runs against that recorded version first, and the host decides whether to upcast and re-validate
against the current version.

[EVOL-5.1.2] An implementation MUST NOT silently re-judge an in-flight draft against a newer version,
because a newly added rule would change the result of work the user already completed.

[EVOL-5.1.3] When a draft is upcast, the resulting report names both the recorded and the new
`schemaVersion` so the transition is auditable.

[EVOL-5.1.4] `selectEffectiveSchema(catalogue, { recordedVersion, adoptInFlight })` returns a tagged
`{ kind: "selected", first, second? }`. `first` is always the artifact at the recorded version.
`second` is present only when `adoptInFlight` is true and the catalogue retains a version newer than
the recorded one, and it is the newest retained version. Reporting both, rather than replacing the
first, is what makes the transition auditable. Adoption is data: the answer never reads a clock, and
`recordDate` selects dataset rows, never a schema version.

[EVOL-5.1.5] A recorded version the catalogue does not retain is a tagged `version_not_retained`
refusal, never a silent substitution of a version the host does hold. The same refusal is what
`upcastRecord()` states for an unretained version on or between its two endpoints.

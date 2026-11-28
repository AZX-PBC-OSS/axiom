# Axiom Canonical v1 — Normative Semantics

**Status:** Normative. **Applies to:** every schema document with `exprVersion: 1`.

This document defines the canonical form of a value, the two hashes an artifact carries, the digest a
signature binds to, and the pure readiness checks the offline artifact layer exposes. RFC 2119 keywords
apply. Each clause carries a permanent `[CANON-x.y.z]` identifier.

## 1. Restricted canonical JSON

[CANON-1.1.1] Canonical JSON is RFC 8785 (JCS) applied to a value that already satisfies the restricted
profile. A conforming implementation MUST reject a value outside the profile; it MUST NOT repair it.

[CANON-1.1.2] The profile admits objects with string keys, arrays, strings, booleans, JSON integers
within `±(2^53 - 1)` and `null`. Canonical `decimal`, `date`, `instant` and code values are strings, and
`money`, `media_ref` and `signature_ref` are objects in their canonical shape.

[CANON-1.1.3] The profile rejects: `-0`; any non-integer number, `NaN` and `Infinity`; unsafe integers;
`BigInt`; a `Decimal` instance; a class instance or any non-plain prototype; boxed `String`, `Number`,
`Boolean` and `Symbol`; accessors on any visited object; a callable `toJSON`, own or inherited — an own
one is refused by name, and an inherited one is refused with the prototype that supplies it, because a
prototype other than `Object.prototype` or none is outside the profile; `undefined`, functions and
symbols as values or as keys; sparse arrays; non-index properties on arrays; and cycles.

The name is not reserved. A data member merely _named_ `toJSON` is admitted and hashes as the ordinary
string key it is, because the profile reserves behaviour rather than a spelling (`CANON-1.1.2`). The one
chain the profile admits — `Object.prototype`, or none — cannot decide a byte either: the canonicaliser
copies its input onto prototype-less containers before serialising, so a host-installed
`Object.prototype.toJSON` is never invoked and the text is a function of the copied data alone
(`CANON-1.1.1`).

[CANON-1.1.4] Every rejection MUST name the path and the offending class of value. An implementation
MUST NOT stringify, coerce or drop the offending value and continue, because a silent coercion produces
a hash that no independent implementation can reproduce.

[CANON-1.1.5] JSON ingestion MUST reject duplicate object member names before validation and before
hashing. A parser that keeps the last duplicate silently makes two documents hash alike.

[CANON-1.1.6] Strings are serialised as RFC 8785 JSON strings: the RFC 8785 escape set, with non-ASCII
characters emitted as their UTF-8 bytes rather than `\u` escapes. Object members are sorted by UTF-16
code unit order as JCS requires. A non-ASCII value MUST hash by its UTF-8 bytes, so `é` and its
decomposed spelling are different canonical values. Only a digest is lowercase hexadecimal
(`CANON-1.1.7`); the canonical text itself is never hex-encoded.

[CANON-1.1.7] Hashing is SHA-256 and the result is lowercase hexadecimal. The digest input is the
canonical JSON text encoded as UTF-8.

[CANON-1.1.8] Where a clause, a report or a derived diff states **code-point order**, the comparison
is lexicographic over Unicode code points, never over UTF-16 code units and never a locale collation.
The distinction is observable for astral text: `U+1F600` follows `U+FFFD` in code-point order, while
its first UTF-16 code unit (`U+D83D`) precedes `U+FFFD`, so comparing JavaScript strings with `<`
reverses the two. A report or a derived diff that sorts canonical values MUST use
`compareCodePoints`, the runtime's one implementation of this order, rather than restating the
comparison; a second comparator is a second answer. JCS member order (`CANON-1.1.6`) is outside this
rule, and it is UTF-16 code-unit order because RFC 8785 defines it that way. A lone surrogate is not
a Unicode scalar value and the canonicaliser refuses it before it can enter a canonical value, so
this order is only ever asked to compare scalar values.

## 2. Canonical scalars

[CANON-2.1.1] A `decimal` is spelled with no exponent, no leading zeros, no trailing fractional zeros
and never `-0`. A non-canonical spelling is invalid input and MUST be refused (`CANON-1.1.1`), not
repaired: `1.5` and `1.50` denote one number, but only `1.5` is a valid wire spelling, so an
implementation MUST NOT strip the trailing zero and hash the repaired text.

[CANON-2.1.2] An `instant` is spelled with exactly three fractional digits and a trailing `Z`. There is
no other valid spelling, so one instant has one hash.

[CANON-2.1.3] A `date` is `YYYY-MM-DD` with no time and no zone.

[CANON-2.1.4] A `money` value hashes as the object with `minor`, `currency` and `scale`. Two money values
with different `scale` are different values even when the amounts are numerically equal, because the
scale is part of the recorded meaning.

## 3. Artifact hashes

[CANON-3.1.1] `ruleHash` is the SHA-256 of a rule's canonical form.

[CANON-3.1.2] `behaviorHash` is the SHA-256 of the canonical form of two members: the artifact
itself, and the sorted `(ruleId, ruleHash)` pairs. The artifact is projected by inclusion — every
member of the compiled artifact participates unless its own declaration site names it as
presentation. A name is presentation at a site, never at every depth: `titleKey` names a message a
document shows, and it is also a legal message argument name, so matching by name would drop a
value a message interpolates and let two artifacts that show different answers share a behaviour
identity.

The presentation members, by declaration site: the artifact's `layout`, `messages`, `locales`,
`defaultLocale`, `titleKey` and the root `primaryGateId`/`primaryScreenId` designation
(`RULES-2.1.13`); a rule's `testCases` and `note`; a field's `labelKey`, `descriptionKey`,
`placeholderKey`, and its `minimum`, `maximum`, `step` and `rowsFromSource` hints (`MODEL-2.1.16`,
`MODEL-2.1.22`); and an option's or an alternative's `labelKey`. `rules` is stated by the pairs
rather than twice, so a revision diff still names the rules that moved. The `producerVersion`
release stamp is excluded because hashing it would move every artifact's behaviour identity on a
patch release that changed no rule, and a seven-year-old report could no longer be reproduced from
the artifact it names; the `target` tier is excluded because where it changes what the artifact
decides (a client stub in place of a server rule) the rules already hash differently.

Every other member — `schemaId`, `schemaVersion`, `exprVersion`, every field declaration and its
nested domains, option sources, row keys, annotations, hiding policy, signature coverage, context
roots and dataset pins — is behaviour and is hashed without a second list remembering to include
it. A field's bound is a presentation hint and not a second decision: the compiled `validate` rule
decides, so an artifact that paints a range and one that does not paint one still share a behaviour
identity for the same rule, as `[MODEL-2.1.16]` states. Inclusion is the default because forgetting to exclude is
visible and test-caught, while forgetting to include is an invisible weakening of the pin. A
declaration list of fields is stated in `fieldId` order, so where a declaration sits in the document
is not behaviour (`RULES-5.1.2`).

[CANON-3.1.3] `reportHash` is the SHA-256 of the canonical form of the report with `reportHash` itself
absent. It is computed by the implementation, never read from a previous run and never copied from a
fixture captured from the implementation's own output.

[CANON-3.1.4] The report includes `behaviorHash` so a verifier can tell which behaviour produced it, and
`reportHash` so a verifier can prove the report was not edited afterwards.

[CANON-3.1.5] A report contains raw canonical values only. It MUST NOT contain locale, rendered prose,
a masked value, a hidden value or a stored write-only value.

[CANON-3.1.7] A body the restricted profile cannot canonicalise is not a sealed report. `readSealedReport`
recomputes the seal over the body, so a `-0`, an unpaired surrogate or a non-plain prototype is a
tagged boundary refusal — never a thrown error escaping the reader and never a body whose seal is
trusted because it could not be recomputed.

[CANON-3.1.6] Every collection a report assembles from more than one rule is emitted in a canonical
order, so the order the declarations are written in, and the order production happened to run them,
are never observable in a report or in `reportHash`:

- `rules` in `ruleId` code-point order; the results of one item-scoped rule keep the order their rows
  appear in the record, which is a property of the record rather than of the artifact;
- `access` in `fieldId` code-point order, one entry per declaration (`ACCESS-5.1.1`);
- `diagnostics` by `(code, ruleId, fieldId, itemId)`, an absent member sorting before every present
  one, and by the diagnostic's own restricted-JCS text where those tie;
- `lookups` in the code-point order of each provenance entry's canonical text, which is also the
  identity the ledger dedupes on.

`gates` and `screens` are keyed records, so canonical JSON's member order is theirs. A rule's own
authored arrays — a gate's `items`, a screen's authored `reasons[]`, a signature's `covers[]` — are
emitted in the order the author wrote them, because they are members of that rule and are hashed
inside its `ruleHash`: reordering them is a different rule, not the same behaviour in another order.
A gate's recorded `overrides` are emitted in the order the host supplied them, which the override
contract states.

## 4. Signature digests

[CANON-4.1.1] A signature binds the values it covers, not only their names, together with the
coverage list and the schema version it was signed at. Let `coveredTargets` be the ordered list of
`{ fieldId, rowKey? }` the signature declares, and let `valueDigest(target, values)` be the SHA-256 of
the restricted-JCS canonical form of the covered value: for a target bound to a stored value, the value
at that `(fieldId, rowKey?)`; for a target bound to a computed value, the value the report recorded for
it. Then:

```text
valueBinding = SHA-256(JCS([{ fieldId, rowKey?, valueDigest }...]))
dataHash     = SHA-256(JCS({ coveredTargets, dataHash: valueBinding, schemaVersion }))
```

Both lists are in the order the signature declares its targets. `dataHash` is the one value a
`signature_ref` carries and the value `digest(coveredTargets, schemaVersion)` (`EXPR-15.1.6`) returns,
so a rule verifies a stored signature by comparing the two. The canonical object's member is spelled
`dataHash` while carrying the inner `valueBinding`, and that spelling is part of the hashed bytes: a
stored digest is only reproduced by keeping it. Hashing the coverage and the version is what makes a
re-targeted or re-versioned signature fail, not only a changed value.

The coverage is declared once, on the `signature_capture` field: its `covers` list names the
`fieldId` of every target, in binding order (`IDENT-4.1.1`). Every `signature_capture` field MUST
declare one — a signature is only as strong as the coverage it declares, so a capture with no
`covers` list is refused by the closed metaschema. A `digest(...)` that verifies that
signature must bind the same `fieldId` list in the same order at `context.schema_version`, and the
compiler refuses a document where the two differ with `SIGNATURE_COVERAGE`. That refusal is what
keeps one formula behind both `dataHash` and `digest`: a verifier recomputing the binding and a
signer producing it cannot be looking at two different target lists or artifact versions.

A coverage is invalid when it is absent or empty (refused by the closed metaschema as
`SCHEMA_INVALID`), or when it names the signature field itself, an ancestor container that holds the
signature, an array item member (a declaration names a field, never a single row, so the array
container is declared instead), or a target the document does not declare (each refused with
`SIGNATURE_COVERAGE`): a signature with no declared coverage, or one naming an empty list, can never
be verified, and a signature's own value — or any container holding it —
contains the digest of its coverage, so covering it would make the binding depend on its own result.
Access state is not a schema declaration, so a `write_only` target is not statically knowable; the
submission projection refuses an export that would carry a signature while withholding a value it
binds (`CANON-6.1.5`), which is where that case fails closed.

[CANON-4.1.2] The digest binds to immutable identifiers and to the values behind them, so it survives
reordering, insertion and removal of other rows and survives a layout change — and editing a covered
value changes the digest. A digest over identifiers alone would leave an edited value undetected, which
is the opposite of what a signature is for.

[CANON-4.1.3] A verifier MUST resolve the signature's recorded `schemaVersion` through the catalogue
of retained published versions (`EVOL-1.1.3`) before it recomputes anything, then recompute
`dataHash` from the stored values as that version's declarations locate them and compare it with the
carried `dataHash` in constant time. A mismatch invalidates the signature; it is not a warning. A
version the catalogue does not retain makes the signature `unverifiable`, never `tampered`: the
verifier cannot say the values changed when it cannot read the declarations they were recorded under.
It MUST NOT verify against another version's declarations, and because the values it reads are the
recorded ones (`EVOL-2.1.9`), it runs before any upcaster transforms them. When the recorded version
declares `signature_capture.covers` it MUST refuse a stored `coveredTargets` list that is not exactly
that declaration in that order with no `rowKey` narrowing — a subset, a single row of a declared
field, an added target or a reordered list is not the coverage the record declares. A covered target
whose value cannot be read on the verifying device makes the comparison fail closed: an unverifiable
signature is not a valid one.

## 5. Offline readiness

[CANON-5.1.1] The artifact layer exposes only pure functions and types: an artifact reference, a hash
verification and a readiness check. Storage, signing and multi-active pins belong to the host.

[CANON-5.1.2] `verifyArtifactHash(artifact, expectedHash)` returns whether the artifact's bytes hash to
the expected digest. It MUST NOT throw on mismatch and MUST NOT mutate the artifact.

[CANON-5.1.3] `checkReadiness(requiredArtifacts, availableHashes, requiredDateRange)` reports the
missing and stale artifacts for a required date range. A table whose `[effectiveFrom, effectiveTo)`
does not cover the required range is stale, not merely missing.

[CANON-5.1.4] `checkReadiness` MUST be total: every required artifact appears in exactly one of
available, missing or stale. An unverifiable input MUST be reported as unavailable rather than assumed
present.

[CANON-5.1.5] A readiness result MUST NOT read a clock. The required date range is supplied by the
caller, so the answer is reproducible and testable.

[CANON-5.1.6] A compiled artifact's `datasetRef` MUST carry `sha256`, the restricted-JCS SHA-256
of the table document at the pinned `tableVersion` — the same digest `[DATA-4.1.2]` records for a
resolution. `admitOfflineArtifact` MUST recompute that digest over the document the device holds
and refuse a mismatch with the table id, version and both digests. A ref that carries no digest
MUST be refused too: a version is a name, and a name is not the bytes the decision was made on.

[CANON-5.1.7] A compiled artifact MUST pin only the tables one of its own rules or declared field
expressions can read. A client artifact's reachable rules are its client-tier rules: every
server-tier rule is a `DEFERRED` stub there (`[RULES-3.1.2]`), so a table only a server rule reads
is not a device requirement. A declared field's own expressions (`rowsFrom`, option availability,
reason parameters and alternatives) are evaluated on the device in both tiers, so any table they
read is reachable in both tiers. `admitOfflineArtifact` MUST NOT require a pin no reachable rule
or declared field expression in the artifact can read, and MUST verify every pin it does require
under `[CANON-5.1.6]`.

## 6. Submission projection

[CANON-6.1.1] `exportSubmission(compiled, input, env?)` is a pure projection of a caller's values onto
the values a submission carries. It never mutates `input` and never reads a clock. It performs no I/O
of its own: the evaluation it derives its snapshot from resolves a dataset only through the
`LookupPort` the caller supplies in `env`, exactly as `evaluate` does, so a projection of a schema
whose rules resolve no table consults no port at all.

The function derives its own snapshot: it evaluates `compiled` against `input` under `env` and
projects the access, visibility and tier that one evaluation answered. It accepts no caller-supplied
report, because nothing can show that a report was evaluated against the values handed over beside
it — `behaviorHash` covers rules and not values, and `accessVersion` belongs to the host's environment
— so a caller's snapshot could project a value the record it describes does not hold. A projection
never silently re-evaluates against a stale report, because it is never handed one.

[CANON-6.1.2] `input.sessionWrites` is the allowlist of targets the current session wrote, as
`Array<{ fieldId, rowKey? }>`. A target absent from it was not written in this session, whatever its
stored value happens to be.

[CANON-6.1.3] The projection omits every hydrated `write_only` value. It includes a `write_only` value
only for a target listed in `sessionWrites` (`ACCESS-1.3.1`), and a row-scoped allowlist entry unlocks
that row only. A target the projection may not export is never validated, so its shape cannot leak
through either the payload or an error.

[CANON-6.1.4] A value whose shape does not match its declaration is refused, not passed through:
exporting a container of another shape would carry members the artifact never declared. A refusal names
the field, and the caller corrects the value rather than shipping it.

[CANON-6.1.5] `onHide` defaults to `preserve` (`RULES-2.1.10`): a field that became hidden keeps its
captured value, leaves the fields a host presents and validates, and is excluded from the projection
only when a policy says so. Hiding never destroys the captured value or return-visit history.

The projection drops a hidden field whose effective policy is `exclude` and keeps one whose policy is
`preserve`; a field's own `onHide` overrides the document's, and an absent member inherits — the
document's policy at every depth, and `preserve` where the document declares none. The artifact
materialises only a policy that differs from the one it inherits, so an omitted member is the inherited
policy rather than a missing decision, and a `preserve` override stated under an `exclude` document is
that difference made explicit. A `write_only` value and a hidden value are both omitted, and neither is
read in order to omit it (`CANON-6.1.3`).

A signature binds the values it covers (`CANON-4.1.1`), so a projection MUST refuse to export a
`signature_ref` while withholding one of its covered targets. The refusal carries the named code
`SIGNATURE_COVER_EXCLUDED` and is preflighted over the whole projection, so it does not depend on the
order fields are declared in. The export succeeds when the covered value travels, and it succeeds
when the `signature_ref` is withheld too.

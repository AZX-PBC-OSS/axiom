# Signature capture

A signature is a value the host's signer produces and writes; the form never types one. The
document states two things: which values the signature covers, and the rule that re-computes the
binding to check it.

## The field

```json
{
  "fieldId": "f_signature",
  "primitive": "signature_ref",
  "control": "signature_capture",
  "covers": ["f_meter_reading", "f_reading"]
}
```

`covers` is mandatory on every `signature_capture` field and admitted on no other field. It is the
ordered list of declared `fieldId`s the signature binds — duplicate-free and never empty, because a
signature is only as strong as the coverage it declares (`CANON-4.1.1`). The order is part of the
binding: the same targets in another order is another digest.

The compiler refuses a `covers` entry that names:

- a field the document does not declare;
- the signature field itself, or a container that holds it — the binding would depend on its own
  result;
- a member of an array: a declaration names a field, never a row, so name the array container
  instead.

A signature value is written by the host and carries `{ id, mediaRefId, signerRole, signedAt,
schemaVersion, coveredTargets[], dataHash, status }`, where `dataHash` is the binding over those
targets and that version (`MODEL-2.1.9`). The reference host paints the value read-only and offers
the host's sign action beside it, only where the field is enabled and writable; the action signs the
record as the page currently shows it, so a hidden branch is not signed.

`SignatureCapture` from `@azx-pbc/axiom-web` is the pad the reference host mounts for that action.
It draws with pointer events through `signature_pad` and offers two alternatives that produce the
same PNG: type a name rendered into the canvas, or upload an image of a signature. The canvas is
hidden from assistive technology and a live status states whether anything is drawn, because a
pointer-only canvas is not a control a keyboard or screen-reader user can operate. Undo and clear
are buttons, a stroke shorter than the minimum is refused with a sentence, and the panel hands the
PNG to the host's `store` rather than storing it. The host computes the reference, and the signer
binds `mediaRefId` to it.

## The rule that verifies it

```axiom-schema
{
  "schema": {
    "schemaId": "s_signed_reading",
    "schemaVersion": 3,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_reading", "primitive": "integer", "control": "integer" },
      {
        "fieldId": "f_signature",
        "primitive": "signature_ref",
        "control": "signature_capture",
        "covers": ["f_reading"]
      }
    ],
    "messages": {
      "validate.signature": { "en": "The signature does not match the reading." }
    },
    "rules": [
      {
        "ruleId": "r_signature",
        "kind": "validate",
        "scope": "field",
        "fieldId": "f_signature",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.signature",
        "expr": "digest([f_reading], context.schema_version) == f_signature.dataHash"
      }
    ]
  },
  "input": {
    "values": {
      "f_reading": 4210,
      "f_signature": {
        "id": "s_1",
        "mediaRefId": "m_1",
        "signerRole": "INSTALLER",
        "signedAt": "2026-11-24T08:30:00.000Z",
        "schemaVersion": 3,
        "coveredTargets": [{ "fieldId": "f_reading" }],
        "dataHash": "0000000000000000000000000000000000000000000000000000000000000000",
        "status": "SIGNED"
      }
    }
  },
  "env": { "tier": "client" },
  "expect": {
    "status": "FAIL",
    "rules": { "r_signature": "FAIL" }
  }
}
```

The record carries a hash that is not the binding of `f_reading`, so the rule fails. That is the
whole verifier: `digest(coveredTargets, schemaVersion)` returns the `dataHash` the value would carry
(`EXPR-15.1.6`), and the comparison is the sanctioned spelling
`digest([...], context.schema_version) == f_signature.dataHash`.

Two compile-time checks keep the declaration and the verifier one statement:

- the `digest` list must name exactly the `covers` list, in the same order, or the artifact is refused
  with `SIGNATURE_COVERAGE` naming both lists;
- the `digest` must bind `context.schema_version`, because a rule re-computes at the artifact's own
  version. A digest bound to the signature's recorded version would accept a signature signed against
  another version of the form.

Read a stored signature through the verifier, not through a rule of the current artifact: the
recorded `dataHash` is checked against the values as the version it was signed at located them, from
a catalogue of retained versions (`CANON-4.1.3`). See
[`docs/integration/rbac-and-access.md`](../integration/rbac-and-access.md) for what that proves, and
what it does not.

## A missing signature

A digest rule judges a signature that exists. When there is no value, `f_signature.dataHash` is
absent, the comparison is undetermined, and the rule reports `UNKNOWN` rather than `FAIL`. State the
presence separately with `required: true` (or `requiredWhen`) on the field, which is what makes an
unsigned record blocked.

## Wording binding and version retention

Consent and proof-of-delivery wording must live inside the compiled Axiom document (in `messages`,
rendered through a layout `callout`, section description, or field label alongside any covered
acknowledgement field), never in host-side UI chrome or application templates outside the artifact.

Host-side copy changes with application deploys without touching the stored submission, which leaves
no verifiable record of the text shown at signing time. Keeping the wording inside the document ties
it to a published artifact version identified by `(schemaId, schemaVersion)` and its canonical
artifact SHA-256 digest (`verifyArtifactHash`), while `behaviorHash` pins the field declarations,
`covers` list, and verification rules.

Two operational rules follow directly from how `dataHash` and `behaviorHash` work:

- **Advance `schemaVersion` whenever consent or delivery wording changes.** Presentation members
  such as `messages` and `layout` do not enter `behaviorHash` (`CANON-3.1.2`), and `dataHash` hashes
  `schemaVersion`, `coveredTargets`, and the covered values (`CANON-4.1.1`) rather than rendered
  prose directly. Publishing revised consent or proof-of-delivery wording under the same
  `schemaVersion` would let an archived signature verify against text the signer never saw.
- **Retain every published artifact version.** Keep every compiled version that may still have
  archived submissions in your `SchemaCatalogue` (`EVOL-1.1.3`, `CANON-4.1.3`), alongside its
  canonical artifact SHA-256 digest. During an audit, `verifySignature` resolves the signature's
  recorded `schemaVersion` from that catalogue, checks `dataHash` against the stored values under
  that version's declarations, and the retained artifact reproduces the exact wording shown to the
  signer. If a published version is deleted or overwritten, archived signatures for that version
  become `unverifiable`.

## Related

- [`docs/authoring/getting-started.md`](./getting-started.md) — the declaration-and-evidence pattern
  behind `required` and the rules a field compiles.
- [`docs/integration/public-forms.md`](../integration/public-forms.md): anonymous public consent
  forms, fail-closed access overlays, and end-to-end capture and submission verification.
- [`docs/integration/versioning.md`](../integration/versioning.md): what `schemaVersion`,
  `behaviorHash`, and artifact retention guarantee across published editions.
- [`spec/semantics/canonical-v1.md`](../../spec/semantics/canonical-v1.md) §4 — the binding formula.

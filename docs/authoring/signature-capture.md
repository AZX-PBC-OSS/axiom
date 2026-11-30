# Signature capture

A signature is generated and written by your app's signing flow, never typed directly as plain text.
Your schema declares two pieces: which fields the signature covers, and the validation rule that
recomputes the binding hash to verify it.

## The field

```json
{
  "fieldId": "f_signature",
  "primitive": "signature_ref",
  "control": "signature_capture",
  "covers": ["f_reading", "f_customer_name"]
}
```

`covers` is required on every `signature_capture` field and allowed only on signature fields. It is
an ordered, non-empty, duplicate-free list of declared `fieldId`s that the signature binds. Order
matters: listing the same fields in a different order produces a different digest.

Compilation fails if `covers` references:

- an undeclared field;
- the signature field itself, or a container that holds the signature field (which would create a
  circular binding);
- a member inside an array (specify the top-level array field instead, since `covers` binds fields,
  not individual rows).

Your app writes the signature value with the shape
`{ id, mediaRefId, signerRole, signedAt, schemaVersion, coveredTargets[], dataHash, status }`, where
`dataHash` is the SHA-256 digest of the covered field values and `schemaVersion`. The reference
renderer displays the signature read-only and shows your app's sign action whenever the field is
enabled and writable. Signing covers the record as currently visible, so hidden branches are
excluded.

`@azx-pbc/axiom-web` provides `SignatureCapture` for this flow. It draws with pointer events via
`signature_pad` and includes two keyboard-accessible alternatives that produce the same PNG: typing
a name rendered to the canvas, or uploading an image. The canvas element itself is hidden from
assistive technology while a live status region announces whether a signature is drawn, keeping the
widget usable for keyboard and screen-reader users. Undo and clear buttons are built in, strokes
shorter than the minimum length show an error message, and the panel passes the resulting PNG to
your `store` callback. Your app stores the image, builds the media reference, and binds `mediaRefId`
into the signature record.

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

In the example above, `f_signature.dataHash` does not match the digest of `f_reading`, so
`r_signature` evaluates to `FAIL`. `digest(coveredTargets, schemaVersion)` computes the expected
hash, and `digest([...], context.schema_version) == f_signature.dataHash` checks it against the
stored signature.

Two compile-time checks keep the field declaration and verification rule in sync:

- The list passed to `digest(...)` must match the field's `covers` array in exact order. Any
  mismatch fails compilation with `SIGNATURE_COVERAGE`, reporting both lists.
- `digest(...)` must use `context.schema_version` so verification always checks against the compiled
  artifact's version instead of a version supplied in the payload.

To verify archived signatures later, use `verifySignature` against a `SchemaCatalogue` containing
your retained schema versions. Re-running a newer schema's rule can diverge from the original field
declarations. See [RBAC and access](../integration/rbac-and-access.md) for the exact security
boundaries of signature verification.

## A missing signature

A `digest` validation rule verifies a signature once one exists. When `f_signature` is absent,
`f_signature.dataHash` is absent as well, so the comparison evaluates to `UNKNOWN`. Add
`required: true` (or `requiredWhen`) on the signature field to block unsigned submissions.

## Wording binding and version retention

Consent and proof-of-delivery text must live inside the compiled Axiom document (in `messages`,
rendered via a layout `callout`, section description, or field label alongside any covered
acknowledgement field). Keep this wording out of host-side UI templates and external app chrome.

App copy changes with routine deployments without leaving any record on stored submissions, making
it impossible to prove what the signer actually saw. Putting the wording inside the schema ties it
to a specific published artifact identified by `(schemaId, schemaVersion)` and its canonical
SHA-256 digest (`verifyArtifactHash`), while `behaviorHash` pins the field declarations, `covers`
list, and verification rules.

Follow two operational rules to keep archived signatures auditable:

- **Increment `schemaVersion` whenever consent or delivery wording changes.** Presentation members
  such as `messages` and `layout` are excluded from `behaviorHash`, and `dataHash` hashes
  `schemaVersion`, `coveredTargets`, and the covered field values (leaving out rendered prose).
  Reusing the same `schemaVersion` after changing consent wording would allow an old signature to
  verify against wording the signer never saw.
- **Retain every published artifact version.** Store every compiled version that may still have
  archived submissions in your `SchemaCatalogue` alongside its canonical artifact SHA-256 digest.
  During an audit, `verifySignature` looks up the signature's `schemaVersion` in the catalogue and
  checks `dataHash` under that version's declarations, while the retained artifact preserves the
  exact wording shown to the signer. Deleting or overwriting a published version makes archived
  signatures for that version `unverifiable`.

## Related

- [Getting started](./getting-started.md): how `required` and other field declarations compile to
  rules and require test evidence.
- [Public forms](../integration/public-forms.md): anonymous public consent forms, fail-closed
  access overlays, and end-to-end capture and submission verification.
- [Versioning](../integration/versioning.md): guarantees provided by `schemaVersion`,
  `behaviorHash`, and artifact retention.
- [Canonical specification](../../spec/semantics/canonical-v1.md) §4: normative signature binding
  formula (`CANON-4.1.1` to `CANON-4.1.3`).

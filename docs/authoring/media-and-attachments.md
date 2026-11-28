# Media and attachments

Axiom stores a reference to a file, never the file. There is no blob store, camera or upload
inside the engine: the host uploads, computes the digest and the size, and writes the value
(`MODEL-2.1.8`). What the document decides is which fields hold media, how many, and whether each is
required.

## One photo

```json
{
  "fieldId": "f_cover",
  "primitive": "media_ref",
  "control": "media_capture",
  "labelKey": "field.cover"
}
```

The value is `{ id, sha256, mime, byteSize, capturedAt?, geo?, source?, tags[], status }`. `source`
and `status` are host-owned codes: Axiom closes their shape, not their vocabulary. `tags` here is a
member of the media record, not the `tags` control.

## A list of attachments

```axiom-schema
{
  "schema": {
    "schemaId": "s_photo_evidence",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      {
        "fieldId": "f_cover",
        "primitive": "media_ref",
        "control": "media_capture",
        "labelKey": "field.cover"
      },
      {
        "fieldId": "f_evidence",
        "primitive": "array",
        "control": "tags",
        "items": { "primitive": "media_ref" },
        "rowKey": { "mode": "assigned" },
        "minItems": 1,
        "maxItems": 5
      }
    ],
    "messages": { "field.cover": { "en": "Cover photo" } }
  },
  "input": {
    "values": {
      "f_cover": {
        "id": "p_0",
        "sha256": "0000000000000000000000000000000000000000000000000000000000000001",
        "mime": "image/jpeg",
        "byteSize": 1024,
        "tags": [],
        "status": "CAPTURED"
      },
      "f_evidence": [
        {
          "id": "p_1",
          "sha256": "1111111111111111111111111111111111111111111111111111111111111111",
          "mime": "image/jpeg",
          "byteSize": 2048,
          "tags": [],
          "status": "CAPTURED"
        },
        {
          "id": "p_2",
          "sha256": "2222222222222222222222222222222222222222222222222222222222222222",
          "mime": "image/jpeg",
          "byteSize": 4096,
          "tags": [],
          "status": "CAPTURED"
        }
      ]
    }
  },
  "env": { "tier": "client" },
  "expect": {
    "status": "PASS",
    "submission": {
      "f_cover": {
        "id": "p_0",
        "sha256": "0000000000000000000000000000000000000000000000000000000000000001",
        "mime": "image/jpeg",
        "byteSize": 1024,
        "tags": [],
        "status": "CAPTURED"
      },
      "f_evidence": [
        {
          "id": "p_1",
          "sha256": "1111111111111111111111111111111111111111111111111111111111111111",
          "mime": "image/jpeg",
          "byteSize": 2048,
          "tags": [],
          "status": "CAPTURED"
        },
        {
          "id": "p_2",
          "sha256": "2222222222222222222222222222222222222222222222222222222222222222",
          "mime": "image/jpeg",
          "byteSize": 4096,
          "tags": [],
          "status": "CAPTURED"
        }
      ]
    }
  }
}
```

Four members do the work:

- `items` declares one primitive for every element. A media array needs no wrapper record, because
  the item declaration carries the whole domain (`MODEL-2.1.14`).
- `rowKey: { "mode": "assigned" }` is mandatory here. A media value is not an option code, and
  nothing else in it identifies a row, so the host mints an identifier per row (`MODEL-4.1.1`). Row
  identity is [its own page](./arrays-and-row-keys.md).
- `minItems` and `maxItems` state how many entries the list may hold. A count outside the range is a
  decided, blocking fact, and an absent array counts as zero (`MODEL-2.1.17`). It blocks
  `submissionVerdict()` and `evaluateReadiness()` and is **not** part of `report.status`: a count
  is a declaration, not a rule result. They carry no test-case evidence: they are not rules.
- `control` names the list affordance. `tags`, `multiselect` and `rank` are the three a scalar or
  attachment array admits; all three hold the same value and differ only in the affordance a renderer
  offers.

Do not restate the count as a `validate` rule as well. The declaration is the decided check; a rule
over `len(f_evidence)` is a second authority that can disagree with it, and it is undecided while the
declaration is not.

## Accepting only some media

A `media_ref` field, or an array whose `items` are `media_ref`, may state the media types and the byte
range it accepts (`MODEL-2.1.20`):

```json
{
  "fieldId": "f_receipt",
  "primitive": "media_ref",
  "control": "media_capture",
  "accept": ["image/*", ".pdf"],
  "maxBytes": 5000000,
  "labelKey": "field.receipt"
}
```

- `accept` is a non-empty list of media types (`image/*`, `application/pdf`, `image/png`) or
  leading-dot extensions (`.pdf`, `.jpg`). The compiler stores the lower-case spelling and refuses an
  empty, malformed or duplicate entry. An extension is shorthand for the media type the closed table
  in the model clause maps it to.
- `minBytes` and `maxBytes` are positive safe integers; `minBytes > maxBytes` is refused.
- The constraints are a decided, blocking fact, like `minItems`. A captured record outside them
  blocks the submission verdict and `evaluateReadiness()`, naming the field, the limit and the
  offending `mime` or `byteSize`; it does not move `report.status`, because it is a declaration
  rather than a rule result. An unreadable value is undetermined and exposes neither.

The host still owns capture. Use `accept` to restrict the picker, reject an oversize file before
uploading it, and surface the media blocker as you would a count blocker.

## Captions

The item declaration has no caption member. To attach a caption, make the field a record array with
a media member and a text member:

```json
{
  "fieldId": "f_photos",
  "primitive": "array",
  "rowKey": { "mode": "assigned" },
  "fields": [
    { "fieldId": "f_photo", "primitive": "media_ref", "control": "media_capture" },
    { "fieldId": "f_caption", "primitive": "string", "control": "text" }
  ]
}
```

The rows render as one media control and one text control each. Keep containers one level deep: a
member that is itself a record or array compiles, but the reference renderer refuses to paint it.

## Upload is a host action

The artifact carries no upload. A host that accepts media owns the whole path — pick or capture,
upload, compute `sha256`, `byteSize` and `mime`, then write the record through the session like any
other value. The engine checks the record's shape, never the bytes.

The reference host supplies that path through two host actions and two exported panels:

- `HostActions.captureMedia(fieldId, request)` receives the declaration's `accept`, `minBytes` and
  `maxBytes`, and answers the closed `media_ref` the wire defines. The adapter writes it for a
  scalar field and appends it for a `media_ref[]`.
- `HostActions.captureSignature(fieldId, request)` receives the field's label and answers the
  failure text, or nothing when the signer completed. The record the signer writes is still the
  host's.
- `MediaCapture` from `@azx-pbc/axiom-web` is the panel a host may mount inside its own dialog. It
  offers a live camera or microphone, a recorder with a start/stop control and elapsed text, and a
  file picker in every state; a permission refusal names the browser setting to change and keeps
  the file path available. It produces a `Blob` and hands it to the host's `store`, which returns
  the `media_ref`. It never stores or digests anything.
- `SignatureCapture` is the signature pad. It draws with pointer events through
  `signature_pad`, and offers two keyboard-reachable alternatives that produce the same PNG: type
  a name rendered into the canvas, or upload an image. It also never stores.

`packages/web` exports both panels, their message catalogue, and the permission state machine, so
a host with its own dialog does not have to rebuild the platform boundary. A host that supplies
neither action keeps the read-only display the adapter already paints.

The demo server in `examples/web` stores the bytes under a random lower-case id, confirms the
content type from the bytes rather than the caller's claim, and answers the reference. A real host
stores the bytes wherever it keeps blobs; that is integration work, not a package responsibility.

## Related

- [`fields-and-controls.md`](./fields-and-controls.md) — the full control matrix.
- [`arrays-and-row-keys.md`](./arrays-and-row-keys.md) — natural versus assigned identity.
- [`docs/integration/host-a-form.md`](../integration/host-a-form.md) — writing a value through a
  session.

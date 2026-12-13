# Media and attachments

Axiom stores metadata references to files instead of raw binary blobs. The engine includes no blob
storage, camera integration, or upload client. Your app handles file selection or capture, uploads
the bytes, computes the SHA-256 digest and byte size, and writes the resulting `media_ref` object
into the form. Your schema declares which fields hold media, allowed types and sizes, item counts,
and requiredness.

## One photo

```json
{
  "fieldId": "f_cover",
  "primitive": "media_ref",
  "control": "media_capture",
  "labelKey": "field.cover"
}
```

A `media_ref` value has the shape
`{ id, sha256, mime, byteSize, capturedAt?, geo?, source?, tags[], status }`. Axiom validates the
object structure while leaving `source` and `status` values up to your app's vocabulary. The `tags`
array is a property of the media record itself (separate from the `tags` UI control).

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

How these four properties work together:

- `items` declares the primitive for every element directly, so you do not need a wrapper record.
- `rowKey: { "mode": "assigned" }` is required because media objects have no natural option code.
  Your app generates one ID per item. See [Arrays and row keys](./arrays-and-row-keys.md).
- `minItems` and `maxItems` set allowed list bounds. An omitted array counts as zero items. A count
  outside these bounds blocks `submissionVerdict()` and `evaluateReadiness()`. Because item counts
  are field declarations (separate from rules), they leave `report.status` unchanged and require no
  rule test cases.
- `control` picks the UI presentation. Scalar and attachment arrays accept `tags`, `multiselect`,
  and `rank`. All three store the same array value and differ only in how a renderer presents them.

Avoid duplicating `minItems` or `maxItems` in a `validate` rule. The field declaration already
handles omitted arrays cleanly, whereas a `validate` rule on `len(f_evidence)` returns `UNKNOWN`
when the array is absent and can disagree with the declaration.

## Accepting only some media

Both a single `media_ref` field and an array of `media_ref` items can restrict allowed MIME types
and file sizes:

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

- `accept` is a non-empty list of MIME types (`image/*`, `application/pdf`, `image/png`, `audio/*`) or
  leading-dot file extensions (`.pdf`, `.jpg`). The compiler normalises entries to lowercase and
  rejects empty, malformed, or duplicate entries. Extensions map to MIME types using the model's
  extension table, which includes the audio extensions `.aac` (`audio/aac`), `.flac`
  (`audio/flac`), `.m4a` (`audio/mp4`), `.ogg` (`audio/ogg`), and `.opus` (`audio/opus`), so an
  `accept` list of `["audio/*"]` admits recorded audio with its own `minBytes` and `maxBytes`
  bounds.
- `minBytes` and `maxBytes` must be positive safe integers, and `minBytes > maxBytes` fails
  compilation.
- Like `minItems`, media constraints are blocking field declarations. A file outside the allowed
  type or size range blocks `submissionVerdict()` and `evaluateReadiness()`, reporting the field,
  the violated limit, and the offending `mime` or `byteSize`. Because it is a field constraint, it
  leaves `report.status` unchanged. If the field is unreadable under access control, the check stays
  undetermined and leaks neither `mime` nor `byteSize`.

Your app still enforces capture limits at the UI boundary: pass `accept` to your file picker, reject
oversized files before uploading, and display media blockers alongside item-count blockers.

### A list the reader cannot read

A `write_only` attachment list is writable and unreadable, and one the record holds nothing in is the
control's to fill: both renderers offer the capture affordance there, and the file the reader attaches
is delivered back to the control that made it because it is the session's own write. That is the two
states the control can see — the field absent, or `null`. A list the record holds something in is
withheld, and a withheld container's length is not stated, so a list present even as `[]` is
indistinguishable from one holding rows: it carries no capture affordance, because appending to the
latter would mean reading rows the device may not read. A redacted list carries none either: the
reader would commit a value they are then told the server never sent. (An append a host performs
programmatically on an empty list — `[]` included — is delivered, because the runtime unlocks a
container the write filled and the record held nothing in.) Scalar `media_ref` behaves the same way,
one value at a time.

## Captions

`media_ref` does not include a built-in caption field. To pair attachments with captions, declare a
record array with a `media_ref` field and a `string` field:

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

Each row renders one media control and one text input. A `media_ref[]` row member is supported. A
`record[]` inside a repeating row is not drawn: the reference renderer paints a hint asking you to
move the inner list to the top level.

## Upload is a host action

Compiled artifacts include no upload logic. Your app owns the full capture pipeline: open a picker
or camera, upload the file, compute `sha256`, `byteSize`, and `mime`, and write the `media_ref`
object through the form session. The engine validates the reference object's structure and metadata
without inspecting the raw file bytes.

The reference web package provides three action hooks and two UI panels to help wire this up:

- `HostActions.captureMedia(fieldId, request)` receives the field's `accept`, `minBytes`, and
  `maxBytes` constraints and returns a `media_ref` object. The adapter writes it directly to a
  single field or appends it to a `media_ref[]` array.
- `HostActions.captureSignature(fieldId, request)` receives the field label and returns either an
  error string or `undefined` on success. Your app writes the resulting signature record.
- `HostActions.mediaSrc(reference)` resolves a preview URI for a stored reference. Audio references
  (MIME type `audio/*`) then play back inline: the rendered preview includes an `<audio controls>`
  player (the `.ax-media-audio` hook) so captured audio plays in place without a custom player.
- `MediaCapture` (from `@azx-pbc/axiom-web`) is a ready-made panel you can mount in your own dialog.
  It provides live camera or microphone capture, a recorder with start/stop controls and elapsed
  time, and a file picker fallback in every state. If permissions are denied, it tells the user
  which browser setting to update while keeping the file picker usable. It hands the captured `Blob`
  to your `store` callback, which uploads it and returns the `media_ref`.
- `SignatureCapture` (from `@azx-pbc/axiom-web`) wraps `signature_pad` for pointer drawing and adds
  two keyboard-accessible alternatives that output the same PNG: typing a name rendered onto the
  canvas, or uploading an image. Like `MediaCapture`, it hands the PNG to your `store` callback
  without storing files itself.

`@azx-pbc/axiom-web` exports both panels, their message catalogue, and the permission state machine
so you can customise the dialog chrome without rebuilding the capture logic. If you omit these
actions, the adapter renders existing media references read-only.

Every capture request carries an optional `signal` beside its `label`, and the barcode and position
requests carry it too: all four open foreground work your app controls. Register an `'abort'`
listener, check `signal?.aborted` before opening a picker, camera, scanner or permission prompt,
close that UI or release the hardware when it fires, and remove the listener on every exit. The
signal aborts when the control leaves the page or when the record resets; an ordinary answer never
aborts it, and a host that ignores the member keeps working because the adapter still drops a late
answer.

The demo server in `examples/web` stores uploads under random lowercase IDs, verifies the content
type from the file bytes instead of trusting the request header, and returns the `media_ref`. In
production, wire your `store` callback to your own object storage.

### Foreground capture vs host-owned resumable uploads

Only closed `media_ref` records enter Axiom field values. Raw file bytes, chunk offsets, upload
progress, retry queues, and pending transfer state stay in your application and never enter record
values or `FormSummary`.

`HostActions.captureMedia` and `MediaCaptureProps.store` are foreground hooks with distinct abort
contracts:

- **`HostActions.captureMedia`:** Its `AbortSignal` aborts when the control unmounts (including
  when a user leaves a wizard step) or when `form.reset(...)` replaces the binding. It has no
  in-panel cancel or retake abort; when the user cancels in your dialog, resolve the capture
  promise with `undefined` to leave the field untouched. Ignoring the signal does not allow a late
  upload to land, because the adapter drops any `media_ref` that resolves after unmount or reset.
- **`MediaCaptureProps.store`:** Its `AbortSignal` aborts when the user cancels, retakes, or
  leaves or unmounts the `MediaCapture` panel. Because `MediaCapture` does not independently
  observe form resets, a host bridging `HostActions.captureMedia` to `MediaCapture` (as in
  `examples/web/src/capture-host.tsx`) should close or unmount the panel when the outer request
  aborts so `store` aborts too.
- Foreground chunked or resumable uploads work inside `captureMedia` or `store` as long as they
  complete while the control and panel remain mounted.

When large files, slow connections, or multi-step wizards require uploads to continue after leaving
a control or step, keep the upload lifecycle in a host-owned `UploadManager` mounted outside
individual steps and commit each finished `media_ref` through the form handle. If repeating rows
hold background attachments and users may edit row fields while transfers are running, prefer
`rowKey: { "mode": "assigned" }` so row addresses stay immutable across edits.

In-session wizard survival and process-restart recovery are distinct responsibilities. An in-memory
`UploadManager` mounted above wizard steps survives step navigation within one open session, but a
browser reload or mobile app restart destroys in-memory handles and browser `File` or `Blob`
references. Surviving a full restart requires durable host storage (such as IndexedDB, OPFS, or
native file storage for queued payloads or resumable upload URLs) paired with your persisted draft
values and `form.getRowManifest()`, re-attaching finished `media_ref` records when the session
reopens.

For React wiring, safe array appends, natural-key handling, reset teardown, and submit sealing, see
[Custom components: host-owned resumable and background uploads](../integration/custom-components.md#host-owned-resumable-and-background-uploads)
and [Host a form: sealing host uploads before handleSubmit](../integration/host-a-form.md#sealing-host-uploads-before-handlesubmit).

## Related

- [Fields and controls](./fields-and-controls.md): complete primitive and control matrix.
- [Arrays and row keys](./arrays-and-row-keys.md): natural versus assigned row identity.
- [Host a form](../integration/host-a-form.md): writing values through a form session.

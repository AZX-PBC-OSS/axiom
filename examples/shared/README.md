# The reference host adapter

`@azx-pbc/example-shared` is the DOM adapter the Web example, the preview and the Studio paint.
It is a private example package, not a published one: the renderer is a reference host, and the
compiler and the runtime are the shipped contract.

The adapter paints the render tree, binds one control per declaration, and supplies the host
copy the artifact cannot carry. It knows no document. The theme, class hooks and token contract
are in [`src/theme/README.md`](src/theme/README.md).

## What the host supplies

Two capabilities are host code, not library code. Both are optional on `HostActions`; a page that
supplies neither paints the value alone rather than a button that would fail.

| Capability         | Shape                                           | The adapter does                                                                                 | The host does                                                                              |
| ------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `captureSignature` | `(fieldId) => Promise<string \| undefined>`     | Shows the host's sign action for a writable signature binding and paints the failure it returns. | Signs the record as shown, verifies it, and stores the signature.                          |
| `captureMedia`     | `(fieldId) => Promise<WireRecord \| undefined>` | Writes the returned `media_ref` for a single field, or appends it for a `media_ref[]` field.     | Opens the picker, reads the file, computes the digest and reference, and stores the bytes. |

### Media capture is not upload

`captureMedia` returns the **closed `media_ref` record** the wire contract defines: a
host-generated `id`, the `sha256` of the bytes, the `mime` type, the `byteSize`, a `status` code,
`tags`, and optionally `capturedAt`, `geo` and `source`. The library writes that record into the
form; it never opens a file, uploads one, or keeps a copy. **Upload and durable storage are the
host's job.** A host with no storage can still return a reference it can resolve on submit.

The adapter shows the reference's `id`, media type and byte size; a display name is the host's
label for that id (the wire `media_ref` has no `name` member). A `media_ref[]` field with a
declared `minItems` uses the library's own count check: the first captured reference clears the
`belowMin` blocker, and removing the last one restores it.

### Date-time entry

An `instant`/`datetime` field is a `datetime-local` input. The browser's local zone is the
commitment the host makes; the adapter converts the entered local date-time to the wire's
canonical UTC instant at the boundary, and refuses an impossible local calendar value on the
field's own error id. Uploads, storage and the meaning of the local zone remain the host's.

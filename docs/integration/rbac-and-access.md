# Multi-tenant RBAC and the server-authoritative `AccessOverlay`

Your backend owns user roles, multi-tenancy, and authorization decisions. You translate those
decisions into an `AccessOverlay` (a 5-state, 4-level access model), and Axiom ensures the runtime
engine, evaluation report, and UI controls all reflect that policy consistently. Treat the overlay
as a presentation and consistency layer; your API remains the authorization boundary.

Read alongside [Access semantics](../../spec/semantics/access-v1.md) (including the security
boundary referenced below) and [the authoring contract](../llms.txt).

## 1. The access vocabulary

Each field resolves to one of five access states: `read_write`, `read_only`, `write_only`, `masked`,
or `hidden`. An overlay declares rules at four specificity levels, plus a `defaultAccess` fallback
for unmatched fields:

| Specificity level | Match format                                         | Scope                                             |
| ----------------- | ---------------------------------------------------- | ------------------------------------------------- |
| `exact`           | `fieldId`, `fieldId@number:N`, or `fieldId@string:S` | A single scalar field or a single typed array row |
| `template`        | `fieldId@*`                                          | All rows of an array field                        |
| `container`       | `fieldId`                                            | A record container field                          |
| `section`         | `sectionId`                                          | All fields inside a layout section                |

Row tokens must include their wire type prefix because the integer `7` and the string `'7'` identify
distinct rows (`f_qty@number:7` vs. `f_qty@string:7`). Omitting the type prefix (for example,
`f_qty@7`) fails with `ENGINE_ERROR` at `$.overlay.rules`.

Row-targeted rules (`exact` with a row token or `template`) apply strictly to array fields. Using a
row match on a scalar field fails with `ENGINE_ERROR` at the rule's `match` path; target scalar
fields with a bare `fieldId` in an `exact` rule. If `defaultAccess` is omitted, unmatched fields
default fail-closed to `read_only` (`[ACCESS-2.1.2]`). Rules matching no declared field grant
nothing.

```typescript
import type { AccessOverlay } from '@azx-pbc/axiom-runtime';

// The overlay your API derives per principal, per tenancy, per record date. The schema
// carries no principal, role or token, and must not: identity stays in the host.
export function overlayForPrincipal(accessVersion: number): AccessOverlay {
  return {
    accessVersion,
    defaultAccess: 'read_only',
    // Masked state lifted for expression reads only: the field's own value is never delivered,
    // and a payload that quotes the lifted read is dropped. A `compute`/`defaultCompute` that
    // reads it delivers the value it derives on a deliverable target; see §2.
    allowMaskedRead: ['f_notes'],
    rules: [
      { kind: 'section', match: 's_details', access: 'read_write' },
      { kind: 'exact', match: 'f_total', access: 'write_only' },
      // One row of `f_qty`, named by its wire type: the number 7, not the text '7'.
      { kind: 'exact', match: 'f_qty@number:7', access: 'read_only' },
      // A row match names rows, so `f_notes` is an array; a scalar `f_note` takes a bare match.
      { kind: 'template', match: 'f_notes@*', access: 'masked' },
      { kind: 'container', match: 'f_measures', access: 'read_only' },
    ],
  };
}
```

### How `allowMaskedRead` behaves

`allowMaskedRead` lets rules and expressions read a masked or hidden field during evaluation without
exposing the field's raw value to the client:

- The field itself still reports `withheld` with its `masked` or `hidden` reason.
- Message parameters, lookup keys, and presentation readouts that would quote the lifted value are
  dropped automatically.
- Stored `write_only` values are never lifted.
- **Exception for computed writers:** If a `compute` or `defaultCompute` rule reads a lifted field,
  its derived output belongs to the target field and is delivered whenever the target field's own
  access allows reading. If the derived output must remain confidential, restrict access to the
  target field too.

### Deriving monotonic `accessVersion` across multi-instance backends

`accessVersion` is an integer identifying the policy revision applied to a record. It keys option
caches and detects mid-session policy changes. On horizontally scaled backends, derive
`accessVersion` from a shared, deterministic monotonic source, such as a database revision column or
sequence scoped to `(tenantId, recordId, principalId)` (or the maximum revision across the
principal's role assignments and the record's policy state). Avoid in-process counters or
unsynchronized wall-clock timestamps, which can move backward across instances or collide under
concurrent updates and trigger `env.accessVersion` mismatches on submission.

## 2. Resolving overlays and precedence rules

`resolveOverlay()` compiles an `AccessOverlay` into a resolved projection shared by evaluation
reports and UI bindings. `accessFor()` looks up the resolved state for a single field reference.

Precedence works in two steps:

1. **Across specificity levels, the most specific match wins outright.** An `exact` rule overrides
   `template`, `container`, `section`, and `defaultAccess` completely.
2. **Within the same specificity level, conflicting rules combine via `meetAccess()`** (the 5x5 meet
   table in `[ACCESS-2.1.5]`), choosing the stricter read permission and requiring both rules to
   allow writes.

```typescript
import { accessFor, meetAccess, permitsUserWrite, resolveOverlay } from '@azx-pbc/axiom-runtime';
import type { AccessOverlay, CompiledSchema, FieldAccess } from '@azx-pbc/axiom-runtime';

export function canEditValue(
  compiled: CompiledSchema,
  overlay: AccessOverlay,
  fieldId: string,
): boolean {
  const resolved = resolveOverlay(compiled.fields, overlay);
  // The one write predicate: `write_only` is writable and unreadable, `masked` is neither.
  return permitsUserWrite(accessFor(resolved, { fieldId }, new Set()));
}

export function narrower(a: FieldAccess, b: FieldAccess): FieldAccess {
  // `hidden` wins over `masked`, `masked` over `full`: the more restrictive read, ANDed write.
  return meetAccess(a, b);
}
```

UI controls render directly from this projection:

- `read_only` fields display as non-editable values.
- `masked` fields display your app's `maskedDisplay` placeholder text (avoid deriving text from the
  real value, which could leak its length or format).
- `hidden` fields do not render at all.
- Fields blocked from editing expose `readOnlyDiagnostics` for display purposes so UI messaging
  matches backend validation without relying on the client for security.

## 3. Write guards, mid-session revocation, and the security boundary

`permitsUserWrite()` and `checkWrite()` provide a single write predicate shared by UI bindings,
backend ingestion, and the runtime engine. A `user`-origin write to a `read_only`, `masked`, or
`hidden` field is refused with a structured error code, as is any write to a field disabled by an
`enabled` rule.

A `write_only` field accepts user writes so users can submit sensitive values they should not read
back. Its control is editable and does not render any previously stored value unless your backend
explicitly lists the field in `sessionWrites` to resume a draft. The editability follows
`mayWrite`, not readability: a `write_only` binding stays an editable blind-write control even
when its stored or redacted value is withheld from this device, and the non-blocking `access` entry
in that binding's `errors` is the deferral notice to render beside it. The notice retires once the
session writes a value; a `deferred` entry does not, because it is a server-tier rule the device
cannot settle. A `masked` binding is the opposite and has no such door: it is never an edit target,
so render its placeholder text, never an input.

`redacted` is a statement about stored values, not an access level: each entry names a field whose
stored value your server holds and withholds from this device, and the binding then reports
`withheld` with the reason `redacted`. Do not place an empty `write_only` field in `redacted`:
there is no stored value to withhold, and the entry would turn the user's missing answer into a
server deferral that no control asks them to fill, so the value is never collected.

Similarly, users cannot forge a `signature_ref`: `checkWrite()` rejects `user`-origin writes to
signature fields. Only a `system`-origin write produced by your backend with your trust material is
permitted.

```typescript
import { checkWrite } from '@azx-pbc/axiom-runtime';
import type { FieldAccess, Primitive, WriteOrigin, WriteRefusal } from '@azx-pbc/axiom-runtime';

export function admitEdit(
  ref: { readonly fieldId: string },
  access: FieldAccess,
  origin: WriteOrigin,
  primitive: Primitive,
  enabled: boolean,
  changed: boolean,
): WriteRefusal | undefined {
  // One predicate everywhere: the control's refusal and the ingestion path's refusal
  // cannot disagree, because both are this call.
  return checkWrite({
    ref,
    origin,
    access,
    enabled,
    primitive,
    item: false,
    changed,
  });
}
```

### Normative security boundary (`spec/semantics/access-v1.md` §7)

Review section 7 of `spec/semantics/access-v1.md` before going to production. Each clause defines a
hard boundary between Axiom and your application:

- **Reads (`[ACCESS-7.1.2]`):** Redact or omit every field the principal cannot read **before the
  payload leaves your server**. The runtime withholds `hidden`, `masked`, `write_only`, and
  `redacted` values during evaluation, but it cannot undo data your API already transmitted to the
  client.
- **Writes (`[ACCESS-7.1.3]`):** Authorize and validate every submission in your API, rejecting
  unauthorized writes instead of silently filtering them out. Client-side write checks keep UI state
  consistent with the API; a modified client can bypass them.
- **Reports (`[ACCESS-7.1.4]`):** Treat client-submitted `reportHash`, `accessVersion`, gate
  verdicts, and submission projections as unverified proposals. Re-derive them on the server using
  your authoritative overlay, environment, record date, and server tier.
- **Signatures (`[ACCESS-7.1.5]`):** `verifySignature()` recomputes the binding digest over the
  covered values, target list, and recorded `schemaVersion` and compares it to `dataHash`. A
  signature recorded against a schema version your catalogue no longer retains verifies as
  `unverifiable` carrying the `UNKNOWN_SCHEMA_VERSION` diagnostic, never as `tampered`. This
  verifies data integrity only. Signing, key custody, blob storage, signer identity, and revocation
  checks belong to your backend.
- **Identity stays in your backend (`[ACCESS-7.1.1]`, `[ACCESS-7.1.6]`):** Schemas contain no
  principals, roles, or tokens, and no engine output should be treated as confidential.

## Errors and fixes

| Signal                                        | Where to find the cause                           | How to fix                                                                                                             |
| --------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `AxiomError` (`ENGINE_ERROR`) at `$.overlay…` | Overlay boundary validation                       | Check the overlay shape: valid 5 access states, 4 rule kinds, typed row tokens, and a numeric `accessVersion`.         |
| `SessionRefusedError`                         | Row identity conflict (unrelated to overlays)     | Ensure every natural, value, and assigned row key is unique; supply an `idFactory` for assigned arrays.                |
| Editable form renders as read-only            | Resolved access projection                        | Unmentioned fields default to `read_only`. Pass an `overlay` or list every editable field in your `access` projection. |
| `WriteRefusedError` / `WriteRefusal`          | Returned `WriteRefusal` object                    | Inspect `code` to see which check failed (`origin`, `access`, `enabled`, `item`, or `changed`).                        |
| Masked control displays the raw value         | Your API sent the raw value to the client         | Redact fields server-side before responding (`[ACCESS-7.1.2]`).                                                        |
| `accessVersion` mismatch on submit            | Difference between report and `env.accessVersion` | Re-resolve the overlay server-side and re-evaluate; derive `accessVersion` from your backend policy store.             |

## What your backend owns

Your backend owns roles, tenancy, mapping RBAC policies onto `AccessOverlay`, server-side response
redaction, and all authorization enforcement. For mid-session revocation (when permissions change
while a form is open), Axiom provides `createAccessWindow` and the session's atomic `setAccess`,
while your application decides when to revoke access and delivers the updated overlay.

# Multi-tenant RBAC and the server-authoritative `AccessOverlay`

Your application owns roles, tenancy and the decision about who may see and change what. Axiom
owns one resolution: you resolve your RBAC into an `AccessOverlay` — a 5-state, 4-level vocabulary
— and the engine, the report and every control agree with the answer you already made. The
overlay is presentation and consistency, never authorisation.

Read with [Access semantics](../../spec/semantics/access-v1.md) (the normative semantics, including
the security boundary this page cites) and [the authoring contract](../llms.txt).

## 1. The vocabulary

Five access states per field: `read_write`, `read_only`, `write_only`, `masked`, `hidden`. An
overlay rule states one of them at one of four specificity levels — `exact` (a `fieldId`, or one
row as `fieldId@number:N` / `fieldId@string:S`), `template` (`fieldId@*`), `container` (a record
`fieldId`), `section` (a `sectionId`) — and a `defaultAccess` covers what no rule grants. A row
token names the row's wire type, because the integer `7` and the text `'7'` are two rows:
`f_qty@number:7` is the first and `f_qty@string:7` the second. A token without its type prefix
names no row and is refused (`ENGINE_ERROR` at `$.overlay.rules`), so `f_qty@7` resolves to
neither. An `exact` match with a row token and a `template` match name **rows**, so the field they
name must be an array; the same match on a scalar field is refused (`ENGINE_ERROR` at the rule's
`match`). A scalar field takes a bare `fieldId` in an `exact` rule. Absent `defaultAccess` resolves
fail-closed to `read_only` (`[ACCESS-2.1.2]`); an overlay a rule matches no declaration in grants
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

`allowMaskedRead` changes what an expression may read, not what the device receives. A field it
names still reports `withheld` with its `masked` or `hidden` reason, and the engine drops a message
parameter, lookup key or presentation readout that would quote the lifted read. It never lifts a
stored `write_only` value. The exception a host must plan for is a writer: a `compute` or
`defaultCompute` whose expression reads a lifted field produces the writer's own value, and that
value is delivered on its target wherever the target's own access permits delivery. Listing a
secret here therefore lets any writer derive and deliver it; if the derived value must not reach
the device, withhold the writer's target too.

### Deriving monotonic `accessVersion` across multi-instance backends

`accessVersion` is an integer that identifies the policy revision applied to a record and keys
option caches and mid-session revocations. Across horizontally scaled backend instances, derive
`accessVersion` from a shared, deterministic monotonic source — such as a database revision column
or sequence scoped to `(tenantId, recordId, principalId)` (or the max revision of the principal's
role assignments and the record's policy state). Avoid in-process counters or unsynchronised
wall-clock timestamps, which can go backward across instances or collide under concurrent updates
and cause `env.accessVersion` mismatches on submission.

## 2. Resolving the overlay, and meeting rules at one level

`resolveOverlay` folds the rules into the projection every read consults — the same answer the
report's access projection and the UI binding use, computed once. `accessFor` answers one
reference. `meetAccess` is the 5×5 meet table `[ACCESS-2.1.5]`, and it applies only to rules of the
same specificity: the rules at one level meet, while the most specific matching level wins outright.
An `exact` rule is therefore never met with the `section` rule above it or with `defaultAccess`; it
replaces them.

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

The projection is what a control renders from: `read_only` bindings stay enabled-looking but
read-only, `masked` bindings show the host's `maskedDisplay` text (never a derivation of the
value, which would disclose its length or shape), and `hidden` bindings do not render. A field
whose access forbids the write reports `readOnlyDiagnostics` — display-only diagnostics so the
control and the refusal agree without the client becoming an enforcement point.

## 3. Writes, mid-session revocation and the boundary

`permitsUserWrite` and `checkWrite` are the one write predicate a UI binding, an ingestion path
and the engine share; a `user`-origin write to a `read_only`, `masked` or `hidden` field is
refused with a structured code, as is a write to a field an `enabled` rule disables. A
`write_only` field accepts the write: the state exists so a user can supply a value they must not
read back, so a control for it is editable and never renders a stored value — unless the host names
it in `sessionWrites` to resume a draft, which is the host's decision to let this session read that
value. A user cannot forge a
`signature_ref` for the same reason: the write predicate refuses a `user` write to a signature
field, and only a `system`-origin capture — your service, with your trust material — produces one.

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

The section the adopting team must not skip is the spec's, and this page defers to it rather than
restating it in its own words — `spec/semantics/access-v1.md` §7, cited by clause:

- **Reads** — `[ACCESS-7.1.2]`: a host redacts or omits every field the principal may not read
  _before the payload leaves the server_. The engine's handling of `hidden`, `masked`,
  `write_only` and `redacted` never delivers a value it was given to a place the resolved access
  withholds, and it cannot detect a host that sent too much.
- **Writes** — `[ACCESS-7.1.3]`: your API validates and authorises the submission itself and
  rejects rather than filters. The four client write refusals exist so the control and the
  refusal agree; a client that ignores them can still submit.
- **Reports** — `[ACCESS-7.1.4]`: a client `reportHash`, `accessVersion`, gate verdict or
  submission projection is a proposal. The server re-derives each from its own overlay,
  environment, record date and tier, and treats a mismatch as a reason to re-evaluate.
- **Signatures** — `[ACCESS-7.1.5]`: `verifySignature` recomputes the binding digest over the
  covered values, their target list and the recorded schema version, then compares it with the
  stored `dataHash`. That proves integrity of the covered values, not who signed them and not that
  the signature may be relied on. Signing, key custody, blob storage and signer/revocation policy
  are the host's; verify them with your own trust material.
- **Identity and roles stay in the host** — the schema carries no principal, role or token, and
  no engine output is confidential (`[ACCESS-7.1.6]`, `[ACCESS-7.1.1]`).

## Refusals and repairs

| Signal                                        | Where it names the cause                                          | Repair                                                                                                            |
| --------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `AxiomError` (`ENGINE_ERROR`) at `$.overlay…` | the overlay's boundary parse                                      | fix the overlay: 5 states, 4 rule kinds, a numeric `accessVersion`                                                |
| `SessionRefusedError`                         | an identity the artifact cannot support, never an overlay problem | make every natural, value and assigned key unique; an assigned array needs the host's `idFactory`                 |
| a form that should be editable is not         | the resolved projection                                           | an `access` projection you did not mention resolves to `read_only`; supply `overlay` or name every editable field |
| `WriteRefusedError` / a refusal code          | the `WriteRefusal` the call returns                               | read the code: origin, access, enabled, item and changed each name their own refusal                              |
| masked control shows the raw value            | the host delivered it                                             | redact server-side (`[ACCESS-7.1.2]`); the engine cannot un-send a value                                          |
| `accessVersion` mismatch on submit            | the report vs. the environment                                    | re-resolve the overlay server-side; the version is derived, not asserted                                          |

## What the host owns

Roles, tenancy, the mapping onto the overlay, the redaction your API performs, and every
authorisation decision. Mid-session revocation — an overlay change that lands between renders —
is answered by `createAccessWindow` and the session's atomic `setAccess`, but the decision and
its delivery are yours.

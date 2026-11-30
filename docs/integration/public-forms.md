# Public anonymous consent forms

Public intake and consent pages serve visitors who have not signed in, often against a compiled
document that also holds internal triage or review fields for staff. Axiom handles that split
without a second schema: mount the form under a fail-closed anonymous `AccessOverlay`, keep the
consent wording inside the compiled document, capture signatures through a host signer that refuses
missing covered targets, and verify the submission on the server with `evaluateSubmission`.

Read with [Multi-tenant RBAC and access overlays](./rbac-and-access.md) (access vocabulary and
security boundary), [Backend evaluation, form rules, and agent loops](./backend-and-guards.md)
(`evaluateSubmission` trust stances), and [Signature capture](../authoring/signature-capture.md)
(the wording-binding and version-retention rule).

## 1. Keep consent wording in the document and isolate internal fields

Place the consent statement in the document's `messages` catalogue and render it through a layout
`callout` rather than host-side UI chrome. Declare `covers` on the `signature_capture` field so the
binding covers every public answer the consent relies on, and place staff-only fields in a section
with `hideWhenEmpty: true` so nothing from that section renders for an anonymous visitor.

```json
{
  "schemaId": "s_public_consent_request",
  "schemaVersion": 1,
  "exprVersion": 1,
  "titleKey": "form.title",
  "locales": ["en"],
  "defaultLocale": "en",
  "fields": [
    {
      "fieldId": "f_contact_name",
      "primitive": "string",
      "control": "text",
      "labelKey": "field.contact_name",
      "required": true
    },
    {
      "fieldId": "f_contact_email",
      "primitive": "string",
      "control": "email",
      "labelKey": "field.contact_email",
      "required": true
    },
    {
      "fieldId": "f_consent_accepted",
      "primitive": "boolean",
      "control": "checkbox",
      "labelKey": "field.consent_accepted",
      "required": true
    },
    {
      "fieldId": "f_consent_signature",
      "primitive": "signature_ref",
      "control": "signature_capture",
      "labelKey": "field.consent_signature",
      "required": true,
      "covers": ["f_contact_name", "f_contact_email", "f_consent_accepted"]
    },
    {
      "fieldId": "f_internal_queue",
      "primitive": "string",
      "control": "text",
      "labelKey": "field.internal_queue"
    },
    {
      "fieldId": "f_internal_notes",
      "primitive": "string",
      "control": "textarea",
      "labelKey": "field.internal_notes"
    }
  ],
  "rules": [
    {
      "ruleId": "r_consent_accepted",
      "kind": "validate",
      "scope": "field",
      "fieldId": "f_consent_accepted",
      "severity": "block",
      "evaluateOn": "client",
      "messageKey": "validate.consent_must_agree",
      "expr": "f_consent_accepted == true"
    },
    {
      "ruleId": "r_consent_signature",
      "kind": "validate",
      "scope": "field",
      "fieldId": "f_consent_signature",
      "severity": "block",
      "evaluateOn": "client",
      "messageKey": "validate.signature_invalid",
      "expr": "digest([f_contact_name, f_contact_email, f_consent_accepted], context.schema_version) == f_consent_signature.dataHash"
    }
  ],
  "layout": [
    {
      "kind": "section",
      "titleKey": "layout.public_details",
      "columns": 1,
      "children": [
        { "kind": "field", "fieldId": "f_contact_name", "colSpan": 1 },
        { "kind": "field", "fieldId": "f_contact_email", "colSpan": 1 }
      ]
    },
    {
      "kind": "section",
      "titleKey": "layout.consent",
      "columns": 1,
      "children": [
        {
          "kind": "callout",
          "tone": "info",
          "titleKey": "consent.heading",
          "textKey": "consent.statement"
        },
        { "kind": "field", "fieldId": "f_consent_accepted", "colSpan": 1 },
        { "kind": "field", "fieldId": "f_consent_signature", "colSpan": 1 }
      ]
    },
    {
      "kind": "section",
      "titleKey": "layout.internal",
      "columns": 1,
      "hideWhenEmpty": true,
      "children": [
        { "kind": "field", "fieldId": "f_internal_queue", "colSpan": 1 },
        { "kind": "field", "fieldId": "f_internal_notes", "colSpan": 1 }
      ]
    }
  ],
  "messages": {
    "form.title": { "en": "Public consent request" },
    "field.contact_name": { "en": "Full name" },
    "field.contact_email": { "en": "Email address" },
    "field.consent_accepted": { "en": "I agree to the consent statement" },
    "field.consent_signature": { "en": "Signature" },
    "field.internal_queue": { "en": "Triage queue" },
    "field.internal_notes": { "en": "Internal notes" },
    "validate.consent_must_agree": { "en": "You must accept the consent statement to continue." },
    "validate.signature_invalid": { "en": "Capture a valid signature after completing the form." },
    "layout.public_details": { "en": "Your details" },
    "layout.consent": { "en": "Consent" },
    "consent.heading": { "en": "Consent statement" },
    "consent.statement": {
      "en": "I authorise processing of the contact details submitted on this form."
    },
    "layout.internal": { "en": "Internal review" }
  }
}
```

Whenever `consent.statement` or any other consent wording changes, bump `schemaVersion` and retain
the previous compiled artifact in your `SchemaCatalogue`. See
[Signature capture: wording binding and version retention](../authoring/signature-capture.md#wording-binding-and-version-retention).

## 2. Mount under a fail-closed anonymous `AccessOverlay`

Set `defaultAccess: 'hidden'` on the anonymous `AccessOverlay` and grant `read_write` only to the
explicit public fields. Because every unlisted field falls through to `hidden`, adding a staff field
in a future document revision never exposes it to unauthenticated visitors.

Never send server-held internal field values to the browser in `initialValues` (`[ACCESS-7.1.2]`).
Keep them on the server and pass them through `authority.heldValues` at submission time.

```typescript
import { projectAccessEntries, resolveOverlay } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, AccessOverlay, CompiledSchema } from '@azx-pbc/axiom-runtime';

export const ANONYMOUS_CONSENT_OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'hidden',
  rules: [
    { kind: 'exact', match: 'f_contact_name', access: 'read_write' },
    { kind: 'exact', match: 'f_contact_email', access: 'read_write' },
    { kind: 'exact', match: 'f_consent_accepted', access: 'read_write' },
    { kind: 'exact', match: 'f_consent_signature', access: 'read_write' },
  ],
};

/**
 * Resolves the anonymous overlay into the per-field `AccessEntry` list that
 * `evaluateSubmission` expects under `{ kind: 'access', entries, signatures }`.
 */
export function anonymousAccessEntries(
  compiled: CompiledSchema,
  overlay: AccessOverlay = ANONYMOUS_CONSENT_OVERLAY,
): readonly AccessEntry[] {
  const resolved = resolveOverlay(compiled.fields, overlay);
  const refs = compiled.fields.map((field) => ({ fieldId: field.fieldId }));
  return projectAccessEntries(resolved, refs, new Set());
}
```

## 3. Capture consent with strict coverage and `origin: 'system'`

A `signature_ref` is never a user write (`[ACCESS-1.2.4]`): the runtime refuses any `user`-origin
write to `f_consent_signature`. Instead, the host provides `captureSignature` through
`HostActionsContext`:

1. Read the current visible values and send them (along with any stored `mediaRefId` from
   `SignatureCapture`) to the host signer endpoint.
2. On the signer, inspect every field listed in the signature field's `covers` array in declared
   order. If any covered target is unreadable under the anonymous overlay, hidden by a visibility
   rule, or absent (`undefined` or `null`), refuse capture and name the missing field. Never narrow
   `covers` around a missing target, because a narrowed signature verifies as `uncovered` forever.
3. Compute `signatureBinding` over the full declared coverage and `compiled.schemaVersion`, record
   the `CapturedSignature` server-side for later submission checks, and return the `signature_ref`
   payload.
4. Write the returned `signature_ref` into the mounted form session using `form.batch` with
   `origin: 'system'`.

```typescript
import {
  accessFor,
  describeFormState,
  resolveOverlay,
  signatureBinding,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CapturedSignature,
  CompiledField,
  CompiledSchema,
  CoveredValue,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';

export type ConsentCaptureOutcome =
  | {
      readonly kind: 'captured';
      readonly signature: WireRecord;
      readonly capture: CapturedSignature;
    }
  | {
      readonly kind: 'refused';
      readonly fieldId: string;
      readonly detail: string;
    };

function findField(fields: readonly CompiledField[], fieldId: string): CompiledField | undefined {
  for (const field of fields) {
    if (field.fieldId === fieldId) return field;
    if (field.fields !== undefined) {
      const nested = findField(field.fields, fieldId);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

/**
 * Host-side consent signer: refuses capture if any declared covered target is unreadable,
 * not visible, or absent, and computes `signatureBinding` over the full `covers` list.
 */
export function captureAnonymousConsent(params: {
  readonly compiled: CompiledSchema;
  readonly overlay: AccessOverlay;
  readonly signatureFieldId: string;
  readonly values: Readonly<Record<string, WireValue>>;
  readonly mediaRefId: string;
  readonly signedAt: string;
  readonly recordDate: string;
  readonly signatureId: string;
}): ConsentCaptureOutcome {
  const declaration = findField(params.compiled.fields, params.signatureFieldId);
  if (declaration?.covers === undefined || declaration.covers.length === 0) {
    return {
      kind: 'refused',
      fieldId: params.signatureFieldId,
      detail: `${params.signatureFieldId} declares no signature coverage`,
    };
  }

  const resolved = resolveOverlay(params.compiled.fields, params.overlay);
  const state = describeFormState(
    params.compiled,
    { values: params.values, overlay: params.overlay },
    { tier: 'server', recordDate: params.recordDate },
  );
  const byField = new Map(state.fields.map((entry) => [entry.fieldId, entry]));

  const covered: CoveredValue[] = [];
  for (const fieldId of declaration.covers) {
    const access = accessFor(resolved, { fieldId }, new Set());
    if (access !== 'read_write' && access !== 'read_only') {
      return {
        kind: 'refused',
        fieldId,
        detail: `Covered field ${fieldId} is not readable under the current access overlay.`,
      };
    }
    const fieldState = byField.get(fieldId);
    if (fieldState !== undefined && !fieldState.visible) {
      return {
        kind: 'refused',
        fieldId,
        detail: `Covered field ${fieldId} is hidden and cannot be omitted from signature coverage.`,
      };
    }
    const value = params.values[fieldId];
    if (value === undefined || value === null) {
      return {
        kind: 'refused',
        fieldId,
        detail: `Complete ${fieldId} before capturing the consent signature.`,
      };
    }
    covered.push({ target: { fieldId }, value });
  }

  const coveredTargets = covered.map((entry) => entry.target);
  const wireCoveredTargets: readonly WireRecord[] = covered.map((entry) => ({
    fieldId: entry.target.fieldId,
  }));
  const schemaVersion = params.compiled.schemaVersion;
  const dataHash = signatureBinding(covered, schemaVersion);

  return {
    kind: 'captured',
    capture: {
      ref: { fieldId: params.signatureFieldId },
      signature: { coveredTargets, schemaVersion, dataHash },
    },
    signature: {
      id: params.signatureId,
      mediaRefId: params.mediaRefId,
      signerRole: 'RESPONDENT',
      signedAt: params.signedAt,
      schemaVersion,
      coveredTargets: wireCoveredTargets,
      dataHash,
      status: 'SIGNED',
    },
  };
}
```

Mount `FormProvider` with the fail-closed overlay, supply `HostActionsContext` to wire
`captureSignature`, and render the document with `RenderedForm`:

```tsx
import { useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import {
  FormProvider,
  seededIdFactory,
  useForm,
  useFormatMessage,
  useFormState,
} from '@azx-pbc/axiom-react';
import { toWireValue, wireDeclarationOf } from '@azx-pbc/axiom-runtime';
import type { AccessOverlay, CompiledSchema, WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import { HostActionsContext, RenderedForm } from '@azx-pbc/axiom-web';
import type { HostActions } from '@azx-pbc/axiom-web';

type SignerResponse =
  | { readonly ok: true; readonly signature: WireRecord }
  | { readonly ok: false; readonly detail: string };

type SubmitResponse =
  | { readonly ok: true; readonly receiptId: string }
  | { readonly ok: false; readonly detail: string };

declare function requestConsentSignature(
  fieldId: string,
  values: Readonly<Record<string, WireValue>>,
): Promise<SignerResponse>;

declare function postPublicConsent(
  values: Readonly<Record<string, unknown>>,
): Promise<SubmitResponse>;

export function PublicConsentPage(props: {
  readonly compiled: CompiledSchema;
  readonly overlay: AccessOverlay;
  readonly recordDate: string;
}): ReactElement {
  return (
    <FormProvider
      compiled={props.compiled}
      initialValues={{}}
      overlay={props.overlay}
      idPrefix="public-consent"
      idFactory={seededIdFactory('public-consent')}
      showErrors="submit"
      env={{ recordDate: props.recordDate }}
    >
      <PublicConsentBody compiled={props.compiled} />
    </FormProvider>
  );
}

function PublicConsentBody(props: { readonly compiled: CompiledSchema }): ReactElement {
  const form = useForm();
  const summary = useFormState();
  const translate = useFormatMessage('en');
  const [receipt, setReceipt] = useState<string | undefined>(undefined);
  const [submitError, setSubmitError] = useState<string | undefined>(undefined);

  const actions = useMemo<HostActions>(
    () => ({
      captureSignature: async (fieldId) => {
        const declaration = props.compiled.fields.find((field) => field.fieldId === fieldId);
        if (declaration === undefined) return `Unknown signature field ${fieldId}.`;
        const response = await requestConsentSignature(fieldId, form.getValues());
        if (!response.ok) return response.detail;
        const written = form.batch([
          {
            kind: 'value',
            ref: { fieldId },
            value: toWireValue(response.signature, '$.signature', wireDeclarationOf(declaration)),
            origin: 'system',
          },
        ]);
        return written.outcome === 'refused'
          ? 'The form refused the captured signature.'
          : undefined;
      },
    }),
    [form, props.compiled.fields],
  );

  const submit = (): void => {
    setSubmitError(undefined);
    void form.handleSubmit(async (values) => {
      const response = await postPublicConsent(values);
      if (!response.ok) {
        setSubmitError(response.detail);
        return;
      }
      setReceipt(response.receiptId);
    });
  };

  return (
    <HostActionsContext.Provider value={actions}>
      <RenderedForm fields={props.compiled.fields} translate={translate} locale="en" />
      {submitError === undefined ? null : <p role="alert">{submitError}</p>}
      {receipt === undefined ? null : <p role="status">{`Submitted ${receipt}`}</p>}
      <button type="button" onClick={submit} disabled={summary.isSubmitting}>
        Submit request
      </button>
    </HostActionsContext.Provider>
  );
}
```

## 4. Verify the submission on the server

On submit, `handleSubmit` passes only the writable projection to the host callback. The server does
not trust that body: it resolves the anonymous `AccessOverlay` itself into `AccessEntry` items,
attaches any server-held internal field values via `authority.heldValues`, passes the server's own
`CapturedSignature` records in `trust`, and calls `evaluateSubmission` at `tier: 'server'`.

Do not pass `authority.overlay` or `authority.access` alongside `trust: { kind: 'access', entries }`
because the door refuses duplicate access sources. Accept and store the record only when
`outcome === 'evaluated'`, `report.status === 'PASS'`, and `readiness.verdict === 'SUBMIT'`.

```typescript
import { evaluateSubmission, projectAccessEntries, resolveOverlay } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CapturedSignature,
  CompiledSchema,
  WireValue,
} from '@azx-pbc/axiom-runtime';

export type PublicConsentDecision =
  | { readonly ok: true; readonly reportHash: string; readonly behaviorHash: string }
  | { readonly ok: false; readonly code: string; readonly detail: string };

/**
 * Server-side acceptance door for an anonymous public consent submission.
 *
 * Enforces both the anonymous write boundary (`entries`) and server-captured signature provenance
 * (`signatures`) in one call, while keeping internal fields in `authority.heldValues`.
 */
export function acceptAnonymousConsent(params: {
  readonly serverArtifact: CompiledSchema;
  readonly overlay: AccessOverlay;
  readonly body: unknown;
  readonly heldValues: Readonly<Record<string, WireValue>>;
  readonly signatures: readonly CapturedSignature[];
  readonly recordDate: string;
}): PublicConsentDecision {
  const resolved = resolveOverlay(params.serverArtifact.fields, params.overlay);
  const entries = projectAccessEntries(
    resolved,
    params.serverArtifact.fields.map((field) => ({ fieldId: field.fieldId })),
    new Set(),
  );

  const outcome = evaluateSubmission(
    params.serverArtifact,
    params.body,
    {
      tier: 'server',
      accessVersion: params.overlay.accessVersion,
      recordDate: params.recordDate,
    },
    { heldValues: params.heldValues },
    { kind: 'access', entries, signatures: params.signatures },
  );

  if (outcome.outcome === 'refused') {
    return {
      ok: false,
      code: outcome.refusal.code,
      detail: `${outcome.refusal.path}: ${outcome.refusal.detail}`,
    };
  }
  if (outcome.report.status !== 'PASS' || outcome.readiness.verdict !== 'SUBMIT') {
    return {
      ok: false,
      code: outcome.readiness.verdict,
      detail: `Submission is ${outcome.report.status} / ${outcome.readiness.verdict} and cannot be stored.`,
    };
  }
  return {
    ok: true,
    reportHash: outcome.report.reportHash,
    behaviorHash: outcome.report.behaviorHash,
  };
}
```

When auditing a stored submission later, verify the stored signature through `verifySignature` using
a `SchemaCatalogue` containing the retained compiled artifact at `signature.schemaVersion`, so both
the covered values and the exact in-document consent wording remain verifiable.

## 5. Production checklist

Verify each of these invariants before shipping a public consent endpoint:

| Area                             | What to verify                                                                                                                                                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fail-closed anonymous overlay    | `defaultAccess` is `'hidden'`, internal staff fields (`f_internal_queue`, `f_internal_notes`) and their empty section never render, direct writes to them are refused with `ACCESS_DENIED`, and the writable projection omits them.                          |
| In-document consent wording      | The consent statement lives in the document's `messages` and `callout`, renders directly inside `RenderedForm`, and bumps `schemaVersion` whenever wording changes.                                                                                          |
| Strict coverage refusal          | Attempting to sign while any covered target is missing refuses capture, announces the missing field in a `role="alert"`, writes no signature, and keeps the verdict `BLOCKED`.                                                                               |
| System-origin capture and submit | Completing all covered targets computes `signatureBinding`, writes `f_consent_signature` via `origin: 'system'` (while `user` writes stay refused), rejects tampered internal-field writes on the server, and verifies against a retained `SchemaCatalogue`. |

## Where to go next

- [Multi-tenant RBAC and access overlays](./rbac-and-access.md) — full access overlay semantics and
  redaction rules.
- [Backend evaluation, form rules, and agent loops](./backend-and-guards.md) — submission trust
  stances, HTTP refusal routing, and restricted-JSON parsing.
- [Signature capture](../authoring/signature-capture.md) — wording retention and `verifySignature`
  audits.
- [Offline artifacts and seven-year records](./offline-artifacts.md) — retaining compiled artifacts
  for long-term signature verification.

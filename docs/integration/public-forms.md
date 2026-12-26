# Public anonymous consent forms

Public intake and consent forms are often used by unauthenticated visitors against a schema that also includes internal triage or staff review fields. With Axiom, you can serve both audiences from a single schema: mount the public page with a fail-closed anonymous `AccessOverlay`, keep the consent wording inside the compiled document, capture signatures through a backend signer that verifies full coverage, and validate submissions on the server with `evaluateSubmission`.

See also: [Multi-tenant RBAC and access overlays](./rbac-and-access.md) for access rules and security boundaries, [Backend evaluation, form rules, and agent loops](./backend-and-guards.md) for `evaluateSubmission` trust modes, and [Signature capture](../authoring/signature-capture.md) for wording retention rules.

## 1. Put consent wording in the schema and isolate staff fields

Store the consent text in the schema's `messages` catalogue and render it using a layout `callout` so the exact wording is versioned with the artifact. List every public field that the consent covers in the `signature_capture` field's `covers` array, and place staff-only fields inside a section with `hideWhenEmpty: true` so the entire internal section stays hidden for anonymous visitors.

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

Whenever you update `consent.statement` or any other consent copy, increment `schemaVersion` and keep the previous compiled artifact in your `SchemaCatalogue`. See [Signature capture: wording binding and version retention](../authoring/signature-capture.md#wording-binding-and-version-retention).

## 2. Mount with a fail-closed anonymous `AccessOverlay`

Configure your anonymous `AccessOverlay` with `defaultAccess: 'hidden'` and explicitly allow `read_write` only on public fields. Because unlisted fields default to `hidden`, adding new internal staff fields in future schema updates will never accidentally expose them to unauthenticated users. The overlay default applies only while the runtime holds the overlay: once you flatten it into an `AccessEntry[]` for `evaluateSubmission`, the runtime resolves any reference the list omits to `read_only` (readable, not writable), so supply every declaration, including members nested inside records and arrays.

Never include server-held internal field values in `initialValues` sent to the browser (`[ACCESS-7.1.2]`). Keep those values on your server and pass them through `authority.heldValues` during server-side evaluation.

```typescript
import { projectAccessEntries, resolveOverlay } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  AccessOverlay,
  CompiledField,
  CompiledSchema,
} from '@azx-pbc/axiom-runtime';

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
 * Every declared member, including members nested in records and arrays.
 *
 * `projectAccessEntries` answers only the references it is given, and the runtime resolves an
 * omitted reference to `read_only` (readable, not writable), so listing top-level declarations
 * alone would make nested members under `defaultAccess: 'hidden'` readable to anonymous users.
 */
function declaredFieldRefs(fields: readonly CompiledField[]): readonly { fieldId: string }[] {
  const refs: { fieldId: string }[] = [];
  const visit = (declarations: readonly CompiledField[]): void => {
    for (const declaration of declarations) {
      refs.push({ fieldId: declaration.fieldId });
      if (declaration.fields !== undefined) visit(declaration.fields);
    }
  };
  visit(fields);
  return refs;
}

/**
 * Resolves the anonymous overlay into the per-field `AccessEntry` list that
 * `evaluateSubmission` expects under `{ kind: 'access', entries, signatures }`.
 */
export function anonymousAccessEntries(
  compiled: CompiledSchema,
  overlay: AccessOverlay = ANONYMOUS_CONSENT_OVERLAY,
): readonly AccessEntry[] {
  const resolved = resolveOverlay(compiled.fields, overlay);
  return projectAccessEntries(resolved, declaredFieldRefs(compiled.fields), new Set());
}
```

## 3. Capture consent with full coverage and `origin: 'system'`

The runtime blocks any `user`-origin write to a `signature_ref` field (`[ACCESS-1.2.4]`). Instead, wire `captureSignature` through `HostActionsContext` so your backend signer creates the signature:

1. Read the current form values and send them (along with any `mediaRefId` captured by `SignatureCapture`) to your signing endpoint.
2. On the signer, validate every field in the signature field's `covers` array in declared order. If any covered field is unreadable under the anonymous overlay, hidden by a visibility rule, or empty (`undefined` or `null`), reject capture and return the missing field ID. Never drop a missing field from `covers`, because a partial signature will fail verification as `uncovered`.
3. Compute `signatureBinding` over the full declared coverage and `compiled.schemaVersion`, store the `CapturedSignature` server-side for submission verification, and return the `signature_ref` payload to the client.
4. Commit the returned `signature_ref` into the form session using `form.batch` with `origin: 'system'`.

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

Mount `FormProvider` with the anonymous overlay, provide `captureSignature` via `HostActionsContext`, and render the page with `RenderedForm`:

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
  signal?: AbortSignal,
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
      captureSignature: async (fieldId, request) => {
        if (request?.signal?.aborted) return undefined;
        const declaration = props.compiled.fields.find((field) => field.fieldId === fieldId);
        if (declaration === undefined) return `Unknown signature field ${fieldId}.`;
        try {
          const response = await requestConsentSignature(
            fieldId,
            form.getValues(),
            request?.signal,
          );
          if (request?.signal?.aborted) return undefined;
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
        } catch (error) {
          if (request?.signal?.aborted) return undefined;
          throw error;
        }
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

## 4. Verify the submission on your server

When the user submits, `handleSubmit` sends only the writable projection to your callback. Your server still treats the incoming payload as untrusted: it resolves the anonymous `AccessOverlay` into `AccessEntry` items, passes any server-held internal values via `authority.heldValues`, includes the server-recorded `CapturedSignature` list in `trust`, and calls `evaluateSubmission` with `tier: 'server'`.

Omit `authority.overlay` and `authority.access` when passing `trust: { kind: 'access', entries }` so you do not trigger a duplicate access source error. The flattened entries supplied to `evaluateSubmission` must cover every nested declaration: any reference the list omits resolves to readable `read_only`, not to `defaultAccess: 'hidden'`. Store the submission only when `outcome === 'evaluated'`, `report.status === 'PASS'`, and `readiness.verdict === 'SUBMIT'`. The consent artifact above declares no `gate` rules, so `readiness.verdict` is the admission check to consult; it still folds the `required` fields and block-severity `validate` rules, and structural constraints (required fields, cardinality, scale, media limits, row count, invalid or unavailable options, and screen blockers) can hold it below `SUBMIT` independently. Among rule and gate outcomes, only `block`-severity ones can hold `readiness.verdict` below `SUBMIT` or move `report.status` from `PASS`; block-severity diagnostics such as `ENGINE_ERROR` and `STALE_DATA` affect `report.status` regardless of the owning rule's severity. If you add gates to a variant of this schema, a failing `warn`- or `info`-severity gate does not by itself change either report status or readiness, while `evaluateGate()` still reports the gate's verdict: an unoverridden gate deciding `FAIL` or `UNKNOWN` is `BLOCKED` regardless of severity unless a permissive read-only refusal applies (`onReadOnlyError: 'warn'` leaves an undecided non-hard gate `PASS`/`OPEN`; `'defer'` yields `DEFERRED`), accepted overrides yield `OVERRIDDEN`, and declared-fact blockers can force `BLOCKED` even when the gate itself is open. That `BLOCKED` is not itself a readiness refusal, so route it in your workflow. If the variant requires the primary gate to be `OPEN` before storage, check that verdict in addition to readiness and report status (or declare the gate with `severity: 'block'`).

```typescript
import { evaluateSubmission, projectAccessEntries, resolveOverlay } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CapturedSignature,
  CompiledField,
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
  // Walk every declared member, including members nested in records and arrays: a reference the
  // projection omits resolves to readable `read_only`, so top-level declarations alone would make
  // nested members under `defaultAccess: 'hidden'` readable.
  const refs: { fieldId: string }[] = [];
  const visit = (declarations: readonly CompiledField[]): void => {
    for (const declaration of declarations) {
      refs.push({ fieldId: declaration.fieldId });
      if (declaration.fields !== undefined) visit(declaration.fields);
    }
  };
  visit(params.serverArtifact.fields);
  const entries = projectAccessEntries(resolved, refs, new Set());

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

When auditing a stored record later, verify its signature with `verifySignature` against a `SchemaCatalogue` containing the retained compiled artifact for `signature.schemaVersion`. That proves both the field values and the exact in-document consent wording remain intact.

## 5. Production checklist

Verify these four invariants before launching a public consent endpoint:

| Area                             | What to verify                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fail-closed anonymous overlay    | `defaultAccess` is `'hidden'`, the flattened `AccessEntry[]` supplied to `evaluateSubmission` covers every nested declaration because omitted references resolve to readable `read_only` rather than `defaultAccess: 'hidden'`, internal staff fields (`f_internal_queue`, `f_internal_notes`) and their empty section do not render, direct writes to them fail with `ACCESS_DENIED`, and the writable projection omits them. |
| In-document consent wording      | The consent statement lives in the document's `messages` and `callout`, renders directly inside `RenderedForm`, and increments `schemaVersion` whenever wording changes.                                                                                                                                                                                                                                                       |
| Strict coverage enforcement      | Attempting to sign while any covered field is missing rejects capture, shows the missing field in a `role="alert"` region, leaves the signature empty, and keeps the verdict `BLOCKED`.                                                                                                                                                                                                                                        |
| System-origin capture and submit | Completing all covered fields computes `signatureBinding`, writes `f_consent_signature` with `origin: 'system'` (while `user` writes fail), rejects tampered internal-field writes on the server, and verifies against a retained `SchemaCatalogue`.                                                                                                                                                                           |

## Next steps

- [Multi-tenant RBAC and access overlays](./rbac-and-access.md): Full access overlay rules and server-side redaction.
- [Backend evaluation, form rules, and agent loops](./backend-and-guards.md): Submission trust modes, HTTP error mapping, and restricted-JSON parsing.
- [Signature capture](../authoring/signature-capture.md): Wording retention and `verifySignature` audits.
- [Offline artifacts and seven-year records](./offline-artifacts.md): Retaining compiled artifacts for long-term signature verification.

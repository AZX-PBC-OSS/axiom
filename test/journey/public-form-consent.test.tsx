// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { FormProvider, seededIdFactory, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import {
  accessFor,
  artifactBehaviour,
  describeFormState,
  evaluateSubmission,
  projectAccessEntries,
  resolveOverlay,
  signatureBinding,
  toWireValue,
  verifySignature,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  AccessOverlay,
  CapturedSignature,
  CompiledField,
  CompiledSchema,
  CoveredValue,
  StoredSignature,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { HostActions } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * End-to-end anonymous public consent journey through the published doors:
 * real compiled client and server artifacts, fail-closed anonymous `AccessOverlay`,
 * in-document consent wording, strict host-side signature capture (`origin: 'system'`),
 * and server-side `evaluateSubmission` + `verifySignature` verification.
 */

const ID_PREFIX = 'public-consent';
const RECORD_DATE = '2026-06-01';
const SIGNED_AT = '2026-06-01T14:30:00.000Z';

const MESSAGES: Readonly<Record<string, { readonly en: string }>> = {
  'form.title': { en: 'Public service request and consent' },
  'layout.public_details': { en: 'Contact details' },
  'layout.consent': { en: 'Consent' },
  'layout.internal': { en: 'Internal triage' },
  'consent.heading': { en: 'Consent statement' },
  'consent.statement': {
    en: 'By signing below, you confirm the contact details above and authorise review of this request.',
  },
  'field.contact_name': { en: 'Full name' },
  'field.contact_email': { en: 'Email address' },
  'field.consent_accepted': { en: 'I have read and agree to the consent statement' },
  'field.consent_signature': { en: 'Consent signature' },
  'field.internal_queue': { en: 'Internal queue' },
  'field.internal_notes': { en: 'Internal triage notes' },
  'validate.contact_name_required': { en: 'Enter your full name.' },
  'validate.contact_email_required': { en: 'Enter your email address.' },
  'validate.consent_required': { en: 'Confirm your consent before signing.' },
  'validate.consent_must_agree': { en: 'You must agree to the consent statement.' },
  'validate.signature_required': { en: 'Capture a consent signature before submitting.' },
  'validate.signature_invalid': {
    en: 'The consent signature does not match the current answers. Sign again.',
  },
};

function translate(key: string): string {
  return MESSAGES[key]?.en ?? key;
}

const CONSENT_DOCUMENT = {
  schemaId: 's_public_consent_request',
  schemaVersion: 1,
  exprVersion: 1,
  titleKey: 'form.title',
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_contact_name',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.contact_name',
      required: true,
      requiredMessageKey: 'validate.contact_name_required',
    },
    {
      fieldId: 'f_contact_email',
      primitive: 'string',
      control: 'email',
      labelKey: 'field.contact_email',
      required: true,
      requiredMessageKey: 'validate.contact_email_required',
    },
    {
      fieldId: 'f_consent_accepted',
      primitive: 'boolean',
      control: 'checkbox',
      labelKey: 'field.consent_accepted',
      required: true,
      requiredMessageKey: 'validate.consent_required',
    },
    {
      fieldId: 'f_consent_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'field.consent_signature',
      required: true,
      requiredMessageKey: 'validate.signature_required',
      covers: ['f_contact_name', 'f_contact_email', 'f_consent_accepted'],
    },
    {
      fieldId: 'f_internal_queue',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.internal_queue',
    },
    {
      fieldId: 'f_internal_notes',
      primitive: 'string',
      control: 'textarea',
      labelKey: 'field.internal_notes',
    },
  ],
  rules: [
    {
      ruleId: 'r_consent_accepted',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_consent_accepted',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.consent_must_agree',
      expr: 'f_consent_accepted == true',
    },
    {
      ruleId: 'r_consent_signature',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_consent_signature',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.signature_invalid',
      expr: 'digest([f_contact_name, f_contact_email, f_consent_accepted], context.schema_version) == f_consent_signature.dataHash',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.public_details',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_contact_name', colSpan: 1 },
        { kind: 'field', fieldId: 'f_contact_email', colSpan: 1 },
      ],
    },
    {
      kind: 'section',
      titleKey: 'layout.consent',
      columns: 1,
      children: [
        {
          kind: 'callout',
          tone: 'info',
          titleKey: 'consent.heading',
          textKey: 'consent.statement',
        },
        { kind: 'field', fieldId: 'f_consent_accepted', colSpan: 1 },
        { kind: 'field', fieldId: 'f_consent_signature', colSpan: 1 },
      ],
    },
    {
      kind: 'section',
      titleKey: 'layout.internal',
      columns: 1,
      hideWhenEmpty: true,
      children: [
        { kind: 'field', fieldId: 'f_internal_queue', colSpan: 1 },
        { kind: 'field', fieldId: 'f_internal_notes', colSpan: 1 },
      ],
    },
  ],
  messages: MESSAGES,
};

function compileArtifact(target: 'client' | 'server'): CompiledSchema {
  const result = compile(JSON.stringify(CONSENT_DOCUMENT), { target });
  if (!result.ok) {
    throw new Error(
      `consent document failed to compile (${target}): ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

const CLIENT_SCHEMA = compileArtifact('client');
const SERVER_SCHEMA = compileArtifact('server');

const ANONYMOUS_OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'hidden',
  rules: [
    { kind: 'exact', match: 'f_contact_name', access: 'read_write' },
    { kind: 'exact', match: 'f_contact_email', access: 'read_write' },
    { kind: 'exact', match: 'f_consent_accepted', access: 'read_write' },
    { kind: 'exact', match: 'f_consent_signature', access: 'read_write' },
  ],
};

const SERVER_HELD_VALUES: Readonly<Record<string, WireValue>> = {
  f_internal_queue: 'triage_public_intake',
  f_internal_notes: 'Confidential staff triage record',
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

function anonymousEntriesFor(
  compiled: CompiledSchema,
  overlay: AccessOverlay,
): readonly AccessEntry[] {
  const resolved = resolveOverlay(compiled.fields, overlay);
  const refs = compiled.fields.map((field) => ({ fieldId: field.fieldId }));
  return projectAccessEntries(resolved, refs, new Set());
}

type SignerOutcome =
  | { readonly ok: true; readonly signature: WireRecord; readonly capture: CapturedSignature }
  | { readonly ok: false; readonly fieldId: string; readonly detail: string };

type AcceptedRecord = {
  readonly values: Readonly<Record<string, unknown>>;
  readonly reportStatus: string;
  readonly readinessVerdict: string;
  readonly reportHash: string;
  readonly behaviorHash: string;
  readonly signature: StoredSignature;
};

type SubmitOutcome =
  | { readonly ok: true; readonly receiptId: string }
  | { readonly ok: false; readonly code: string; readonly detail: string };

/**
 * External host boundary double: owns signature capture, server-held staff fields,
 * and `evaluateSubmission` verification for an anonymous public visitor.
 */
function createAnonymousConsentHost(overlay: AccessOverlay = ANONYMOUS_OVERLAY): {
  readonly captures: CapturedSignature[];
  readonly refusals: { readonly fieldId: string; readonly detail: string }[];
  readonly submittedPayloads: Readonly<Record<string, unknown>>[];
  readonly accepted: AcceptedRecord[];
  readonly captureConsent: (
    fieldId: string,
    values: Readonly<Record<string, WireValue>>,
  ) => Promise<SignerOutcome>;
  readonly submitConsent: (values: Readonly<Record<string, unknown>>) => Promise<SubmitOutcome>;
} {
  const captures: CapturedSignature[] = [];
  const refusals: { readonly fieldId: string; readonly detail: string }[] = [];
  const submittedPayloads: Readonly<Record<string, unknown>>[] = [];
  const accepted: AcceptedRecord[] = [];
  let sequence = 0;

  const captureConsent = async (
    fieldId: string,
    values: Readonly<Record<string, WireValue>>,
  ): Promise<SignerOutcome> => {
    const declaration = findField(SERVER_SCHEMA.fields, fieldId);
    if (declaration?.covers === undefined || declaration.covers.length === 0) {
      const detail = `${fieldId} declares no signature coverage`;
      refusals.push({ fieldId, detail });
      return { ok: false, fieldId, detail };
    }

    const resolved = resolveOverlay(SERVER_SCHEMA.fields, overlay);
    const state = describeFormState(
      SERVER_SCHEMA,
      { values, overlay },
      { tier: 'server', recordDate: RECORD_DATE },
    );
    const byField = new Map(state.fields.map((entry) => [entry.fieldId, entry]));

    const covered: CoveredValue[] = [];
    for (const targetId of declaration.covers) {
      const access = accessFor(resolved, { fieldId: targetId }, new Set());
      if (access !== 'read_write' && access !== 'read_only') {
        const detail = `Covered target ${targetId} is withheld under the anonymous overlay.`;
        refusals.push({ fieldId: targetId, detail });
        return { ok: false, fieldId: targetId, detail };
      }
      const fieldState = byField.get(targetId);
      if (fieldState !== undefined && !fieldState.visible) {
        const detail = `Covered target ${targetId} is hidden and cannot be dropped from coverage.`;
        refusals.push({ fieldId: targetId, detail });
        return { ok: false, fieldId: targetId, detail };
      }
      const value = values[targetId];
      if (value === undefined || value === null) {
        const detail = `Covered target ${targetId} is absent; complete it before signing.`;
        refusals.push({ fieldId: targetId, detail });
        return { ok: false, fieldId: targetId, detail };
      }
      covered.push({ target: { fieldId: targetId }, value });
    }

    sequence += 1;
    const coveredTargets = covered.map((entry) => entry.target);
    const wireCoveredTargets: readonly WireRecord[] = covered.map((entry) => ({
      fieldId: entry.target.fieldId,
    }));
    const schemaVersion = SERVER_SCHEMA.schemaVersion;
    const dataHash = signatureBinding(covered, schemaVersion);
    const capture: CapturedSignature = {
      ref: { fieldId },
      signature: { coveredTargets, schemaVersion, dataHash },
    };
    captures.push(capture);
    return {
      ok: true,
      capture,
      signature: {
        id: `sig_public_${String(sequence)}`,
        mediaRefId: `media_sig_${String(sequence)}`,
        signerRole: 'RESPONDENT',
        signedAt: SIGNED_AT,
        schemaVersion,
        coveredTargets: wireCoveredTargets,
        dataHash,
        status: 'SIGNED',
      },
    };
  };

  const submitConsent = async (
    values: Readonly<Record<string, unknown>>,
  ): Promise<SubmitOutcome> => {
    submittedPayloads.push(values);
    const entries = anonymousEntriesFor(SERVER_SCHEMA, overlay);
    const outcome = evaluateSubmission(
      SERVER_SCHEMA,
      { values },
      { tier: 'server', accessVersion: overlay.accessVersion, recordDate: RECORD_DATE },
      { heldValues: SERVER_HELD_VALUES },
      { kind: 'access', entries, signatures: captures },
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
        detail: `Submission was ${outcome.report.status} / ${outcome.readiness.verdict}`,
      };
    }
    const latestCapture = captures[captures.length - 1];
    if (latestCapture === undefined) {
      return { ok: false, code: 'MISSING_CAPTURE', detail: 'No captured signature recorded' };
    }
    accepted.push({
      values,
      reportStatus: outcome.report.status,
      readinessVerdict: outcome.readiness.verdict,
      reportHash: outcome.report.reportHash,
      behaviorHash: outcome.report.behaviorHash,
      signature: latestCapture.signature,
    });
    return { ok: true, receiptId: `consent_${String(accepted.length)}` };
  };

  return { captures, refusals, submittedPayloads, accepted, captureConsent, submitConsent };
}

interface MountedHandle {
  readonly getForm: () => FormHandle;
}

function PublicConsentSurface({
  host,
  onForm,
}: {
  readonly host: ReturnType<typeof createAnonymousConsentHost>;
  readonly onForm: (form: FormHandle) => void;
}): ReactElement {
  const form = useForm();
  const summary = useFormState();
  useEffect(() => {
    onForm(form);
  }, [form, onForm]);

  const [submitError, setSubmitError] = useState<string | undefined>(undefined);
  const [receipt, setReceipt] = useState<string | undefined>(undefined);

  const actions = useMemo<HostActions>(
    () => ({
      captureSignature: async (fieldId) => {
        const declaration = findField(CLIENT_SCHEMA.fields, fieldId);
        if (declaration === undefined) return `Unknown signature field ${fieldId}.`;
        const outcome = await host.captureConsent(fieldId, form.getValues());
        if (!outcome.ok) return outcome.detail;
        const written = form.batch([
          {
            kind: 'value',
            ref: { fieldId },
            value: toWireValue(outcome.signature, '$.signature', wireDeclarationOf(declaration)),
            origin: 'system',
          },
        ]);
        return written.outcome === 'refused'
          ? 'The form refused the captured signature.'
          : undefined;
      },
    }),
    [form, host],
  );

  const handleSubmitClick = (): void => {
    setSubmitError(undefined);
    void form.handleSubmit(async (values) => {
      const outcome = await host.submitConsent(values);
      if (!outcome.ok) {
        setReceipt(undefined);
        setSubmitError(`${outcome.code}: ${outcome.detail}`);
        return;
      }
      setReceipt(outcome.receiptId);
    });
  };

  return (
    <HostActionsContext.Provider value={actions}>
      <RenderedForm fields={CLIENT_SCHEMA.fields} translate={translate} locale="en" />
      <output data-testid="verdict">{summary.verdict}</output>
      <output data-testid="blocker-kinds">
        {summary.blockers.map((blocker) => blocker.kind).join(',')}
      </output>
      {submitError === undefined ? null : (
        <p role="alert" data-testid="submit-error">
          {submitError}
        </p>
      )}
      {receipt === undefined ? null : (
        <p role="status" data-testid="submit-receipt">
          {`Submitted ${receipt}`}
        </p>
      )}
      <button type="button" onClick={handleSubmitClick} disabled={summary.isSubmitting}>
        Submit request
      </button>
    </HostActionsContext.Provider>
  );
}

function mountPublicConsent(
  host: ReturnType<typeof createAnonymousConsentHost>,
  overlay: AccessOverlay = ANONYMOUS_OVERLAY,
): MountedHandle {
  let current: FormHandle | undefined;
  const onForm = (form: FormHandle): void => {
    current = form;
  };
  render(
    <FormProvider
      compiled={CLIENT_SCHEMA}
      initialValues={{}}
      overlay={overlay}
      idPrefix={ID_PREFIX}
      idFactory={seededIdFactory(ID_PREFIX)}
      showErrors="submit"
      env={{ recordDate: RECORD_DATE }}
    >
      <PublicConsentSurface host={host} onForm={onForm} />
    </FormProvider>,
  );
  return {
    getForm: () => {
      if (current === undefined) throw new Error('expected mounted FormHandle');
      return current;
    },
  };
}

function enter(element: HTMLElement, text: string): void {
  fireEvent.change(element, { target: { value: text } });
  fireEvent.blur(element);
}

describe('public anonymous consent form journey', () => {
  const signButtonLabel = formCopy('en').captureSignature('Consent signature');

  it('withholds staff fields under the anonymous overlay and renders in-document consent wording', () => {
    const host = createAnonymousConsentHost();
    const handle = mountPublicConsent(host);

    // Public fields and the in-document consent statement render through RenderedForm.
    expect(screen.getByLabelText(/^Full name/)).toBeTruthy();
    expect(screen.getByLabelText(/^Email address/)).toBeTruthy();
    expect(screen.getByLabelText(/^I have read and agree to the consent statement/)).toBeTruthy();
    expect(screen.getByRole('button', { name: signButtonLabel })).toBeTruthy();
    expect(
      screen.getByText(
        'By signing below, you confirm the contact details above and authorise review of this request.',
      ),
    ).toBeTruthy();

    // Staff-only fields and their empty section stay completely withheld from the DOM.
    expect(screen.queryByLabelText(/^Internal queue/)).toBeNull();
    expect(screen.queryByLabelText(/^Internal triage notes/)).toBeNull();
    expect(screen.queryByText('Internal triage')).toBeNull();
    expect(document.querySelector('[data-binding="f_internal_queue"]')).toBeNull();
    expect(document.querySelector('[data-binding="f_internal_notes"]')).toBeNull();

    const form = handle.getForm();

    // The session's resolved access keeps internal fields hidden and refuses writes to them.
    expect(form.getField('f_internal_queue').access).toBe('hidden');
    expect(form.getField('f_internal_notes').access).toBe('hidden');
    const staffWrite = form.setValue('f_internal_queue', 'override_queue');
    expect(staffWrite.outcome).toBe('refused');
    if (staffWrite.outcome === 'refused') {
      expect(staffWrite.code).toBe('ACCESS_DENIED');
    }

    // A direct user write to a signature_ref is also refused ([ACCESS-1.2.4]).
    const forgedSignatureWrite = form.setValue('f_consent_signature', {
      id: 'sig_forged',
      mediaRefId: 'media_forged',
      signerRole: 'RESPONDENT',
      signedAt: SIGNED_AT,
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_contact_name' }],
      dataHash: '0000000000000000000000000000000000000000000000000000000000000000',
      status: 'SIGNED',
    });
    expect(forgedSignatureWrite.outcome).toBe('refused');
    if (forgedSignatureWrite.outcome === 'refused') {
      expect(forgedSignatureWrite.code).toBe('ACCESS_DENIED');
    }
  });

  it('refuses signature capture when any covered target is absent instead of narrowing covers', async () => {
    const host = createAnonymousConsentHost();
    mountPublicConsent(host);

    enter(screen.getByLabelText(/^Full name/), 'Robin Patel');
    fireEvent.click(screen.getByRole('button', { name: signButtonLabel }));

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('f_contact_email');
    });
    expect(host.captures).toHaveLength(0);
    expect(host.refusals).toEqual([
      {
        fieldId: 'f_contact_email',
        detail: 'Covered target f_contact_email is absent; complete it before signing.',
      },
    ]);
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');

    // Filling email still leaves the covered consent checkbox absent: capture must still refuse.
    enter(screen.getByLabelText(/^Email address/), 'robin.patel@example.org');
    fireEvent.click(screen.getByRole('button', { name: signButtonLabel }));

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('f_consent_accepted');
    });
    expect(host.captures).toHaveLength(0);
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');

    // Attempting to submit while unsigned stays blocked and never posts to the server.
    fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));
    expect(host.submittedPayloads).toHaveLength(0);
    expect(host.accepted).toHaveLength(0);
  });

  it('captures consent with covered targets present, submits PASS/SUBMIT, and verifies against retained catalogue', async () => {
    const host = createAnonymousConsentHost();
    mountPublicConsent(host);

    enter(screen.getByLabelText(/^Full name/), 'Taylor Nguyen');
    enter(screen.getByLabelText(/^Email address/), 'taylor.nguyen@example.org');
    fireEvent.click(screen.getByLabelText(/^I have read and agree to the consent statement/));

    // Before signing, the required consent signature still blocks submission.
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');

    fireEvent.click(screen.getByRole('button', { name: signButtonLabel }));

    await waitFor(() => {
      expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    });
    expect(screen.getByTestId('blocker-kinds').textContent).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(host.captures).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));

    await waitFor(() => {
      expect(screen.getByTestId('submit-receipt').textContent).toBe('Submitted consent_1');
    });
    expect(screen.queryByTestId('submit-error')).toBeNull();

    // Writable projection carries only the anonymous fields and never internal staff fields.
    expect(host.submittedPayloads).toHaveLength(1);
    const sent = host.submittedPayloads[0];
    if (sent === undefined) throw new Error('expected submitted payload');
    expect(Object.keys(sent).sort()).toEqual([
      'f_consent_accepted',
      'f_consent_signature',
      'f_contact_email',
      'f_contact_name',
    ]);
    expect(Object.hasOwn(sent, 'f_internal_queue')).toBe(false);
    expect(Object.hasOwn(sent, 'f_internal_notes')).toBe(false);

    // Server evaluation accepted with PASS / SUBMIT.
    expect(host.accepted).toHaveLength(1);
    const stored = host.accepted[0];
    if (stored === undefined) throw new Error('expected accepted submission');
    expect(stored.reportStatus).toBe('PASS');
    expect(stored.readinessVerdict).toBe('SUBMIT');
    expect(stored.behaviorHash).toBe(artifactBehaviour(SERVER_SCHEMA).behaviorHash);

    // Archival verification succeeds when the published version is retained in SchemaCatalogue
    // and fails closed as `unverifiable` when the retained artifact is missing.
    const retainedCatalogue = new Map<number, CompiledSchema>([
      [SERVER_SCHEMA.schemaVersion, SERVER_SCHEMA],
    ]);
    const verified = verifySignature(
      retainedCatalogue,
      {
        values: {
          f_contact_name: 'Taylor Nguyen',
          f_contact_email: 'taylor.nguyen@example.org',
          f_consent_accepted: true,
        },
        overlay: ANONYMOUS_OVERLAY,
      },
      'f_consent_signature',
      stored.signature,
    );
    expect(verified).toEqual({ kind: 'verified', dataHash: stored.signature.dataHash });

    const missingCatalogue = new Map<number, CompiledSchema>();
    const unverifiable = verifySignature(
      missingCatalogue,
      {
        values: {
          f_contact_name: 'Taylor Nguyen',
          f_contact_email: 'taylor.nguyen@example.org',
          f_consent_accepted: true,
        },
        overlay: ANONYMOUS_OVERLAY,
      },
      'f_consent_signature',
      stored.signature,
    );
    expect(unverifiable.kind).toBe('unverifiable');
  });

  it('invalidates the signature on post-sign edit and refuses tampered internal writes on the server', async () => {
    const host = createAnonymousConsentHost();
    mountPublicConsent(host);

    enter(screen.getByLabelText(/^Full name/), 'Casey Morgan');
    enter(screen.getByLabelText(/^Email address/), 'casey.morgan@example.org');
    fireEvent.click(screen.getByLabelText(/^I have read and agree to the consent statement/));
    fireEvent.click(screen.getByRole('button', { name: signButtonLabel }));

    await waitFor(() => {
      expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    });

    const capture = host.captures[0];
    if (capture === undefined) throw new Error('expected captured signature');

    // Editing a covered field after signing breaks the digest rule and moves verdict to BLOCKED.
    enter(screen.getByLabelText(/^Email address/), 'changed.after.sign@example.org');
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');

    const signedBlob: WireRecord = {
      id: 'sig_public_1',
      mediaRefId: 'media_sig_1',
      signerRole: 'RESPONDENT',
      signedAt: SIGNED_AT,
      schemaVersion: capture.signature.schemaVersion,
      coveredTargets: capture.signature.coveredTargets.map(
        (target): WireRecord => ({
          fieldId: target.fieldId,
        }),
      ),
      dataHash: capture.signature.dataHash,
      status: 'SIGNED',
    };

    // Server refuses an anonymous body that attempts to inject a hidden staff field.
    const entries = anonymousEntriesFor(SERVER_SCHEMA, ANONYMOUS_OVERLAY);
    const staffInjection = evaluateSubmission(
      SERVER_SCHEMA,
      {
        values: {
          f_contact_name: 'Casey Morgan',
          f_contact_email: 'casey.morgan@example.org',
          f_consent_accepted: true,
          f_consent_signature: signedBlob,
          f_internal_notes: 'injected by anonymous caller',
        },
      },
      { tier: 'server', accessVersion: ANONYMOUS_OVERLAY.accessVersion, recordDate: RECORD_DATE },
      { heldValues: SERVER_HELD_VALUES },
      { kind: 'access', entries, signatures: host.captures },
    );
    expect(staffInjection.outcome).toBe('refused');
    if (staffInjection.outcome === 'refused') {
      expect(staffInjection.refusal.code).toBe('ACCESS_DENIED');
      expect(staffInjection.refusal.path).toBe('$.values.f_internal_notes');
    }

    // Server also refuses a submission whose covered field changed after signing.
    const tamperedValue = evaluateSubmission(
      SERVER_SCHEMA,
      {
        values: {
          f_contact_name: 'Casey Morgan',
          f_contact_email: 'changed.after.sign@example.org',
          f_consent_accepted: true,
          f_consent_signature: signedBlob,
        },
      },
      { tier: 'server', accessVersion: ANONYMOUS_OVERLAY.accessVersion, recordDate: RECORD_DATE },
      { heldValues: SERVER_HELD_VALUES },
      { kind: 'access', entries, signatures: host.captures },
    );
    expect(tamperedValue.outcome).toBe('refused');
    if (tamperedValue.outcome === 'refused') {
      expect(tamperedValue.refusal.path).toBe('$.values.f_consent_signature');
      expect(tamperedValue.refusal.cause?.kind).toBe('signature');
    }
  });
});

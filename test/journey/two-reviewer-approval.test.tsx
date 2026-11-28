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
  canonicalizeRestricted,
  describeFormState,
  evaluateSubmission,
  projectAccessEntries,
  resolveOverlay,
  sha256Hex,
  signatureBinding,
  toWireValue,
  utf8BytesOf,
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
  EvaluationReport,
  MoneyValue,
  StoredSignature,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { readSealedReport, verifyArtifactHash } from '@azx-pbc/axiom-runtime/cache';
import { HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { HostActions } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * End-to-end proof of the two-reviewer approval loop through the published doors:
 * one pinned review-and-approve artifact evaluated as ordinary independent submissions on Axiom,
 * while quorum counting, artifact pin verification, and duplicate-reviewer refusal live strictly
 * in the host harness (Axiom adds no workflow or quorum gate).
 */

const ID_PREFIX = 'two-reviewer';
const RECORD_DATE = '2026-08-10';
const SIGNED_AT = '2026-08-10T16:45:00.000Z';

const MESSAGES: Readonly<Record<string, { readonly en: string }>> = {
  'form.title': { en: 'Application review and approval' },
  'layout.case': { en: 'Case summary' },
  'layout.decision': { en: 'Reviewer decision' },
  'layout.attestation': { en: 'Reviewer attestation' },
  'field.case_reference': { en: 'Case reference' },
  'field.requested_amount': { en: 'Requested amount' },
  'field.reviewer_id': { en: 'Reviewer identifier' },
  'field.decision': { en: 'Review decision' },
  'field.review_notes': { en: 'Review rationale' },
  'field.attestation_confirmed': { en: 'I confirm this review reflects my independent evaluation' },
  'field.reviewer_signature': { en: 'Reviewer attestation signature' },
  'option.decision.approve': { en: 'Approve' },
  'option.decision.reject': { en: 'Reject' },
  'option.decision.return': { en: 'Return for revision' },
  'attestation.heading': { en: 'Independent review attestation' },
  'attestation.statement': {
    en: 'By signing below, I attest that I have independently reviewed the case summary and stand by the recorded decision and rationale.',
  },
  'validate.decision_required': { en: 'Choose a review decision.' },
  'validate.notes_required': { en: 'Enter a review rationale.' },
  'validate.notes_min': { en: 'Enter at least 5 characters for the review rationale.' },
  'validate.attestation_required': { en: 'Confirm your independent review attestation.' },
  'validate.attestation_must_agree': {
    en: 'You must confirm the independent review attestation before signing.',
  },
  'validate.signature_required': { en: 'Capture an attestation signature before submitting.' },
  'validate.signature_invalid': {
    en: 'The attestation signature does not match the current review answers.',
  },
  'gate.review': { en: 'The review submission is not ready.' },
  'gate.attestation': { en: 'The review decision, attestation, and signature must be valid.' },
};

function translate(key: string): string {
  return MESSAGES[key]?.en ?? key;
}

const APPROVAL_REVIEW_DOCUMENT = {
  schemaId: 's_approval_review',
  schemaVersion: 1,
  exprVersion: 1,
  titleKey: 'form.title',
  locales: ['en'],
  defaultLocale: 'en',
  primaryGateId: 'r_review_gate',
  fields: [
    {
      fieldId: 'f_case_reference',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.case_reference',
      required: true,
    },
    {
      fieldId: 'f_requested_amount',
      primitive: 'money',
      control: 'money',
      currency: 'USD',
      scale: 2,
      labelKey: 'field.requested_amount',
      required: true,
    },
    {
      fieldId: 'f_reviewer_id',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.reviewer_id',
      required: true,
    },
    {
      fieldId: 'f_decision',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.decision',
      required: true,
      requiredMessageKey: 'validate.decision_required',
      options: [
        { code: 'approve', labelKey: 'option.decision.approve' },
        { code: 'reject', labelKey: 'option.decision.reject' },
        { code: 'return_for_revision', labelKey: 'option.decision.return' },
      ],
    },
    {
      fieldId: 'f_review_notes',
      primitive: 'string',
      control: 'textarea',
      labelKey: 'field.review_notes',
      required: true,
      requiredMessageKey: 'validate.notes_required',
      minLength: 5,
      minLengthMessageKey: 'validate.notes_min',
    },
    {
      fieldId: 'f_attestation_confirmed',
      primitive: 'boolean',
      control: 'checkbox',
      labelKey: 'field.attestation_confirmed',
      required: true,
      requiredMessageKey: 'validate.attestation_required',
    },
    {
      fieldId: 'f_reviewer_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'field.reviewer_signature',
      required: true,
      requiredMessageKey: 'validate.signature_required',
      covers: [
        'f_case_reference',
        'f_requested_amount',
        'f_reviewer_id',
        'f_decision',
        'f_review_notes',
        'f_attestation_confirmed',
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_attestation_confirmed',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_attestation_confirmed',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.attestation_must_agree',
      expr: 'f_attestation_confirmed == true',
    },
    {
      ruleId: 'r_reviewer_signature',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_reviewer_signature',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.signature_invalid',
      expr: 'digest([f_case_reference, f_requested_amount, f_reviewer_id, f_decision, f_review_notes, f_attestation_confirmed], context.schema_version) == f_reviewer_signature.dataHash',
    },
    {
      ruleId: 'r_review_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'gate.review',
      expr: 'true',
      gate: {
        hard: true,
        items: [
          {
            itemId: 'g_attestation',
            messageKey: 'gate.attestation',
            expr: 'rule_ok("r_attestation_confirmed") and rule_ok("r_reviewer_signature")',
          },
        ],
      },
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.case',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_case_reference', colSpan: 1 },
        { kind: 'field', fieldId: 'f_requested_amount', colSpan: 1 },
        { kind: 'field', fieldId: 'f_reviewer_id', colSpan: 1 },
      ],
    },
    {
      kind: 'section',
      titleKey: 'layout.decision',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_decision', colSpan: 1 },
        { kind: 'field', fieldId: 'f_review_notes', colSpan: 1 },
      ],
    },
    {
      kind: 'section',
      titleKey: 'layout.attestation',
      columns: 1,
      children: [
        {
          kind: 'callout',
          tone: 'info',
          titleKey: 'attestation.heading',
          textKey: 'attestation.statement',
        },
        { kind: 'field', fieldId: 'f_attestation_confirmed', colSpan: 1 },
        { kind: 'field', fieldId: 'f_reviewer_signature', colSpan: 1 },
      ],
    },
  ],
  messages: MESSAGES,
};

function compileReviewArtifact(target: 'client' | 'server'): CompiledSchema {
  const result = compile(JSON.stringify(APPROVAL_REVIEW_DOCUMENT), { target });
  if (!result.ok) {
    throw new Error(
      `approval review failed to compile (${target}): ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

const CLIENT_SCHEMA = compileReviewArtifact('client');
const SERVER_SCHEMA = compileReviewArtifact('server');
const PINNED_BEHAVIOR_HASH = artifactBehaviour(SERVER_SCHEMA).behaviorHash;
const PINNED_SCHEMA_VERSION = SERVER_SCHEMA.schemaVersion;

/**
 * Reviewer access overlay: case summary and authenticated reviewer identity are `read_only`
 * (stamped by the host via `heldValues`), while decision, rationale, attestation, and
 * signature capture are `read_write`.
 */
const REVIEWER_OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'hidden',
  rules: [
    { kind: 'exact', match: 'f_case_reference', access: 'read_only' },
    { kind: 'exact', match: 'f_requested_amount', access: 'read_only' },
    { kind: 'exact', match: 'f_reviewer_id', access: 'read_only' },
    { kind: 'exact', match: 'f_decision', access: 'read_write' },
    { kind: 'exact', match: 'f_review_notes', access: 'read_write' },
    { kind: 'exact', match: 'f_attestation_confirmed', access: 'read_write' },
    { kind: 'exact', match: 'f_reviewer_signature', access: 'read_write' },
  ],
};

function reviewerEntriesFor(compiled: CompiledSchema): readonly AccessEntry[] {
  const resolved = resolveOverlay(compiled.fields, REVIEWER_OVERLAY);
  const refs = compiled.fields.map((field) => ({ fieldId: field.fieldId }));
  return projectAccessEntries(resolved, refs, new Set());
}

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

type ReviewDecision = 'approve' | 'reject' | 'return_for_revision';

function isReviewDecision(value: unknown): value is ReviewDecision {
  return value === 'approve' || value === 'reject' || value === 'return_for_revision';
}

interface CaseContext {
  readonly caseReference: string;
  readonly requestedAmount: MoneyValue;
}

interface RecordedReview {
  readonly reviewerId: string;
  readonly decision: ReviewDecision;
  readonly notes: string;
  readonly report: EvaluationReport;
  readonly signature: StoredSignature;
}

type CaseQuorumStatus =
  | { readonly kind: 'pending'; readonly approvals: number; readonly required: number }
  | { readonly kind: 'approved'; readonly approvals: number; readonly required: number }
  | { readonly kind: 'rejected'; readonly rejectedBy: string }
  | { readonly kind: 'revision_requested'; readonly requestedBy: string };

type SignerOutcome =
  | { readonly ok: true; readonly signature: WireRecord; readonly capture: CapturedSignature }
  | { readonly ok: false; readonly fieldId: string; readonly detail: string };

type LedgerSubmitOutcome =
  | {
      readonly ok: true;
      readonly review: RecordedReview;
      readonly quorum: CaseQuorumStatus;
    }
  | {
      readonly ok: false;
      readonly code:
        | 'DUPLICATE_REVIEWER'
        | 'ARTIFACT_PIN_MISMATCH'
        | 'AXIOM_REFUSED'
        | 'AXIOM_BLOCKED'
        | 'SEAL_INVALID'
        | 'SIGNATURE_UNVERIFIED';
      readonly detail: string;
      /** Present when Axiom itself evaluated and sealed the submission before host policy rejected it. */
      readonly evaluatedReport?: EvaluationReport;
    };

/**
 * Host-owned approval ledger.
 *
 * All quorum counting, duplicate-reviewer enforcement, and artifact pin checks live here.
 * Axiom receives each reviewer submission as an ordinary single-record evaluation with no
 * workflow or quorum gate.
 */
function createApprovalLedger(requiredApprovals = 2): {
  readonly retainedCatalogue: ReadonlyMap<number, CompiledSchema>;
  readonly reviewsFor: (caseReference: string) => readonly RecordedReview[];
  readonly quorumFor: (caseReference: string) => CaseQuorumStatus;
  readonly captureAttestation: (
    caseContext: CaseContext,
    reviewerId: string,
    fieldId: string,
    formValues: Readonly<Record<string, WireValue>>,
  ) => Promise<SignerOutcome>;
  readonly submitReview: (params: {
    readonly caseContext: CaseContext;
    readonly reviewerId: string;
    readonly bodyValues: Readonly<Record<string, unknown>>;
    readonly artifact?: CompiledSchema;
  }) => Promise<LedgerSubmitOutcome>;
} {
  const retainedCatalogue = new Map<number, CompiledSchema>([
    [SERVER_SCHEMA.schemaVersion, SERVER_SCHEMA],
  ]);
  const reviewsByCase = new Map<string, RecordedReview[]>();
  const latestCaptureBySession = new Map<string, CapturedSignature>();
  let sequence = 0;

  const sessionKey = (caseReference: string, reviewerId: string): string =>
    `${caseReference}::${reviewerId}`;

  const heldValuesFor = (
    caseContext: CaseContext,
    reviewerId: string,
  ): Readonly<Record<string, WireValue>> => ({
    f_case_reference: caseContext.caseReference,
    f_requested_amount: caseContext.requestedAmount,
    f_reviewer_id: reviewerId,
  });

  const reviewsFor = (caseReference: string): readonly RecordedReview[] =>
    reviewsByCase.get(caseReference) ?? [];

  const quorumFor = (caseReference: string): CaseQuorumStatus => {
    const recorded = reviewsFor(caseReference);
    const rejection = recorded.find((entry) => entry.decision === 'reject');
    if (rejection !== undefined) {
      return { kind: 'rejected', rejectedBy: rejection.reviewerId };
    }
    const revision = recorded.find((entry) => entry.decision === 'return_for_revision');
    if (revision !== undefined) {
      return { kind: 'revision_requested', requestedBy: revision.reviewerId };
    }
    const approvals = recorded.filter((entry) => entry.decision === 'approve').length;
    return approvals >= requiredApprovals
      ? { kind: 'approved', approvals, required: requiredApprovals }
      : { kind: 'pending', approvals, required: requiredApprovals };
  };

  const captureAttestation = async (
    caseContext: CaseContext,
    reviewerId: string,
    fieldId: string,
    formValues: Readonly<Record<string, WireValue>>,
  ): Promise<SignerOutcome> => {
    const declaration = findField(SERVER_SCHEMA.fields, fieldId);
    if (declaration?.covers === undefined || declaration.covers.length === 0) {
      return { ok: false, fieldId, detail: `${fieldId} declares no signature coverage` };
    }

    const mergedValues: Readonly<Record<string, WireValue>> = {
      ...formValues,
      ...heldValuesFor(caseContext, reviewerId),
    };
    const resolved = resolveOverlay(SERVER_SCHEMA.fields, REVIEWER_OVERLAY);
    const state = describeFormState(
      SERVER_SCHEMA,
      { values: mergedValues, overlay: REVIEWER_OVERLAY },
      { tier: 'server', recordDate: RECORD_DATE },
    );
    const byField = new Map(state.fields.map((entry) => [entry.fieldId, entry]));

    const covered: CoveredValue[] = [];
    for (const targetId of declaration.covers) {
      const access = accessFor(resolved, { fieldId: targetId }, new Set());
      if (access !== 'read_write' && access !== 'read_only') {
        return { ok: false, fieldId: targetId, detail: `Covered target ${targetId} is withheld.` };
      }
      const fieldState = byField.get(targetId);
      if (fieldState !== undefined && !fieldState.visible) {
        return { ok: false, fieldId: targetId, detail: `Covered target ${targetId} is hidden.` };
      }
      const value = mergedValues[targetId];
      if (value === undefined || value === null) {
        return {
          ok: false,
          fieldId: targetId,
          detail: `Covered target ${targetId} is absent; complete it before signing.`,
        };
      }
      covered.push({ target: { fieldId: targetId }, value });
    }

    sequence += 1;
    const coveredTargets = covered.map((entry) => entry.target);
    const wireCoveredTargets: readonly WireRecord[] = covered.map((entry) => ({
      fieldId: entry.target.fieldId,
    }));
    const dataHash = signatureBinding(covered, PINNED_SCHEMA_VERSION);
    const capture: CapturedSignature = {
      ref: { fieldId },
      signature: { coveredTargets, schemaVersion: PINNED_SCHEMA_VERSION, dataHash },
    };
    latestCaptureBySession.set(sessionKey(caseContext.caseReference, reviewerId), capture);

    return {
      ok: true,
      capture,
      signature: {
        id: `sig_review_${reviewerId}_${String(sequence)}`,
        mediaRefId: `media_review_${reviewerId}_${String(sequence)}`,
        signerRole: 'REVIEWER',
        signedAt: SIGNED_AT,
        schemaVersion: PINNED_SCHEMA_VERSION,
        coveredTargets: wireCoveredTargets,
        dataHash,
        status: 'SIGNED',
      },
    };
  };

  const submitReview = async ({
    caseContext,
    reviewerId,
    bodyValues,
    artifact = SERVER_SCHEMA,
  }: {
    readonly caseContext: CaseContext;
    readonly reviewerId: string;
    readonly bodyValues: Readonly<Record<string, unknown>>;
    readonly artifact?: CompiledSchema;
  }): Promise<LedgerSubmitOutcome> => {
    // Host pin check: every review in a loop must bind to the same pinned schemaVersion & behaviorHash.
    const candidateBehaviorHash = artifactBehaviour(artifact).behaviorHash;
    if (
      artifact.schemaVersion !== PINNED_SCHEMA_VERSION ||
      candidateBehaviorHash !== PINNED_BEHAVIOR_HASH
    ) {
      return {
        ok: false,
        code: 'ARTIFACT_PIN_MISMATCH',
        detail: `Expected version ${String(PINNED_SCHEMA_VERSION)} / ${PINNED_BEHAVIOR_HASH}, got ${String(artifact.schemaVersion)} / ${candidateBehaviorHash}`,
      };
    }

    const capture = latestCaptureBySession.get(sessionKey(caseContext.caseReference, reviewerId));
    const entries = reviewerEntriesFor(artifact);
    const heldValues = heldValuesFor(caseContext, reviewerId);

    // Ordinary single-record Axiom submission evaluation (zero quorum/workflow state in Axiom).
    const evaluation = evaluateSubmission(
      artifact,
      { values: bodyValues },
      { tier: 'server', accessVersion: REVIEWER_OVERLAY.accessVersion, recordDate: RECORD_DATE },
      { heldValues },
      { kind: 'access', entries, signatures: capture === undefined ? [] : [capture] },
    );

    if (evaluation.outcome === 'refused') {
      return {
        ok: false,
        code: 'AXIOM_REFUSED',
        detail: `${evaluation.refusal.code} ${evaluation.refusal.path}: ${evaluation.refusal.detail}`,
      };
    }

    if (evaluation.report.status !== 'PASS' || evaluation.readiness.verdict !== 'SUBMIT') {
      return {
        ok: false,
        code: 'AXIOM_BLOCKED',
        detail: `Axiom evaluated ${evaluation.report.status} / ${evaluation.readiness.verdict}`,
        evaluatedReport: evaluation.report,
      };
    }

    // Verify the report's cryptographic seal through the published persistence door.
    const sealed = readSealedReport(JSON.parse(JSON.stringify(evaluation.report)));
    if (!sealed.ok) {
      return {
        ok: false,
        code: 'SEAL_INVALID',
        detail: sealed.refusal.detail,
      };
    }

    if (capture === undefined) {
      return {
        ok: false,
        code: 'SIGNATURE_UNVERIFIED',
        detail: 'No reviewer capture recorded for this session',
      };
    }

    // Verify the stored attestation signature against the retained SchemaCatalogue.
    const mergedForVerification: Readonly<Record<string, unknown>> = {
      ...bodyValues,
      ...heldValues,
    };
    const verified = verifySignature(
      retainedCatalogue,
      { values: mergedForVerification, overlay: REVIEWER_OVERLAY },
      'f_reviewer_signature',
      capture.signature,
    );
    if (verified.kind !== 'verified') {
      return {
        ok: false,
        code: 'SIGNATURE_UNVERIFIED',
        detail: `Signature verification returned ${verified.kind}`,
      };
    }

    // Host-owned duplicate-reviewer refusal: evaluated AFTER proving Axiom itself seals cleanly.
    const existing = reviewsByCase.get(caseContext.caseReference) ?? [];
    if (existing.some((entry) => entry.reviewerId === reviewerId)) {
      return {
        ok: false,
        code: 'DUPLICATE_REVIEWER',
        detail: `Reviewer ${reviewerId} already submitted a review for ${caseContext.caseReference}.`,
        evaluatedReport: sealed.report,
      };
    }

    const decision = bodyValues['f_decision'];
    const notes = bodyValues['f_review_notes'];
    if (!isReviewDecision(decision) || typeof notes !== 'string') {
      return {
        ok: false,
        code: 'AXIOM_BLOCKED',
        detail: 'Missing decision or review notes in accepted submission',
      };
    }

    const review: RecordedReview = {
      reviewerId,
      decision,
      notes,
      report: sealed.report,
      signature: capture.signature,
    };
    reviewsByCase.set(caseContext.caseReference, [...existing, review]);

    return {
      ok: true,
      review,
      quorum: quorumFor(caseContext.caseReference),
    };
  };

  return {
    retainedCatalogue,
    reviewsFor,
    quorumFor,
    captureAttestation,
    submitReview,
  };
}

function ReviewerSurface({
  ledger,
  caseContext,
  reviewerId,
  onForm,
}: {
  readonly ledger: ReturnType<typeof createApprovalLedger>;
  readonly caseContext: CaseContext;
  readonly reviewerId: string;
  readonly onForm: (form: FormHandle) => void;
}): ReactElement {
  const form = useForm();
  const summary = useFormState();
  useEffect(() => {
    onForm(form);
  }, [form, onForm]);

  const [submitError, setSubmitError] = useState<string | undefined>(undefined);
  const [statusText, setStatusText] = useState<string | undefined>(undefined);

  const actions = useMemo<HostActions>(
    () => ({
      captureSignature: async (fieldId) => {
        const declaration = findField(CLIENT_SCHEMA.fields, fieldId);
        if (declaration === undefined) return `Unknown signature field ${fieldId}.`;
        const outcome = await ledger.captureAttestation(
          caseContext,
          reviewerId,
          fieldId,
          form.getValues(),
        );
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
    [caseContext, form, ledger, reviewerId],
  );

  const handleSubmit = (): void => {
    setSubmitError(undefined);
    void form.handleSubmit(async (values) => {
      const outcome = await ledger.submitReview({
        caseContext,
        reviewerId,
        bodyValues: values,
      });
      if (!outcome.ok) {
        setStatusText(undefined);
        setSubmitError(`${outcome.code}: ${outcome.detail}`);
        return;
      }
      const q = outcome.quorum;
      const summaryLine =
        q.kind === 'approved' || q.kind === 'pending'
          ? `${q.kind} (${String(q.approvals)}/${String(q.required)})`
          : q.kind;
      setStatusText(`Recorded ${reviewerId}: ${summaryLine}`);
    });
  };

  return (
    <HostActionsContext.Provider value={actions}>
      <RenderedForm fields={CLIENT_SCHEMA.fields} translate={translate} locale="en" />
      <output data-testid="verdict">{summary.verdict}</output>
      {submitError === undefined ? null : (
        <p role="alert" data-testid="submit-error">
          {submitError}
        </p>
      )}
      {statusText === undefined ? null : (
        <p role="status" data-testid="submit-status">
          {statusText}
        </p>
      )}
      <button type="button" onClick={handleSubmit} disabled={summary.isSubmitting}>
        Submit review
      </button>
    </HostActionsContext.Provider>
  );
}

function mountReviewerSession(
  ledger: ReturnType<typeof createApprovalLedger>,
  caseContext: CaseContext,
  reviewerId: string,
): { readonly getForm: () => FormHandle; readonly unmount: () => void } {
  let current: FormHandle | undefined;
  const onForm = (form: FormHandle): void => {
    current = form;
  };
  const view = render(
    <FormProvider
      compiled={CLIENT_SCHEMA}
      initialValues={{
        f_case_reference: caseContext.caseReference,
        f_requested_amount: caseContext.requestedAmount,
        f_reviewer_id: reviewerId,
      }}
      overlay={REVIEWER_OVERLAY}
      idPrefix={`${ID_PREFIX}-${reviewerId}`}
      idFactory={seededIdFactory(`${ID_PREFIX}-${reviewerId}`)}
      showErrors="submit"
      env={{ recordDate: RECORD_DATE }}
    >
      <ReviewerSurface
        ledger={ledger}
        caseContext={caseContext}
        reviewerId={reviewerId}
        onForm={onForm}
      />
    </FormProvider>,
  );
  return {
    getForm: () => {
      if (current === undefined) throw new Error('expected mounted FormHandle');
      return current;
    },
    unmount: view.unmount,
  };
}

function enter(element: HTMLElement, text: string): void {
  fireEvent.change(element, { target: { value: text } });
  fireEvent.blur(element);
}

describe('two-reviewer approval loop against one pinned artifact', () => {
  const signButtonLabel = formCopy('en').captureSignature('Reviewer attestation signature');

  it('compiles one review-and-approve artifact cleanly with stable behaviorHash and artifact hash', () => {
    const client = compile(JSON.stringify(APPROVAL_REVIEW_DOCUMENT), { target: 'client' });
    const server = compile(JSON.stringify(APPROVAL_REVIEW_DOCUMENT), { target: 'server' });

    expect(client.ok).toBe(true);
    expect(server.ok).toBe(true);
    if (!client.ok) throw new Error(JSON.stringify(client.diagnostics));
    if (!server.ok) throw new Error(JSON.stringify(server.diagnostics));

    expect(client.schema.schemaId).toBe('s_approval_review');
    expect(artifactBehaviour(client.schema).behaviorHash).toBe(PINNED_BEHAVIOR_HASH);
    expect(artifactBehaviour(server.schema).behaviorHash).toBe(PINNED_BEHAVIOR_HASH);

    const canonicalBytes = utf8BytesOf(canonicalizeRestricted(server.schema));
    const expectedHash = sha256Hex(canonicalizeRestricted(server.schema));
    expect(verifyArtifactHash({ bytes: canonicalBytes }, expectedHash)).toBe(true);
  });

  it('completes two distinct reviewer approvals pinned to one artifact and reaches host quorum', async () => {
    const ledger = createApprovalLedger(2);
    const caseContext: CaseContext = {
      caseReference: 'CASE-2026-001',
      requestedAmount: { minor: '125000', currency: 'USD', scale: 2 },
    };

    // Reviewer 1 session: exercise validation failures first, then complete and submit.
    const reviewerOne = mountReviewerSession(ledger, caseContext, 'rev_alice');

    // In-document attestation wording renders in the form.
    expect(
      screen.getByText(
        'By signing below, I attest that I have independently reviewed the case summary and stand by the recorded decision and rationale.',
      ),
    ).toBeTruthy();

    // Empty submit stays blocked and never reaches the host ledger.
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
    expect(ledger.reviewsFor(caseContext.caseReference)).toHaveLength(0);

    // Too-short rationale fails minLength validation.
    fireEvent.change(screen.getByLabelText(/^Review decision/), { target: { value: 'approve' } });
    enter(screen.getByLabelText(/^Review rationale/), 'ok');
    expect(screen.getByText('Enter at least 5 characters for the review rationale.')).toBeTruthy();

    // Signing before checking the attestation box fails closed without narrowing covers.
    enter(
      screen.getByLabelText(/^Review rationale/),
      'Verified household totals and documentation match the submitted record.',
    );
    fireEvent.click(screen.getByRole('button', { name: signButtonLabel }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('f_attestation_confirmed');
    });

    // Check attestation, capture signature, and submit Reviewer 1's approval.
    fireEvent.click(
      screen.getByLabelText(/^I confirm this review reflects my independent evaluation/),
    );
    fireEvent.click(screen.getByRole('button', { name: signButtonLabel }));
    await waitFor(() => {
      expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() => {
      expect(screen.getByTestId('submit-status').textContent).toBe(
        'Recorded rev_alice: pending (1/2)',
      );
    });
    expect(ledger.quorumFor(caseContext.caseReference)).toEqual({
      kind: 'pending',
      approvals: 1,
      required: 2,
    });
    reviewerOne.unmount();

    // Reviewer 2 session: independent reviewer against the exact same pinned artifact.
    const reviewerTwo = mountReviewerSession(ledger, caseContext, 'rev_bob');
    fireEvent.change(screen.getByLabelText(/^Review decision/), { target: { value: 'approve' } });
    enter(
      screen.getByLabelText(/^Review rationale/),
      'Independent audit confirmed eligibility, address, and income proof.',
    );
    fireEvent.click(
      screen.getByLabelText(/^I confirm this review reflects my independent evaluation/),
    );
    fireEvent.click(screen.getByRole('button', { name: signButtonLabel }));
    await waitFor(() => {
      expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() => {
      expect(screen.getByTestId('submit-status').textContent).toBe(
        'Recorded rev_bob: approved (2/2)',
      );
    });
    reviewerTwo.unmount();

    // Both independent submissions sealed cleanly on Axiom and pinned to one artifact.
    const reviews = ledger.reviewsFor(caseContext.caseReference);
    expect(reviews).toHaveLength(2);
    const first = reviews[0];
    const second = reviews[1];
    if (first === undefined || second === undefined) {
      throw new Error('expected two recorded reviews');
    }

    expect(first.reviewerId).toBe('rev_alice');
    expect(second.reviewerId).toBe('rev_bob');
    expect(first.report.status).toBe('PASS');
    expect(second.report.status).toBe('PASS');
    expect(first.report.schemaId).toBe('s_approval_review');
    expect(second.report.schemaId).toBe('s_approval_review');
    expect(first.report.schemaVersion).toBe(PINNED_SCHEMA_VERSION);
    expect(second.report.schemaVersion).toBe(PINNED_SCHEMA_VERSION);
    expect(first.report.behaviorHash).toBe(PINNED_BEHAVIOR_HASH);
    expect(second.report.behaviorHash).toBe(PINNED_BEHAVIOR_HASH);

    // Both sealed reports carry valid 64-hex seals and distinct reviewer attestation digests;
    // Reviewer 1's signature cannot verify against Reviewer 2's record.
    expect(first.report.reportHash).toMatch(/^[0-9a-f]{64}$/);
    expect(second.report.reportHash).toMatch(/^[0-9a-f]{64}$/);
    expect(readSealedReport(JSON.parse(JSON.stringify(first.report))).ok).toBe(true);
    expect(readSealedReport(JSON.parse(JSON.stringify(second.report))).ok).toBe(true);
    expect(first.signature.dataHash).not.toBe(second.signature.dataHash);

    const crossVerification = verifySignature(
      ledger.retainedCatalogue,
      {
        values: {
          f_case_reference: caseContext.caseReference,
          f_requested_amount: caseContext.requestedAmount,
          f_reviewer_id: second.reviewerId,
          f_decision: second.decision,
          f_review_notes: second.notes,
          f_attestation_confirmed: true,
        },
        overlay: REVIEWER_OVERLAY,
      },
      'f_reviewer_signature',
      first.signature,
    );
    expect(crossVerification.kind).toBe('tampered');

    expect(ledger.quorumFor(caseContext.caseReference)).toEqual({
      kind: 'approved',
      approvals: 2,
      required: 2,
    });
  });

  it('rejects duplicate reviewers in the host ledger while Axiom evaluates each submission independently', async () => {
    const ledger = createApprovalLedger(2);
    const caseContext: CaseContext = {
      caseReference: 'CASE-2026-002',
      requestedAmount: { minor: '90000', currency: 'USD', scale: 2 },
    };

    // First approval by rev_alice succeeds.
    const draftValues: Readonly<Record<string, WireValue>> = {
      f_decision: 'approve',
      f_review_notes: 'First independent approval check complete.',
      f_attestation_confirmed: true,
    };
    const firstSign = await ledger.captureAttestation(
      caseContext,
      'rev_alice',
      'f_reviewer_signature',
      draftValues,
    );
    expect(firstSign.ok).toBe(true);
    if (!firstSign.ok) throw new Error(firstSign.detail);

    const firstOutcome = await ledger.submitReview({
      caseContext,
      reviewerId: 'rev_alice',
      bodyValues: { ...draftValues, f_reviewer_signature: firstSign.signature },
    });
    expect(firstOutcome.ok).toBe(true);
    expect(ledger.quorumFor(caseContext.caseReference)).toEqual({
      kind: 'pending',
      approvals: 1,
      required: 2,
    });

    // Duplicate approval by rev_alice: Axiom evaluates and seals it cleanly (no engine quorum gate),
    // and the host ledger enforces DUPLICATE_REVIEWER so quorum stays pending at 1/2.
    const secondDraft: Readonly<Record<string, WireValue>> = {
      f_decision: 'approve',
      f_review_notes: 'Attempting a second approval from the same reviewer.',
      f_attestation_confirmed: true,
    };
    const duplicateSign = await ledger.captureAttestation(
      caseContext,
      'rev_alice',
      'f_reviewer_signature',
      secondDraft,
    );
    expect(duplicateSign.ok).toBe(true);
    if (!duplicateSign.ok) throw new Error(duplicateSign.detail);

    const duplicateOutcome = await ledger.submitReview({
      caseContext,
      reviewerId: 'rev_alice',
      bodyValues: { ...secondDraft, f_reviewer_signature: duplicateSign.signature },
    });
    expect(duplicateOutcome.ok).toBe(false);
    if (duplicateOutcome.ok) throw new Error('expected host duplicate-reviewer refusal');
    expect(duplicateOutcome.code).toBe('DUPLICATE_REVIEWER');
    // The attached report proves Axiom itself evaluated and sealed this second submission as PASS.
    expect(duplicateOutcome.evaluatedReport?.status).toBe('PASS');
    expect(duplicateOutcome.evaluatedReport?.behaviorHash).toBe(PINNED_BEHAVIOR_HASH);
    expect(ledger.reviewsFor(caseContext.caseReference)).toHaveLength(1);
    expect(ledger.quorumFor(caseContext.caseReference)).toEqual({
      kind: 'pending',
      approvals: 1,
      required: 2,
    });

    // A second distinct reviewer (rev_carol) completes quorum cleanly.
    const carolDraft: Readonly<Record<string, WireValue>> = {
      f_decision: 'approve',
      f_review_notes: 'Second reviewer confirms all documentation is complete.',
      f_attestation_confirmed: true,
    };
    const carolSign = await ledger.captureAttestation(
      caseContext,
      'rev_carol',
      'f_reviewer_signature',
      carolDraft,
    );
    expect(carolSign.ok).toBe(true);
    if (!carolSign.ok) throw new Error(carolSign.detail);

    const carolOutcome = await ledger.submitReview({
      caseContext,
      reviewerId: 'rev_carol',
      bodyValues: { ...carolDraft, f_reviewer_signature: carolSign.signature },
    });
    expect(carolOutcome.ok).toBe(true);
    expect(ledger.quorumFor(caseContext.caseReference)).toEqual({
      kind: 'approved',
      approvals: 2,
      required: 2,
    });
  });

  it('handles rejection decisions, refuses reviewer-id spoofing and post-sign tampering, and enforces artifact pinning', async () => {
    const ledger = createApprovalLedger(2);
    const caseContext: CaseContext = {
      caseReference: 'CASE-2026-003',
      requestedAmount: { minor: '250000', currency: 'USD', scale: 2 },
    };

    // Reviewer 1 approves; Reviewer 2 rejects. Both seal PASS on Axiom; host marks case rejected.
    const aliceDraft: Readonly<Record<string, WireValue>> = {
      f_decision: 'approve',
      f_review_notes: 'Initial review approved pending second reviewer check.',
      f_attestation_confirmed: true,
    };
    const aliceSign = await ledger.captureAttestation(
      caseContext,
      'rev_alice',
      'f_reviewer_signature',
      aliceDraft,
    );
    if (!aliceSign.ok) throw new Error(aliceSign.detail);
    expect(
      (
        await ledger.submitReview({
          caseContext,
          reviewerId: 'rev_alice',
          bodyValues: { ...aliceDraft, f_reviewer_signature: aliceSign.signature },
        })
      ).ok,
    ).toBe(true);

    const bobDraft: Readonly<Record<string, WireValue>> = {
      f_decision: 'reject',
      f_review_notes: 'Supporting proof did not match reported household totals.',
      f_attestation_confirmed: true,
    };
    const bobSign = await ledger.captureAttestation(
      caseContext,
      'rev_bob',
      'f_reviewer_signature',
      bobDraft,
    );
    if (!bobSign.ok) throw new Error(bobSign.detail);
    const bobOutcome = await ledger.submitReview({
      caseContext,
      reviewerId: 'rev_bob',
      bodyValues: { ...bobDraft, f_reviewer_signature: bobSign.signature },
    });
    expect(bobOutcome.ok).toBe(true);
    expect(ledger.quorumFor(caseContext.caseReference)).toEqual({
      kind: 'rejected',
      rejectedBy: 'rev_bob',
    });

    // Spoofing read-only f_reviewer_id in the request body is refused by Axiom with ACCESS_DENIED.
    const spoofAttempt = await ledger.submitReview({
      caseContext,
      reviewerId: 'rev_alice',
      bodyValues: {
        ...aliceDraft,
        f_reviewer_id: 'rev_bob',
        f_reviewer_signature: aliceSign.signature,
      },
    });
    expect(spoofAttempt.ok).toBe(false);
    if (!spoofAttempt.ok) {
      expect(spoofAttempt.code).toBe('AXIOM_REFUSED');
      expect(spoofAttempt.detail).toContain('ACCESS_DENIED');
      expect(spoofAttempt.detail).toContain('$.values.f_reviewer_id');
    }

    // Tampering with f_decision after signing is refused by Axiom's signature verification.
    const tamperAttempt = await ledger.submitReview({
      caseContext,
      reviewerId: 'rev_alice',
      bodyValues: {
        ...aliceDraft,
        f_decision: 'reject',
        f_reviewer_signature: aliceSign.signature,
      },
    });
    expect(tamperAttempt.ok).toBe(false);
    if (!tamperAttempt.ok) {
      expect(tamperAttempt.code).toBe('AXIOM_REFUSED');
      expect(tamperAttempt.detail).toContain('$.values.f_reviewer_signature');
    }

    // A differently versioned artifact is rejected by the host's pin check.
    const v2Compile = compile(JSON.stringify({ ...APPROVAL_REVIEW_DOCUMENT, schemaVersion: 2 }), {
      target: 'server',
    });
    if (!v2Compile.ok) throw new Error(JSON.stringify(v2Compile.diagnostics));
    const pinMismatch = await ledger.submitReview({
      caseContext,
      reviewerId: 'rev_dana',
      bodyValues: { ...aliceDraft, f_reviewer_signature: aliceSign.signature },
      artifact: v2Compile.schema,
    });
    expect(pinMismatch.ok).toBe(false);
    if (!pinMismatch.ok) {
      expect(pinMismatch.code).toBe('ARTIFACT_PIN_MISMATCH');
    }
  });
});

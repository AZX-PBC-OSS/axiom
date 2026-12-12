import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FormProvider,
  seededIdFactory,
  useForm,
  useFormState,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import {
  ErrorSummary,
  HostActionsContext,
  HostCopyContext,
  RenderedForm,
  hostCopy,
} from '@azx-pbc/axiom-native';
import {
  evaluateSubmission,
  isRecord,
  signatureBinding,
  verifySignature,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledMessageEntry,
  CompiledSchema,
  EngineOperation,
  ExprNode,
  FieldAccess,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import App from '../App';
import { createReferenceSigner } from '../src/signer';
import type { ReferenceSigner, SignatureCaptureOutcome } from '../src/signer';
import { pressEnabled } from './press-responder';

/**
 * Mounted end-to-end React Native proof-of-delivery suite.
 *
 * Collected automatically by `examples/mobile-rn-expo/vitest.config.mts` (`native/**\/*.test.tsx`)
 * against `react-native-web`. Exercises the full proof-of-delivery completion loop on the RN
 * renderer: filling controls, capturing a signature through the reference `captureSignature`
 * signer (computing `signatureBinding` and committing with `origin: 'system'`), verifying both
 * the signature binding and submission verdict (`SUBMIT` / `PASS`), and verifying fail-closed
 * refusal naming any absent, hidden, or unreadable covered target without mutating the record.
 */

const SIGNED_AT = '2026-10-14T15:30:00.000Z';

const TRUE_EXPR: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

function enMessages(
  entries: Readonly<Record<string, string>>,
): Readonly<Record<string, Readonly<Record<string, CompiledMessageEntry>>>> {
  return Object.fromEntries(
    Object.entries(entries).map(([key, text]) => [
      key,
      { en: { source: text, locale: 'en', nodes: [{ kind: 'content', value: text }] } },
    ]),
  );
}

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(cleanup);

const PROOF_OF_DELIVERY_ARTIFACT: CompiledSchema = {
  schemaId: 's_rn_proof_of_delivery',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_delivery_ref',
      primitive: 'string',
      control: 'text',
      labelKey: 'l.delivery_ref',
    },
    {
      fieldId: 'f_recipient_name',
      primitive: 'string',
      control: 'text',
      labelKey: 'l.recipient_name',
    },
    {
      fieldId: 'f_item_count',
      primitive: 'integer',
      control: 'integer',
      labelKey: 'l.item_count',
    },
    {
      fieldId: 'f_delivery_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'l.delivery_signature',
      covers: ['f_delivery_ref', 'f_recipient_name', 'f_item_count'],
    },
  ],
  rules: [
    {
      ruleId: 'r_delivery_ref_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_delivery_ref',
      evaluateOn: 'client',
      expr: TRUE_EXPR,
      messageKey: 'm.delivery_ref_required',
    },
    {
      ruleId: 'r_recipient_name_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_recipient_name',
      evaluateOn: 'client',
      expr: TRUE_EXPR,
      messageKey: 'm.recipient_name_required',
    },
    {
      ruleId: 'r_item_count_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_item_count',
      evaluateOn: 'client',
      expr: TRUE_EXPR,
      messageKey: 'm.item_count_required',
    },
    {
      ruleId: 'r_item_count_positive',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_item_count',
      severity: 'block',
      evaluateOn: 'client',
      expr: {
        kind: 'or',
        args: [
          { kind: 'call', op: 'empty', args: [{ kind: 'path', path: 'f_item_count' }] },
          {
            kind: 'compare',
            op: '>=',
            args: [
              { kind: 'path', path: 'f_item_count' },
              { kind: 'literal', domain: 'integer', value: 1 },
            ],
          },
        ],
      },
      messageKey: 'm.item_count_positive',
    },
    {
      ruleId: 'r_signature_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_delivery_signature',
      evaluateOn: 'client',
      expr: TRUE_EXPR,
      messageKey: 'm.signature_required',
    },
    {
      ruleId: 'r_signature_binding',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      expr: {
        kind: 'or',
        args: [
          { kind: 'call', op: 'empty', args: [{ kind: 'path', path: 'f_delivery_signature' }] },
          {
            kind: 'compare',
            op: '==',
            args: [
              {
                kind: 'call',
                op: 'digest',
                args: [
                  {
                    kind: 'list',
                    items: [
                      { kind: 'path', path: 'f_delivery_ref' },
                      { kind: 'path', path: 'f_recipient_name' },
                      { kind: 'path', path: 'f_item_count' },
                    ],
                  },
                  { kind: 'path', path: 'context.schema_version' },
                ],
              },
              { kind: 'path', path: 'f_delivery_signature.dataHash' },
            ],
          },
        ],
      },
      messageKey: 'm.signature_mismatch',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_delivery_ref', colSpan: 1 },
        { kind: 'field', fieldId: 'f_recipient_name', colSpan: 1 },
        { kind: 'field', fieldId: 'f_item_count', colSpan: 1 },
        { kind: 'field', fieldId: 'f_delivery_signature', colSpan: 1 },
      ],
    },
  ],
  messages: enMessages({
    'l.section': 'Proof of delivery',
    'l.delivery_ref': 'Delivery reference',
    'l.recipient_name': 'Recipient name',
    'l.item_count': 'Delivered item count',
    'l.delivery_signature': 'Proof of delivery',
    'm.delivery_ref_required': 'Delivery reference is required.',
    'm.recipient_name_required': 'Recipient name is required.',
    'm.item_count_required': 'Delivered item count is required.',
    'm.item_count_positive': 'Delivered item count must be at least 1.',
    'm.signature_required': 'Proof of delivery signature is required.',
    'm.signature_mismatch': 'The recorded signature no longer matches the delivery values.',
  }),
};

const CONDITIONAL_COVER_ARTIFACT: CompiledSchema = {
  schemaId: 's_rn_conditional_cover',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_delivery_ref',
      primitive: 'string',
      control: 'text',
      labelKey: 'l.delivery_ref',
    },
    {
      fieldId: 'f_has_note',
      primitive: 'boolean',
      control: 'switch',
      labelKey: 'l.has_note',
    },
    {
      fieldId: 'f_handover_note',
      primitive: 'string',
      control: 'text',
      labelKey: 'l.handover_note',
    },
    {
      fieldId: 'f_delivery_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'l.delivery_signature',
      covers: ['f_delivery_ref', 'f_handover_note'],
    },
  ],
  rules: [
    {
      ruleId: 'r_note_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_handover_note',
      evaluateOn: 'client',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_has_note' },
          { kind: 'literal', domain: 'boolean', value: true },
        ],
      },
    },
    {
      ruleId: 'r_signature_binding',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      expr: {
        kind: 'or',
        args: [
          { kind: 'call', op: 'empty', args: [{ kind: 'path', path: 'f_delivery_signature' }] },
          {
            kind: 'compare',
            op: '==',
            args: [
              {
                kind: 'call',
                op: 'digest',
                args: [
                  {
                    kind: 'list',
                    items: [
                      { kind: 'path', path: 'f_delivery_ref' },
                      { kind: 'path', path: 'f_handover_note' },
                    ],
                  },
                  { kind: 'path', path: 'context.schema_version' },
                ],
              },
              { kind: 'path', path: 'f_delivery_signature.dataHash' },
            ],
          },
        ],
      },
      messageKey: 'm.signature_mismatch',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_delivery_ref', colSpan: 1 },
        { kind: 'field', fieldId: 'f_has_note', colSpan: 1 },
        { kind: 'field', fieldId: 'f_handover_note', colSpan: 1 },
        { kind: 'field', fieldId: 'f_delivery_signature', colSpan: 1 },
      ],
    },
  ],
  messages: enMessages({
    'l.section': 'Handover attestation',
    'l.delivery_ref': 'Delivery reference',
    'l.has_note': 'Include handover note',
    'l.handover_note': 'Handover note',
    'l.delivery_signature': 'Handover signature',
    'm.signature_mismatch': 'The recorded signature no longer matches the handover values.',
  }),
};

function accessOf(
  artifact: CompiledSchema,
  overrides: Readonly<Record<string, FieldAccess>> = {},
): readonly AccessEntry[] {
  return artifact.fields.map((field) => ({
    fieldId: field.fieldId,
    access: overrides[field.fieldId] ?? 'read_write',
  }));
}

interface MountedHarnessCallbacks {
  readonly onBatchOps: (operations: readonly EngineOperation[]) => void;
  readonly onOutcome: (outcome: SignatureCaptureOutcome) => void;
  readonly onHandles: (form: FormHandle, signer: ReferenceSigner) => void;
  readonly onSubmitted: (values: Readonly<Record<string, unknown>>) => void;
}

interface MountedHarnessState {
  form?: FormHandle;
  signer?: ReferenceSigner;
  submitted?: Readonly<Record<string, unknown>>;
  readonly batchOps: EngineOperation[];
  readonly outcomes: SignatureCaptureOutcome[];
  readonly callbacks: MountedHarnessCallbacks;
}

function createHarness(): MountedHarnessState {
  const batchOps: EngineOperation[] = [];
  const outcomes: SignatureCaptureOutcome[] = [];
  const state: MountedHarnessState = {
    batchOps,
    outcomes,
    callbacks: {
      onBatchOps: (operations) => {
        batchOps.push(...operations);
      },
      onOutcome: (outcome) => {
        outcomes.push(outcome);
      },
      onHandles: (form, signer) => {
        state.form = form;
        state.signer = signer;
      },
      onSubmitted: (values) => {
        state.submitted = values;
      },
    },
  };
  return state;
}

function ProofOfDeliveryScreen({
  artifact,
  initialValues,
  access,
  captureMediaRef,
  callbacks,
}: {
  readonly artifact: CompiledSchema;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly access: readonly AccessEntry[];
  readonly captureMediaRef?: (fieldId: string) => Promise<string | undefined>;
  readonly callbacks: MountedHarnessCallbacks;
}): ReactElement {
  return (
    <HostCopyContext.Provider value={hostCopy('en')}>
      <FormProvider
        compiled={artifact}
        initialValues={initialValues}
        access={access}
        idFactory={seededIdFactory(artifact.schemaId)}
        valueDisplay={hostCopy('en').display}
        showErrors="touched"
      >
        <ProofOfDeliveryBody
          artifact={artifact}
          {...(captureMediaRef === undefined ? {} : { captureMediaRef })}
          callbacks={callbacks}
        />
      </FormProvider>
    </HostCopyContext.Provider>
  );
}

function ProofOfDeliveryBody({
  artifact,
  captureMediaRef,
  callbacks,
}: {
  readonly artifact: CompiledSchema;
  readonly captureMediaRef?: (fieldId: string) => Promise<string | undefined>;
  readonly callbacks: MountedHarnessCallbacks;
}): ReactElement {
  const form = useForm();
  const summary = useFormState();
  const translate = useFormatMessage('en');
  const [submitCount, setSubmitCount] = useState(0);

  const signer = useMemo(
    () =>
      createReferenceSigner({
        form: {
          getField: (fieldId, rowKey) => form.getField(fieldId, rowKey),
          batch: (operations) => {
            callbacks.onBatchOps(operations);
            return form.batch(operations);
          },
        },
        artifact,
        signerRole: 'RECIPIENT',
        signedAt: SIGNED_AT,
        translate,
        ...(captureMediaRef === undefined ? {} : { captureMediaRef }),
        onOutcome: callbacks.onOutcome,
      }),
    [artifact, callbacks, captureMediaRef, form, translate],
  );

  const actions = useMemo(
    () => ({
      captureSignature: async (fieldId: string) => {
        callbacks.onHandles(form, signer);
        return signer.captureSignature(fieldId);
      },
    }),
    [callbacks, form, signer],
  );

  return (
    <HostActionsContext.Provider value={actions}>
      <View>
        <Text testID="form-verdict">{summary.verdict}</Text>
        <Text testID="submit-count">{String(submitCount)}</Text>
        <ErrorSummary fields={artifact.fields} translate={translate} />
        <RenderedForm fields={artifact.fields} translate={translate} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Complete delivery"
          onPress={() => {
            callbacks.onHandles(form, signer);
            void form.handleSubmit((values) => {
              callbacks.onSubmitted(values);
              setSubmitCount((count) => count + 1);
            });
          }}
        >
          <Text>Complete delivery</Text>
        </Pressable>
      </View>
    </HostActionsContext.Provider>
  );
}

function inputIn(fieldId: string): HTMLInputElement {
  const input = screen.getByTestId(`control:${fieldId}:`).querySelector('input');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`no input mounted for ${fieldId}`);
  }
  return input;
}

describe('mounted React Native proof-of-delivery signature completion', () => {
  it('completes a proof-of-delivery form, captures signatureBinding with system origin, and verifies SUBMIT/PASS', async () => {
    const access = accessOf(PROOF_OF_DELIVERY_ARTIFACT);
    const harness = createHarness();

    render(
      <ProofOfDeliveryScreen
        artifact={PROOF_OF_DELIVERY_ARTIFACT}
        initialValues={{}}
        access={access}
        callbacks={harness.callbacks}
      />,
    );

    // Before answers and signature are entered, submission is blocked.
    expect(screen.getByTestId('form-verdict').textContent).toBe('BLOCKED');

    // Fill the mounted React Native inputs for all covered targets.
    fireEvent.change(inputIn('f_delivery_ref'), { target: { value: 'DEL-2026-0412' } });
    fireEvent.change(inputIn('f_recipient_name'), { target: { value: 'Jordan Rivera' } });
    const countInput = inputIn('f_item_count');
    fireEvent.change(countInput, { target: { value: '3' } });
    fireEvent.blur(countInput);

    // Still blocked until the required proof-of-delivery signature is captured.
    expect(screen.getByTestId('form-verdict').textContent).toBe('BLOCKED');

    // Capture the signature through the mounted native button wired to createReferenceSigner.
    fireEvent.click(screen.getByRole('button', { name: 'Sign Proof of delivery (required)' }));

    await waitFor(() => {
      const text = screen.getByTestId('control:f_delivery_signature:').textContent ?? '';
      expect(text).toContain('Signed');
      expect(text).toContain('3 fields covered');
      expect(text).not.toContain('sig_native_1');
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('form-verdict').textContent).toBe('SUBMIT');

    // Verify the signer emitted an exclusive `origin: 'system'` write.
    expect(harness.batchOps).toHaveLength(1);
    const [writeOp] = harness.batchOps;
    expect(writeOp?.kind).toBe('value');
    if (writeOp?.kind === 'value') {
      expect(writeOp.origin).toBe('system');
      expect(writeOp.ref).toEqual({ fieldId: 'f_delivery_signature' });
    }

    // Submit through the mounted Submit button.
    fireEvent.click(screen.getByRole('button', { name: 'Complete delivery' }));
    await waitFor(() => {
      expect(screen.getByTestId('submit-count').textContent).toBe('1');
    });

    const submitted = harness.submitted;
    expect(submitted).toBeDefined();
    if (submitted === undefined) return;

    const expectedDigest = signatureBinding(
      [
        { target: { fieldId: 'f_delivery_ref' }, value: 'DEL-2026-0412' },
        { target: { fieldId: 'f_recipient_name' }, value: 'Jordan Rivera' },
        { target: { fieldId: 'f_item_count' }, value: 3 },
      ],
      1,
    );

    const rawSig = submitted['f_delivery_signature'];
    expect(isRecord(rawSig)).toBe(true);
    if (!isRecord(rawSig)) return;
    expect(rawSig['dataHash']).toBe(expectedDigest);
    expect(rawSig['coveredTargets']).toEqual([
      { fieldId: 'f_delivery_ref' },
      { fieldId: 'f_recipient_name' },
      { fieldId: 'f_item_count' },
    ]);

    const captured = harness.signer?.latestCapture('f_delivery_signature');
    expect(captured).toBeDefined();
    if (captured === undefined) return;

    // Verify cryptographic signature binding through the runtime verifier.
    const catalogue = new Map([
      [PROOF_OF_DELIVERY_ARTIFACT.schemaVersion, PROOF_OF_DELIVERY_ARTIFACT],
    ]);
    expect(
      verifySignature(
        catalogue,
        { values: submitted, access },
        'f_delivery_signature',
        captured.signature,
      ),
    ).toEqual({ kind: 'verified', dataHash: expectedDigest });

    // Verify the full server-tier submission gate returns PASS / SUBMIT with the recorded capture.
    const evaluation = evaluateSubmission(
      PROOF_OF_DELIVERY_ARTIFACT,
      { values: submitted },
      { tier: 'server' },
      {},
      { kind: 'access', entries: access, signatures: harness.signer?.captures() ?? [] },
    );
    expect(evaluation.outcome).toBe('evaluated');
    if (evaluation.outcome !== 'evaluated') return;
    expect(evaluation.report.status).toBe('PASS');
    expect(evaluation.readiness.verdict).toBe('SUBMIT');

    // A submission without the host capture record is refused at the submission door.
    const uncaptured = evaluateSubmission(
      PROOF_OF_DELIVERY_ARTIFACT,
      { values: submitted },
      { tier: 'server' },
      {},
      { kind: 'access', entries: access, signatures: [] },
    );
    expect(uncaptured.outcome).toBe('refused');

    // Editing a covered target after signing breaks verification (tamper detection) and blocks submit.
    fireEvent.change(countInput, { target: { value: '4' } });
    fireEvent.blur(countInput);
    expect(screen.getByTestId('form-verdict').textContent).toBe('BLOCKED');
    const tamperedValues = harness.form?.exportSubmission({ writableOnly: true }) ?? {};
    const tamperedVerification = verifySignature(
      catalogue,
      { values: tamperedValues, access },
      'f_delivery_signature',
      captured.signature,
    );
    expect(tamperedVerification.kind).toBe('tampered');
  });

  it('refuses signature capture naming an absent covered target without mutating the record, then succeeds once filled', async () => {
    const access = accessOf(PROOF_OF_DELIVERY_ARTIFACT);
    const harness = createHarness();

    render(
      <ProofOfDeliveryScreen
        artifact={PROOF_OF_DELIVERY_ARTIFACT}
        initialValues={{ f_delivery_ref: 'DEL-2026-0412', f_item_count: 2 }}
        access={access}
        callbacks={harness.callbacks}
      />,
    );

    // f_recipient_name is absent; pressing Sign must fail closed without mutating the record.
    fireEvent.click(screen.getByRole('button', { name: 'Sign Proof of delivery (required)' }));

    const signatureControl = screen.getByTestId('control:f_delivery_signature:');
    const alert = await within(signatureControl).findByRole('alert');
    expect(alert.textContent).toContain('No signature was captured.');
    expect(alert.textContent).toContain('f_recipient_name');
    expect(alert.textContent).toContain('Recipient name');

    expect(harness.batchOps).toEqual([]);
    expect(harness.outcomes).toHaveLength(1);
    expect(harness.outcomes[0]?.kind).toBe('refused');
    if (harness.outcomes[0]?.kind === 'refused') {
      expect(harness.outcomes[0].reason).toBe('target_absent');
      expect(harness.outcomes[0].targetFieldId).toBe('f_recipient_name');
    }
    expect(harness.form?.getValues()['f_delivery_signature']).toBeUndefined();
    expect(harness.signer?.captures()).toEqual([]);

    // Fill the missing covered target and re-capture; refusal clears and verdict reaches SUBMIT.
    fireEvent.change(inputIn('f_recipient_name'), { target: { value: 'Alex Chen' } });
    await pressEnabled(screen.getByRole('button', { name: 'Sign Proof of delivery (required)' }));

    await waitFor(() => {
      const text = signatureControl.textContent ?? '';
      expect(text).toContain('Signed');
      expect(text).toContain('3 fields covered');
      expect(text).not.toContain('sig_native_1');
    });
    expect(within(signatureControl).queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('form-verdict').textContent).toBe('SUBMIT');
  });

  it('refuses signature capture naming a covered target hidden by a visible rule without narrowing coverage', async () => {
    const access = accessOf(CONDITIONAL_COVER_ARTIFACT);
    const harness = createHarness();

    render(
      <ProofOfDeliveryScreen
        artifact={CONDITIONAL_COVER_ARTIFACT}
        initialValues={{
          f_delivery_ref: 'DEL-2026-0412',
          f_has_note: false,
          f_handover_note: 'Left at front desk',
        }}
        access={access}
        callbacks={harness.callbacks}
      />,
    );

    // f_handover_note is hidden by r_note_visible even though a stale value exists in the record.
    expect(screen.queryByTestId('control:f_handover_note:')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Sign Handover signature' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('No signature was captured.');
    expect(alert.textContent).toContain('f_handover_note');
    expect(alert.textContent).toContain('hidden');

    expect(harness.batchOps).toEqual([]);
    expect(harness.outcomes[0]?.kind).toBe('refused');
    if (harness.outcomes[0]?.kind === 'refused') {
      expect(harness.outcomes[0].reason).toBe('target_hidden');
      expect(harness.outcomes[0].targetFieldId).toBe('f_handover_note');
    }
    expect(harness.form?.getValues()['f_delivery_signature']).toBeUndefined();
    expect(harness.signer?.captures()).toEqual([]);
  });

  it('refuses signature capture naming a covered target withheld by a masked access overlay', async () => {
    const access = accessOf(PROOF_OF_DELIVERY_ARTIFACT, { f_recipient_name: 'masked' });
    const harness = createHarness();

    render(
      <ProofOfDeliveryScreen
        artifact={PROOF_OF_DELIVERY_ARTIFACT}
        initialValues={{
          f_delivery_ref: 'DEL-2026-0412',
          f_recipient_name: 'Jordan Rivera',
          f_item_count: 3,
        }}
        access={access}
        callbacks={harness.callbacks}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign Proof of delivery (required)' }));

    const signatureControl = screen.getByTestId('control:f_delivery_signature:');
    const alert = await within(signatureControl).findByRole('alert');
    expect(alert.textContent).toContain('No signature was captured.');
    expect(alert.textContent).toContain('f_recipient_name');
    expect(alert.textContent).toContain('unreadable');

    expect(harness.batchOps).toEqual([]);
    expect(harness.outcomes[0]?.kind).toBe('refused');
    if (harness.outcomes[0]?.kind === 'refused') {
      expect(harness.outcomes[0].reason).toBe('target_unreadable');
      expect(harness.outcomes[0].targetFieldId).toBe('f_recipient_name');
    }
    expect(harness.form?.getValues()['f_delivery_signature']).toBeUndefined();
  });

  it('wires the reference signer by default in App.tsx for request-info capture and hidden-target refusal', async () => {
    render(<App />);
    fireEvent.click(screen.getByLabelText('request-info'));

    const signatureControl = screen.getByTestId('control:f_signature:');
    const signButton = signatureControl.querySelector('[role="button"]');
    if (!(signButton instanceof HTMLElement)) {
      throw new Error('App.tsx did not wire the default reference signature action');
    }

    // Toggle f_has_pet off so covered target f_pet_name becomes hidden.
    const petSwitch = screen.getByTestId('control:f_has_pet:').querySelector('input');
    if (!(petSwitch instanceof HTMLInputElement)) {
      throw new Error('no pet switch found in request-info');
    }
    fireEvent.click(petSwitch);
    expect(screen.queryByTestId('control:f_pet_name:')).toBeNull();

    // Attempting to sign while f_pet_name is hidden refuses and keeps the prior signature intact.
    fireEvent.click(signButton);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('f_pet_name');
    expect(signatureControl.textContent).toContain(
      'Signed · 12/09/2026 10:00 UTC · 2 fields covered',
    );
    expect(signatureControl.textContent).not.toContain('sig_1');

    // Re-enable f_has_pet so both covered targets are visible and present, then sign cleanly.
    fireEvent.click(petSwitch);
    expect(screen.getByTestId('control:f_pet_name:')).toBeDefined();
    await pressEnabled(signButton);

    await waitFor(() => {
      const text = signatureControl.textContent ?? '';
      expect(within(signatureControl).queryByRole('alert')).toBeNull();
      expect(text).toContain('Signed');
      expect(text).toContain('2 fields covered');
      expect(text).not.toContain('12/09/2026 10:00 UTC');
      expect(text).not.toContain('sig_1');
      expect(text).not.toContain('sig_native_1');
    });
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { HostAbortSignal } from '@azx-pbc/axiom-native';
import {
  createEngine,
  evaluateSubmission,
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
import { createReferenceSigner } from '../signer';
import type { SignatureCaptureOutcome } from '../signer';

/**
 * Unit proofs for the reference React Native signature signer over real runtime engine sessions.
 *
 * Exercises `createReferenceSigner` without React Native, DOM, or compiler imports to pin
 * authority boundaries (`origin: 'system'`), exact `signatureBinding` computation, fail-closed
 * refusal on missing/hidden/unreadable targets, TOCTOU detection, and edge-case validation.
 */

const SIGNED_AT = '2026-10-14T15:30:00.000Z';

interface RuntimeAbortController {
  readonly signal: HostAbortSignal;
  abort: () => void;
}

/**
 * The platform's `AbortController`, declared locally so this test stays on the native app's
 * ES2022 type floor while driving real runtime signals.
 */
declare const AbortController: new () => RuntimeAbortController;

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

const PROOF_OF_DELIVERY_SCHEMA: CompiledSchema = {
  schemaId: 's_proof_of_delivery',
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
      fieldId: 'f_include_note',
      primitive: 'boolean',
      control: 'switch',
      labelKey: 'l.include_note',
    },
    {
      fieldId: 'f_condition_note',
      primitive: 'string',
      control: 'textarea',
      labelKey: 'l.condition_note',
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
      ruleId: 'r_ref_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_delivery_ref',
      evaluateOn: 'client',
      expr: TRUE_EXPR,
      messageKey: 'm.ref_required',
    },
    {
      ruleId: 'r_recipient_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_recipient_name',
      evaluateOn: 'client',
      expr: TRUE_EXPR,
      messageKey: 'm.recipient_required',
    },
    {
      ruleId: 'r_count_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_item_count',
      evaluateOn: 'client',
      expr: TRUE_EXPR,
      messageKey: 'm.count_required',
    },
    {
      ruleId: 'r_note_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_condition_note',
      evaluateOn: 'client',
      expr: {
        kind: 'and',
        args: [
          { kind: 'call', op: 'present', args: [{ kind: 'path', path: 'f_include_note' }] },
          {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: 'f_include_note' },
              { kind: 'literal', domain: 'boolean', value: true },
            ],
          },
        ],
      },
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
        { kind: 'field', fieldId: 'f_include_note', colSpan: 1 },
        { kind: 'field', fieldId: 'f_condition_note', colSpan: 1 },
        { kind: 'field', fieldId: 'f_delivery_signature', colSpan: 1 },
      ],
    },
  ],
  messages: enMessages({
    'l.section': 'Proof of delivery',
    'l.delivery_ref': 'Delivery reference',
    'l.recipient_name': 'Recipient name',
    'l.item_count': 'Delivered item count',
    'l.include_note': 'Include condition note',
    'l.condition_note': 'Condition note',
    'l.delivery_signature': 'Proof of delivery signature',
    'm.ref_required': 'Delivery reference is required.',
    'm.recipient_required': 'Recipient name is required.',
    'm.count_required': 'Delivered item count is required.',
    'm.signature_required': 'Proof of delivery signature is required.',
    'm.signature_mismatch': 'Signature no longer matches the recorded delivery answers.',
  }),
};

function accessEntries(
  overrides: Readonly<Record<string, FieldAccess>> = {},
): readonly AccessEntry[] {
  return PROOF_OF_DELIVERY_SCHEMA.fields.map((field) => ({
    fieldId: field.fieldId,
    access: overrides[field.fieldId] ?? 'read_write',
  }));
}

describe('createReferenceSigner', () => {
  it('computes signatureBinding, writes exclusively with origin system, and verifies as PASS/SUBMIT', async () => {
    const access = accessEntries();
    const engine = createEngine(PROOF_OF_DELIVERY_SCHEMA, {
      input: {
        values: {
          f_delivery_ref: 'DEL-2026-0412',
          f_recipient_name: 'Jordan Rivera',
          f_item_count: 3,
        },
        access,
      },
      env: { tier: 'client' },
    });

    const recordedOps: EngineOperation[] = [];
    const signer = createReferenceSigner({
      form: {
        getField: (fieldId, rowKey) => engine.getField(fieldId, rowKey),
        batch: (operations) => {
          recordedOps.push(...operations);
          return engine.batch(operations);
        },
      },
      artifact: PROOF_OF_DELIVERY_SCHEMA,
      signerRole: 'RECIPIENT',
      signedAt: () => SIGNED_AT,
    });

    const outcome = await signer.capture('f_delivery_signature');
    expect(outcome.kind).toBe('captured');
    if (outcome.kind !== 'captured') return;

    // Every emitted engine operation must carry `origin: 'system'`, never `origin: 'user'`.
    expect(recordedOps).toHaveLength(1);
    const [op] = recordedOps;
    expect(op?.kind).toBe('value');
    if (op?.kind === 'value') {
      expect(op.origin).toBe('system');
      expect(op.ref).toEqual({ fieldId: 'f_delivery_signature' });
    }

    const expectedDigest = signatureBinding(
      [
        { target: { fieldId: 'f_delivery_ref' }, value: 'DEL-2026-0412' },
        { target: { fieldId: 'f_recipient_name' }, value: 'Jordan Rivera' },
        { target: { fieldId: 'f_item_count' }, value: 3 },
      ],
      1,
    );
    expect(outcome.signature['dataHash']).toBe(expectedDigest);
    expect(outcome.signature['signerRole']).toBe('RECIPIENT');
    expect(outcome.signature['signedAt']).toBe(SIGNED_AT);
    expect(outcome.capture.signature.dataHash).toBe(expectedDigest);

    const catalogue = new Map([[PROOF_OF_DELIVERY_SCHEMA.schemaVersion, PROOF_OF_DELIVERY_SCHEMA]]);
    const submitted = engine.exportSubmission({ writableOnly: true });
    expect(
      verifySignature(
        catalogue,
        { values: submitted, access },
        'f_delivery_signature',
        outcome.capture.signature,
      ),
    ).toEqual({ kind: 'verified', dataHash: expectedDigest });

    const evaluation = evaluateSubmission(
      PROOF_OF_DELIVERY_SCHEMA,
      { values: submitted },
      { tier: 'server' },
      {},
      { kind: 'access', entries: access, signatures: signer.captures() },
    );
    expect(evaluation.outcome).toBe('evaluated');
    if (evaluation.outcome !== 'evaluated') return;
    expect(evaluation.report.status).toBe('PASS');
    expect(evaluation.readiness.verdict).toBe('SUBMIT');
  });

  it('refuses absent, hidden, and unreadable covered targets without mutating the record', async () => {
    const cases: readonly {
      readonly name: string;
      readonly values: Readonly<Record<string, WireValue>>;
      readonly overrides?: Readonly<Record<string, FieldAccess>>;
      readonly expectedReason: 'target_absent' | 'target_hidden' | 'target_unreadable';
      readonly expectedTarget: string;
    }[] = [
      {
        name: 'absent covered target',
        values: { f_delivery_ref: 'DEL-1', f_item_count: 2 },
        expectedReason: 'target_absent',
        expectedTarget: 'f_recipient_name',
      },
      {
        name: 'null covered target',
        values: { f_delivery_ref: 'DEL-1', f_recipient_name: null, f_item_count: 2 },
        expectedReason: 'target_absent',
        expectedTarget: 'f_recipient_name',
      },
      {
        name: 'hidden covered target via access overlay',
        values: { f_delivery_ref: 'DEL-1', f_recipient_name: 'Sam', f_item_count: 2 },
        overrides: { f_item_count: 'hidden' },
        expectedReason: 'target_hidden',
        expectedTarget: 'f_item_count',
      },
      {
        name: 'masked unreadable covered target',
        values: { f_delivery_ref: 'DEL-1', f_recipient_name: 'Sam', f_item_count: 2 },
        overrides: { f_recipient_name: 'masked' },
        expectedReason: 'target_unreadable',
        expectedTarget: 'f_recipient_name',
      },
    ];

    for (const testCase of cases) {
      const access = accessEntries(testCase.overrides);
      const engine = createEngine(PROOF_OF_DELIVERY_SCHEMA, {
        input: { values: testCase.values, access },
        env: { tier: 'client' },
      });
      const outcomes: SignatureCaptureOutcome[] = [];
      const signer = createReferenceSigner({
        form: engine,
        artifact: PROOF_OF_DELIVERY_SCHEMA,
        signedAt: SIGNED_AT,
        onOutcome: (outcome) => outcomes.push(outcome),
      });

      const detail = await signer.captureSignature('f_delivery_signature');
      expect(detail, testCase.name).toBeDefined();
      expect(detail, testCase.name).toContain(testCase.expectedTarget);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0]?.kind).toBe('refused');
      if (outcomes[0]?.kind === 'refused') {
        expect(outcomes[0].reason).toBe(testCase.expectedReason);
        expect(outcomes[0].targetFieldId).toBe(testCase.expectedTarget);
      }
      expect(engine.values()['f_delivery_signature']).toBeUndefined();
      expect(signer.captures()).toEqual([]);
    }
  });

  it('refuses undeclared fields, non-signature fields, invalid media refs, and mid-capture edits', async () => {
    const access = accessEntries();
    const engine = createEngine(PROOF_OF_DELIVERY_SCHEMA, {
      input: {
        values: {
          f_delivery_ref: 'DEL-2026-0412',
          f_recipient_name: 'Jordan Rivera',
          f_item_count: 3,
        },
        access,
      },
      env: { tier: 'client' },
    });

    const signer = createReferenceSigner({
      form: engine,
      artifact: PROOF_OF_DELIVERY_SCHEMA,
      signedAt: SIGNED_AT,
    });

    const undeclared = await signer.capture('f_does_not_exist');
    expect(undeclared.kind).toBe('refused');
    if (undeclared.kind === 'refused') expect(undeclared.reason).toBe('undeclared_field');

    const wrongKind = await signer.capture('f_delivery_ref');
    expect(wrongKind.kind).toBe('refused');
    if (wrongKind.kind === 'refused') expect(wrongKind.reason).toBe('not_signature_field');

    // User cancellation returns undefined on the HostActions port without mutating the record.
    const cancellingSigner = createReferenceSigner({
      form: engine,
      artifact: PROOF_OF_DELIVERY_SCHEMA,
      signedAt: SIGNED_AT,
      captureMediaRef: async () => undefined,
    });
    expect(await cancellingSigner.captureSignature('f_delivery_signature')).toBeUndefined();
    expect(engine.values()['f_delivery_signature']).toBeUndefined();

    // Invalid media reference id is refused cleanly.
    const badMediaSigner = createReferenceSigner({
      form: engine,
      artifact: PROOF_OF_DELIVERY_SCHEMA,
      signedAt: SIGNED_AT,
      captureMediaRef: async () => 'NOT A VALID ID!',
    });
    const badMedia = await badMediaSigner.capture('f_delivery_signature');
    expect(badMedia.kind).toBe('refused');
    if (badMedia.kind === 'refused') expect(badMedia.reason).toBe('invalid_media_ref');

    // TOCTOU: editing a covered target while captureMediaRef is awaiting refuses without writing.
    const staleSigner = createReferenceSigner({
      form: engine,
      artifact: PROOF_OF_DELIVERY_SCHEMA,
      signedAt: SIGNED_AT,
      captureMediaRef: async () => {
        engine.batch([
          {
            kind: 'value',
            ref: { fieldId: 'f_item_count' },
            value: 5,
            origin: 'user',
          },
        ]);
        return 'm_sig_pad_1';
      },
    });
    const stale = await staleSigner.capture('f_delivery_signature');
    expect(stale.kind).toBe('refused');
    if (stale.kind === 'refused') {
      expect(stale.reason).toBe('answers_changed');
      expect(stale.targetFieldId).toBe('f_item_count');
    }
    expect(engine.values()['f_delivery_signature']).toBeUndefined();
  });

  it('refuses a user-origin write to signature_ref even under read_write access', () => {
    const access = accessEntries();
    const engine = createEngine(PROOF_OF_DELIVERY_SCHEMA, {
      input: {
        values: {
          f_delivery_ref: 'DEL-2026-0412',
          f_recipient_name: 'Jordan Rivera',
          f_item_count: 3,
        },
        access,
      },
      env: { tier: 'client' },
    });

    const dataHash = signatureBinding(
      [
        { target: { fieldId: 'f_delivery_ref' }, value: 'DEL-2026-0412' },
        { target: { fieldId: 'f_recipient_name' }, value: 'Jordan Rivera' },
        { target: { fieldId: 'f_item_count' }, value: 3 },
      ],
      1,
    );

    const refused = engine.batch([
      {
        kind: 'value',
        ref: { fieldId: 'f_delivery_signature' },
        value: {
          id: 'sig_forged_1',
          mediaRefId: 'm_forged_1',
          signerRole: 'RECIPIENT',
          signedAt: SIGNED_AT,
          schemaVersion: 1,
          coveredTargets: [
            { fieldId: 'f_delivery_ref' },
            { fieldId: 'f_recipient_name' },
            { fieldId: 'f_item_count' },
          ],
          dataHash,
          status: 'SIGNED',
        },
        origin: 'user',
      },
    ]);
    expect(refused.outcome).toBe('refused');
    if (refused.outcome === 'refused') {
      expect(refused.code).toBe('ACCESS_DENIED');
    }
    expect(engine.values()['f_delivery_signature']).toBeUndefined();
  });

  it('catches captureMediaRef errors, invokes onOutcome, and returns a clean human refusal without machine codes', async () => {
    const access = accessEntries();
    const engine = createEngine(PROOF_OF_DELIVERY_SCHEMA, {
      input: {
        values: {
          f_delivery_ref: 'DEL-2026-0412',
          f_recipient_name: 'Jordan Rivera',
          f_item_count: 3,
        },
        access,
      },
      env: { tier: 'client' },
    });

    const outcomes: SignatureCaptureOutcome[] = [];
    const signer = createReferenceSigner({
      form: engine,
      artifact: PROOF_OF_DELIVERY_SCHEMA,
      signedAt: SIGNED_AT,
      captureMediaRef: async () => {
        throw new Error('E_CAMERA_DENIED: native capture bridge failed');
      },
      onOutcome: (outcome) => outcomes.push(outcome),
    });

    const outcome = await signer.capture('f_delivery_signature');
    expect(outcome.kind).toBe('refused');
    if (outcome.kind === 'refused') {
      expect(outcome.reason).toBe('media_capture_failed');
      expect(outcome.fieldId).toBe('f_delivery_signature');
      expect(outcome.message).not.toContain('E_CAMERA_DENIED');
      expect(outcome.message).not.toContain('media_capture_failed');
      expect(outcome.message.length).toBeGreaterThan(0);
    }
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toEqual(outcome);

    const portMessage = await signer.captureSignature('f_delivery_signature');
    expect(portMessage).toBe(outcome.kind === 'refused' ? outcome.message : undefined);
    expect(outcomes).toHaveLength(2);
    expect(engine.values()['f_delivery_signature']).toBeUndefined();
    expect(signer.captures()).toEqual([]);
  });

  it('returns cancelled without invoking captureMediaRef when the request signal is already aborted', async () => {
    const access = accessEntries();
    const engine = createEngine(PROOF_OF_DELIVERY_SCHEMA, {
      input: {
        values: {
          f_delivery_ref: 'DEL-2026-0412',
          f_recipient_name: 'Jordan Rivera',
          f_item_count: 3,
        },
        access,
      },
      env: { tier: 'client' },
    });

    const controller = new AbortController();
    controller.abort();
    const captureMediaRef = vi.fn<() => Promise<string | undefined>>(
      async () => 'm_should_not_run',
    );
    const outcomes: SignatureCaptureOutcome[] = [];
    const signer = createReferenceSigner({
      form: engine,
      artifact: PROOF_OF_DELIVERY_SCHEMA,
      signedAt: SIGNED_AT,
      captureMediaRef,
      onOutcome: (outcome) => outcomes.push(outcome),
    });

    const outcome = await signer.capture('f_delivery_signature', { signal: controller.signal });
    expect(outcome).toEqual({ kind: 'cancelled', fieldId: 'f_delivery_signature' });
    expect(captureMediaRef).not.toHaveBeenCalled();
    expect(outcomes).toEqual([outcome]);
    expect(engine.values()['f_delivery_signature']).toBeUndefined();
    expect(signer.captures()).toEqual([]);
    expect(signer.latestCapture('f_delivery_signature')).toBeUndefined();
  });

  it('returns cancelled without mutating form state when aborted while captureMediaRef is pending', async () => {
    const access = accessEntries();
    const engine = createEngine(PROOF_OF_DELIVERY_SCHEMA, {
      input: {
        values: {
          f_delivery_ref: 'DEL-2026-0412',
          f_recipient_name: 'Jordan Rivera',
          f_item_count: 3,
        },
        access,
      },
      env: { tier: 'client' },
    });

    const controller = new AbortController();
    let resolveMedia: ((id: string | undefined) => void) | undefined;
    let mediaStarted = false;
    const captureMediaRef = vi.fn<() => Promise<string | undefined>>(
      () =>
        new Promise<string | undefined>((resolve) => {
          mediaStarted = true;
          resolveMedia = resolve;
        }),
    );
    const outcomes: SignatureCaptureOutcome[] = [];
    const signer = createReferenceSigner({
      form: engine,
      artifact: PROOF_OF_DELIVERY_SCHEMA,
      signedAt: SIGNED_AT,
      captureMediaRef,
      onOutcome: (outcome) => outcomes.push(outcome),
    });

    const pending = signer.capture('f_delivery_signature', { signal: controller.signal });
    expect(mediaStarted).toBe(true);

    controller.abort();
    resolveMedia?.('m_sig_pad_late');

    const outcome = await pending;
    expect(outcome).toEqual({ kind: 'cancelled', fieldId: 'f_delivery_signature' });
    expect(outcomes).toEqual([outcome]);
    expect(engine.values()['f_delivery_signature']).toBeUndefined();
    expect(signer.captures()).toEqual([]);
    expect(signer.latestCapture('f_delivery_signature')).toBeUndefined();
  });
});

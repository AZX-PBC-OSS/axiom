import { describe, expect, it } from 'vitest';
import { AxiomError, exportSubmission, submissionVerdict } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  WireRecord,
} from '@azx-pbc/axiom-runtime';

/**
 * The projection's own refusal, through the one verdict a host gates on.
 *
 * `submissionVerdict` folds the wire boundary, the evaluation, readiness and the submission
 * projection into one answer, so a refusal only the projection can detect — a carried signature
 * whose covered value the hiding policy withholds (`[CANON-6.1.5]`) — is still `REFUSED` with
 * the projection's code and path. A host must not have to catch the export beside the verdict,
 * and the two doors must not state one cause two ways.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });

function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[] = [],
): CompiledSchema {
  return {
    schemaId: 'submission_projection_refusal',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    rules,
  };
}

/** A stored signature that binds one field, in the shape the wire reader admits. */
function signature(covered: readonly string[]): WireRecord {
  return {
    id: 'sig_1',
    mediaRefId: 'media_1',
    signerRole: 'OPERATOR',
    signedAt: '2026-11-20T14:06:00.000Z',
    schemaVersion: 1,
    coveredTargets: covered.map((fieldId) => ({ fieldId })),
    dataHash: 'a'.repeat(64),
    status: 'SIGNED',
  };
}

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'switch' },
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal', onHide: 'exclude' },
  {
    fieldId: 'f_signature',
    primitive: 'signature_ref',
    control: 'signature_capture',
    covers: ['f_amount'],
  },
];

const HIDE_FROM_FLAG: CompiledRule = {
  ruleId: 'r_visible',
  kind: 'visible',
  scope: 'field',
  fieldId: 'f_amount',
  evaluateOn: 'client',
  expr: path('f_flag'),
};

describe('a projection refusal reaches the verdict as data', () => {
  it('refuses the signed record the exclusion would have broken', () => {
    const compiled = schema(FIELDS, [HIDE_FROM_FLAG]);
    const input = {
      values: { f_flag: false, f_amount: '5', f_signature: signature(['f_amount']) },
    };
    // The form itself is submittable: excluding a hidden field is a projection policy, not a
    // block, so readiness says SUBMIT and the projection is the only door that refuses.
    // A `trusted-host` stance states the caller already authorised the body, so the signature
    // audit is skipped and the projection is the door under test. Under `unstated` the audit
    // refuses the same body first (`ACCESS_DENIED`), which the case below pins.
    const verdict = submissionVerdict(
      compiled,
      input,
      {},
      {},
      { kind: 'trusted-host', reason: 'the test constructs the record it admits' },
    );
    expect(verdict.outcome).toBe('REFUSED');
    if (verdict.outcome !== 'REFUSED') return;
    expect(verdict.refusal.code).toBe('SIGNATURE_COVER_EXCLUDED');
    expect(verdict.refusal.path).toBe('$.values.f_signature');

    // One branch in a host handles both doors: the export states the same code and path.
    let thrown: unknown;
    try {
      exportSubmission(compiled, input, {});
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AxiomError);
    expect(thrown).toMatchObject({
      code: verdict.refusal.code,
      path: verdict.refusal.path,
    });
  });

  it('submits when the signature is withheld by the same policy', () => {
    const fields = FIELDS.map((field) =>
      field.fieldId === 'f_signature' ? { ...field, onHide: 'exclude' as const } : field,
    );
    const compiled = schema(fields, [
      {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'record',
        fieldIds: ['f_amount', 'f_signature'],
        evaluateOn: 'client',
        expr: path('f_flag'),
      },
    ]);
    const verdict = submissionVerdict(
      compiled,
      { values: { f_flag: false, f_amount: '5', f_signature: signature(['f_amount']) } },
      {},
      {},
      { kind: 'trusted-host', reason: 'the test constructs the record it admits' },
    );
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    // Neither the signature nor the value it binds travels, so nothing travels unwitnessed.
    expect(verdict.values).toEqual({ f_flag: false });
  });

  it('refuses a body signature no stance captured, the same answer as the export door', () => {
    // `unstated` claims no capture, and a `signature_ref` is never a user write: both doors
    // must refuse the same body with the same code, or a host that branches on one is wrong.
    const compiled = schema(FIELDS, [HIDE_FROM_FLAG]);
    const input = {
      values: { f_flag: false, f_amount: '5', f_signature: signature(['f_amount']) },
    };
    const verdict = submissionVerdict(compiled, input);
    expect(verdict.outcome).toBe('REFUSED');
    if (verdict.outcome !== 'REFUSED') return;
    expect(verdict.refusal.code).toBe('ACCESS_DENIED');
    expect(verdict.refusal.path).toBe('$.values.f_signature');
  });
});

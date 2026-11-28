import { describe, expect, it } from 'vitest';
import { exportSubmission } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  EvaluationInput,
  WireRecord,
} from '@azx-pbc/axiom-runtime';
import { projectionWithheldComparisons } from '@azx-pbc/axiom-runtime/testing';

/**
 * A signature's coverage check asks, per covered target, whether the projection withholds the
 * value behind it. Answering that by walking the withheld set per target is the targets times
 * the withheld references — a submission that withholds a thousand values and binds a thousand
 * others did a million comparisons. The check indexes the withheld references once by the
 * declarations above them, so the count below is the references once, whatever the targets are.
 */

function signatureDocument(
  withheld: number,
  covered: number,
  coveredField: 'secret' | 'bound',
): { readonly compiled: CompiledSchema; readonly input: EvaluationInput } {
  const fields: CompiledField[] = [];
  for (let index = 0; index < withheld; index += 1) {
    fields.push({
      fieldId: `f_secret_${String(index).padStart(4, '0')}`,
      primitive: 'string',
      control: 'text',
    });
  }
  for (let index = 0; index < covered; index += 1) {
    fields.push({
      fieldId: `f_bound_${String(index).padStart(4, '0')}`,
      primitive: 'string',
      control: 'text',
    });
  }
  fields.push({ fieldId: 'f_sig', primitive: 'signature_ref', control: 'signature_capture' });

  const values: Record<string, unknown> = {};
  const redacted: { readonly fieldId: string }[] = [];
  for (let index = 0; index < withheld; index += 1) {
    const fieldId = `f_secret_${String(index).padStart(4, '0')}`;
    values[fieldId] = 's';
    redacted.push({ fieldId });
  }
  for (let index = 0; index < covered; index += 1) {
    values[`f_bound_${String(index).padStart(4, '0')}`] = 'v';
  }
  const signature: WireRecord = {
    id: 'sig_one',
    mediaRefId: 'media_one',
    signerRole: 'AUTHOR',
    signedAt: '2024-01-01T00:00:00.000Z',
    schemaVersion: 1,
    dataHash: 'a'.repeat(64),
    status: 'SIGNED',
    coveredTargets: Array.from({ length: covered }, (_unused, index) => ({
      fieldId:
        coveredField === 'secret'
          ? `f_secret_${String(index).padStart(4, '0')}`
          : `f_bound_${String(index).padStart(4, '0')}`,
    })),
  };
  values['f_sig'] = signature;
  return {
    compiled: { schemaId: 'projection_scale', schemaVersion: 1, exprVersion: 1, fields },
    input: { values, redacted },
  };
}

function caught(work: () => unknown): unknown {
  try {
    work();
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('a signature coverage check is linear in the values it weighs', () => {
  it('compares each withheld reference once, however many targets the signature covers', () => {
    const small = signatureDocument(200, 100, 'bound');
    const large = signatureDocument(200, 400, 'bound');

    const smallBefore = projectionWithheldComparisons();
    expect(caught(() => exportSubmission(small.compiled, small.input, {}))).toBeUndefined();
    const smallComparisons = projectionWithheldComparisons() - smallBefore;

    const largeBefore = projectionWithheldComparisons();
    expect(caught(() => exportSubmission(large.compiled, large.input, {}))).toBeUndefined();
    const largeComparisons = projectionWithheldComparisons() - largeBefore;

    // The withheld set is the same 200 references; four times the targets must not multiply
    // the comparisons. The per-target walk made the larger run forty times the smaller.
    expect(smallComparisons).toBe(200);
    expect(largeComparisons).toBe(200);
  });

  it('still refuses a signature covering a withheld field or a withheld descendant', () => {
    const direct = signatureDocument(3, 3, 'secret');
    const directError = caught(() => exportSubmission(direct.compiled, direct.input, {}));
    expect(directError).toMatchObject({ code: 'SIGNATURE_COVER_EXCLUDED' });
    expect(String((directError as { message?: string }).message)).toContain('f_secret_0000');

    // A target that is not itself withheld is still bound by a withheld member: a record
    // whose member the projection drops is a value the signature did not cover.
    const compiled: CompiledSchema = {
      schemaId: 'projection_nested',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_wrap',
          primitive: 'record',
          fields: [{ fieldId: 'f_inside', primitive: 'string', control: 'text' }],
        },
        { fieldId: 'f_sig', primitive: 'signature_ref', control: 'signature_capture' },
      ],
    };
    const input: EvaluationInput = {
      values: {
        f_wrap: { f_inside: 'x' },
        f_sig: {
          id: 'sig_one',
          mediaRefId: 'media_one',
          signerRole: 'AUTHOR',
          signedAt: '2024-01-01T00:00:00.000Z',
          schemaVersion: 1,
          dataHash: 'a'.repeat(64),
          status: 'SIGNED',
          coveredTargets: [{ fieldId: 'f_wrap' }],
        },
      },
      redacted: [{ fieldId: 'f_inside' }],
    };
    expect(caught(() => exportSubmission(compiled, input, {}))).toMatchObject({
      code: 'SIGNATURE_COVER_EXCLUDED',
    });
  });

  it('admits a row-bound target when only another row of the same array is withheld', () => {
    const compiled: CompiledSchema = {
      schemaId: 'projection_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
        { fieldId: 'f_sig', primitive: 'signature_ref', control: 'signature_capture' },
      ],
    };
    const signature = (rowKey: string): WireRecord => ({
      id: 'sig_one',
      mediaRefId: 'media_one',
      signerRole: 'AUTHOR',
      signedAt: '2024-01-01T00:00:00.000Z',
      schemaVersion: 1,
      dataHash: 'a'.repeat(64),
      status: 'SIGNED',
      coveredTargets: [{ fieldId: 'f_rows', rowKey }],
    });
    const input = (rowKey: string): EvaluationInput => ({
      values: {
        f_rows: [
          { f_key: 'a', f_note: 'keep' },
          { f_key: 'b', f_note: 'withheld' },
        ],
        f_sig: signature(rowKey),
      },
      // A row-scoped redaction of a member withholds only that row's member while row `a`
      // travels whole. A row-scoped redaction on the array itself collapses to the whole array.
      redacted: [{ fieldId: 'f_note', rowKey: 'b' }],
    });

    // Row `a` is a value the projection carries whole, so its signature travels.
    expect(caught(() => exportSubmission(compiled, input('a'), {}))).toBeUndefined();
    // Row `b` is withheld, so the signature over it is refused.
    expect(caught(() => exportSubmission(compiled, input('b'), {}))).toMatchObject({
      code: 'SIGNATURE_COVER_EXCLUDED',
    });

    // A row-scoped redaction on the array itself collapses to the whole array declaration,
    // so neither row travels and a signature over row `a` is refused too.
    expect(
      caught(() =>
        exportSubmission(
          compiled,
          { ...input('a'), redacted: [{ fieldId: 'f_rows', rowKey: 'b' }] },
          {},
        ),
      ),
    ).toMatchObject({
      code: 'SIGNATURE_COVER_EXCLUDED',
    });
  });
});

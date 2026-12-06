import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { AxiomError, evaluate, readArtifact, toEvaluationRecord } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * Two contracts over the model's wire vocabulary, each asserted through the door a host uses.
 *
 * 1. A `record` declaration that names no members — the only shape a `contextRoot` of primitive
 *    `record` can have, because `contextRoot` has no `fields` member — is supplied whole by the
 *    host. The published `wireValue` in `spec/metaschema/schema.v1.json` states a `propertyNames`
 *    pattern for that same object arm, and the published `report.v1.json` reuses it for a rule's
 *    `value` and its `params`. So a report a real evaluation seals over an admitted open record
 *    validates against the report contract, and a member name outside the pattern is refused at
 *    the value's path instead of sealing a report the contract rejects.
 * 2. A field declaration whose `primitive` names no primitive is admitted by the receipt (the
 *    runtime does not re-validate a member's contents) and must be refused by the boundary read.
 *    A member stored as `undefined` would vanish from the record and the submission while the
 *    report still said `PASS`, which is why the invariant is "a boundary read either returns a
 *    wire value or refuses".
 */

const repoRoot = path.resolve(import.meta.dirname, '../../../..');

function metaschema(file: string, pointer?: string): Schema {
  const document = JSON.parse(readFileSync(path.join(repoRoot, file), 'utf8')) as Schema;
  return pointer === undefined ? document : { ...document, $ref: pointer };
}

/** The refusal a boundary raised, or a named failure when it admitted the value instead. */
function thrown(run: () => unknown): AxiomError {
  try {
    run();
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('the boundary admitted a value it must refuse');
}

/**
 * A document with one declared record context root and one rule that carries the root into its
 * message params, which is how a value reaches the sealed report.
 */
const OPEN_RECORD_DOCUMENT = {
  schemaId: 'open_record_members',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
  context: { roots: [{ path: 'applicant', primitive: 'record', nullability: 'optional' }] },
  rules: [
    {
      ruleId: 'r_claim',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'msg.claim',
      expr: 'false',
      params: { v: 'context.applicant' },
    },
  ],
  messages: { 'msg.claim': { en: 'No: {v}.' } },
};

function openRecordSchema(): CompiledSchema {
  const compiled = compile(JSON.stringify(OPEN_RECORD_DOCUMENT));
  if (!compiled.ok) throw new Error('the open record document did not compile');
  return compiled.schema;
}

describe('a record a context root supplies whole', () => {
  it('seals a report the published report contract accepts', () => {
    const report = evaluate(
      openRecordSchema(),
      { values: { f_name: 'x' }, context: { applicant: { total: 1 } } },
      {},
    );
    expect(report.rules.find((entry) => entry.ruleId === 'r_claim')?.params).toEqual({
      v: { total: 1 },
    });
    const reportContract = new Validator(metaschema('spec/metaschema/report.v1.json'));
    expect(reportContract.validate(JSON.parse(JSON.stringify(report))).valid).toBe(true);
  });

  it("refuses a member name outside the published pattern, at the value's path", () => {
    const report = evaluate(
      openRecordSchema(),
      { values: { f_name: 'x' }, context: { applicant: { 'Total Amount': 1 } } },
      {},
    );
    // The unreadable record never reaches the rule's params, and the report is not a pass.
    expect(report.rules.find((entry) => entry.ruleId === 'r_claim')?.params).toBeUndefined();
    expect(report.status).not.toBe('PASS');
    const diagnostic = report.diagnostics.find((entry) => entry.code === 'ENGINE_ERROR');
    if (diagnostic === undefined) throw new Error('the evaluation recorded no engine diagnostic');
    expect(diagnostic.params?.['path']).toBe('context.applicant.Total Amount');
    const detail = String(diagnostic.params?.['detail']);
    expect(detail).toContain('Total Amount');
    expect(detail).toContain('lower-case identifier');
    expect(detail).toContain('fields');
  });

  it('applies the same name rule to a record nested inside the open one', () => {
    const report = evaluate(
      openRecordSchema(),
      { values: { f_name: 'x' }, context: { applicant: { address: { Line1: '1 Main St' } } } },
      {},
    );
    const diagnostic = report.diagnostics.find((entry) => entry.code === 'ENGINE_ERROR');
    if (diagnostic === undefined) throw new Error('the evaluation recorded no engine diagnostic');
    expect(diagnostic.params?.['path']).toBe('context.applicant.address.Line1');
  });

  it('admits nested values the published union carries under their own arms', () => {
    // The member-name pattern is the union's *generic* object arm. These closed shapes spell
    // camelCase members and are admitted by their own arms, so the name rule must not refuse a
    // host value the published contract accepts.
    const applicant = {
      photo: {
        id: 'photo',
        sha256: 'a'.repeat(64),
        mime: 'image/png',
        byteSize: 12,
        tags: ['face'],
        status: 'CAPTURED',
      },
      slot: {
        slotId: 's1',
        localDate: '2026-01-05',
        start: '2026-01-05T09:00:00.000Z',
        end: '2026-01-05T09:30:00.000Z',
      },
      address: {
        line1: '1 Main St',
        city: 'Boston',
        postalCode: '02108',
        country: 'US',
      },
      consent: {
        id: 'consent',
        mediaRefId: 'photo',
        signerRole: 'SIGNER',
        signedAt: '2026-01-05T09:30:00.000Z',
        schemaVersion: 1,
        coveredTargets: [{ fieldId: 'f_name' }],
        dataHash: 'b'.repeat(64),
        status: 'SIGNED',
      },
    };
    const report = evaluate(
      openRecordSchema(),
      { values: { f_name: 'x' }, context: { applicant } },
      {},
    );
    expect(report.rules.find((entry) => entry.ruleId === 'r_claim')?.params).toEqual({
      v: applicant,
    });
    const reportContract = new Validator(metaschema('spec/metaschema/report.v1.json'));
    expect(reportContract.validate(JSON.parse(JSON.stringify(report))).valid).toBe(true);
  });

  it('keeps an invalid open record inside an array parameter out of the sealed report', () => {
    const compiled = openRecordSchema();
    const rule = compiled.rules?.[0];
    if (rule === undefined) throw new Error('the open record document has no rule');
    const admission = readArtifact({
      ...compiled,
      rules: [
        {
          ...rule,
          params: {
            v: {
              kind: 'list',
              items: [{ kind: 'literal', domain: 'record', value: { 'Total Amount': 1 } }],
            },
          },
        },
      ],
    });
    if (!admission.ok) throw new Error(admission.refusal.detail);
    const report = evaluate(admission.artifact, { values: { f_name: 'x' } });
    expect(report.rules.find((entry) => entry.ruleId === 'r_claim')?.params).toBeUndefined();
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ENGINE_ERROR');
    const reportContract = new Validator(metaschema('spec/metaschema/report.v1.json'));
    expect(reportContract.validate(JSON.parse(JSON.stringify(report))).valid).toBe(true);
  });
});

/**
 * An artifact rehydrated the way a host rehydrates storage, through the door that is the one
 * place a value becomes a `CompiledSchema` in the host. The receipt checks the root members and
 * each list entry's shape, and deliberately leaves a member's contents to the contracts
 * downstream.
 */
function admittedArtifact(field: unknown): CompiledSchema {
  const document: unknown = JSON.parse(
    JSON.stringify({
      schemaId: 'unknown_primitive_declaration',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [field],
    }),
  );
  const admission = readArtifact(document);
  if (!admission.ok) {
    throw new Error(`the artifact receipt refused the test document: ${admission.refusal.detail}`);
  }
  return admission.artifact;
}

describe('a declaration whose primitive names no primitive', () => {
  it('admits the same field when the primitive is one this build implements', () => {
    const artifact = admittedArtifact({
      fieldId: 'f_amount',
      primitive: 'quantity',
      units: ['kg'],
    });
    expect(toEvaluationRecord(artifact, { f_amount: { value: '1', unit: 'kg' } })).toEqual({
      f_amount: { value: '1', unit: 'kg' },
    });
  });

  it('refuses the member at its own path rather than storing undefined for it', () => {
    const artifact = admittedArtifact({ fieldId: 'f_amount', primitive: 'quantityy' });
    const refusal = thrown(() =>
      toEvaluationRecord(artifact, { f_amount: { value: '1', unit: 'kg' } }),
    );
    expect(refusal.path).toBe('$.values.f_amount');
    expect(refusal.message).toContain('quantityy');
  });

  it('refuses an explicitly empty value before treating it as a known primitive', () => {
    const artifact = admittedArtifact({ fieldId: 'f_name', primitive: 'stringg' });
    const refusal = thrown(() => toEvaluationRecord(artifact, { f_name: null }));
    expect(refusal.path).toBe('$.values.f_name');
    expect(refusal.message).toContain('stringg');
  });

  it('keeps a non-JSON primitive label inside the boundary refusal contract', () => {
    const admission = readArtifact({
      schemaId: 'unknown_primitive_declaration',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_name', primitive: 1n }],
    });
    if (!admission.ok) throw new Error(admission.refusal.detail);
    const refusal = thrown(() => toEvaluationRecord(admission.artifact, { f_name: 'x' }));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.values.f_name');
    expect(refusal.message).toContain('primitive 1');
  });

  it('records a diagnostic instead of sealing a PASS report when a rule reads it', () => {
    // A retained artifact whose vocabulary differs is the other source: the receipt refuses a
    // newer producer, so one compiled by an older release is admitted as it stands.
    const compiled = compile(
      JSON.stringify({
        schemaId: 'unknown_primitive_declaration',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
        rules: [
          {
            ruleId: 'r_claim',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_name',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'msg.claim',
            expr: "f_name != ''",
          },
        ],
        messages: { 'msg.claim': { en: 'Required.' } },
      }),
    );
    if (!compiled.ok) throw new Error('the unknown primitive document did not compile');
    const admission = readArtifact({
      ...compiled.schema,
      fields: [{ fieldId: 'f_name', primitive: 'stringg' }],
    });
    if (!admission.ok) throw new Error(admission.refusal.detail);
    const report = evaluate(admission.artifact, { values: { f_name: 'x' } });
    expect(report.status).not.toBe('PASS');
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ENGINE_ERROR');
    expect(JSON.stringify(report.diagnostics)).toContain('stringg');
  });
});

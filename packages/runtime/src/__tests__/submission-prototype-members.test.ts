import { describe, expect, it } from 'vitest';
import { submissionVerdict } from '../index.js';
import { auditSignatures } from '../eval/submission/index.js';
import type { CompiledField, CompiledSchema } from '../index.js';

/**
 * The submission walk reads the record's own members, not its prototype.
 *
 * A declared member named `constructor` (or `toString`) is found on `Object.prototype` when the
 * body omits it. Reading it with `record[id]` audited the prototype's function as a value the
 * body carried: the access answer refused the submission `ACCESS_DENIED`, and the signature
 * pass treated the function as a capture. Both walks now ask `Object.hasOwn` first.
 */

function schema(fields: readonly CompiledField[]): CompiledSchema {
  return {
    schemaId: 'submission_prototype_members',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
  };
}

const STRING_FIELD: CompiledField = {
  fieldId: 'constructor',
  primitive: 'string',
  control: 'text',
};

const SIGNATURE_FIELD: CompiledField = {
  fieldId: 'constructor',
  primitive: 'signature_ref',
  covers: ['f_name'],
};

describe('the write audit', () => {
  it('an omitted member named like a prototype member is absent', () => {
    const decision = submissionVerdict(
      schema([STRING_FIELD]),
      { values: {} },
      {},
      {},
      { kind: 'access', entries: [] },
    );
    expect(decision.outcome).toBe('SUBMIT');
  });

  it('still audits the member when the body carries it', () => {
    const decision = submissionVerdict(
      schema([STRING_FIELD]),
      { values: { constructor: 'claimed' } },
      {},
      {},
      { kind: 'access', entries: [] },
    );
    expect(decision.outcome).toBe('REFUSED');
    if (decision.outcome !== 'REFUSED') return;
    expect(decision.refusal.code).toBe('ACCESS_DENIED');
    expect(decision.refusal.path).toBe('$.values.constructor');
  });
});

describe('the signature audit', () => {
  it('does not collect a signature the body omits', () => {
    const refusal = auditSignatures(
      schema([SIGNATURE_FIELD]),
      { values: {} },
      { kind: 'unstated' },
    );
    expect(refusal).toBeUndefined();
  });

  it('collects the member the body actually carries', () => {
    const refusal = auditSignatures(
      schema([SIGNATURE_FIELD]),
      { values: { constructor: {} } },
      { kind: 'unstated' },
    );
    expect(refusal?.code).toBe('ENGINE_ERROR');
    expect(refusal?.path).toBe('$.values.constructor');
  });
});

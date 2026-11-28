/**
 * Attack: dropping a signature through `remove` or `null` writes.
 *
 * `test/security/signature-forgery.test.ts` covers every `EngineOperation` that carries a value
 * (`value`, `append`, `insert`) and whole-row removal (`removeRow`), while recording that `move`
 * is deliberately allowed. This suite covers the remaining value-writing spellings (`remove` and
 * `null`), which drop a signature leaf, a record that holds a signature, or an array container
 * that holds signed rows. `[ACCESS-1.2.4]` refuses any user write to a `signature_ref` whatever
 * the overlay says.
 */
import { describe, expect, it } from 'vitest';
import { createEngine, signatureBinding } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EngineOperation, WireValue } from '@azx-pbc/axiom-runtime';
import { overlay } from './support.js';

/** An overlay that grants a user every write the overlay vocabulary can grant. */
const WRITABLE = overlay([], { accessVersion: 1 });

/** A signature blob shaped as the wire contract admits it. */
function signature(name: string): Readonly<Record<string, WireValue>> {
  return {
    id: 'sig_one',
    mediaRefId: 'media_one',
    signerRole: 'SIGNER',
    signedAt: '2026-01-01T00:00:00.000Z',
    schemaVersion: 1,
    coveredTargets: [{ fieldId: 'f_name' }],
    dataHash: signatureBinding([{ target: { fieldId: 'f_name' }, value: name }], 1),
    status: 'SIGNED',
  };
}

const SCHEMA: CompiledSchema = {
  schemaId: 'security_signature_remove',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_docs',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_name' },
      fields: [
        { fieldId: 'f_name', primitive: 'string', control: 'text' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_name'],
        },
        {
          fieldId: 'f_meta',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_inner_sig',
              primitive: 'signature_ref',
              control: 'signature_capture',
              covers: ['f_name'],
            },
          ],
        },
      ],
    },
  ],
  rules: [],
};

/** One row, with the signature at both spellings the schema declares. */
function signedRow(): Readonly<Record<string, WireValue>> {
  const blob = signature('original');
  return {
    f_name: 'original',
    f_note: 'note',
    f_sig: blob,
    f_meta: { f_inner_sig: blob },
  };
}

function session() {
  return createEngine(SCHEMA, {
    input: { values: { f_docs: [signedRow()] }, overlay: WRITABLE },
    ports: {},
  });
}

/** The refusal code a user operation earns, or `committed` when the engine accepted it. */
function run(operation: EngineOperation): string {
  const engine = session();
  const outcome = engine.batch([operation]);
  return outcome.outcome === 'refused' ? outcome.code : outcome.outcome;
}

describe('a user drop of a signature is refused, whatever the operation spelling', () => {
  it.each<{ readonly name: string; readonly operation: EngineOperation }>([
    {
      name: 'remove on the signature leaf',
      operation: { kind: 'remove', ref: { fieldId: 'f_sig', rowKey: 'original' }, origin: 'user' },
    },
    {
      name: 'null on the signature leaf',
      operation: { kind: 'null', ref: { fieldId: 'f_sig', rowKey: 'original' }, origin: 'user' },
    },
    {
      name: 'remove on the record that holds a signature',
      operation: { kind: 'remove', ref: { fieldId: 'f_meta', rowKey: 'original' }, origin: 'user' },
    },
    {
      name: 'null on the record that holds a signature',
      operation: { kind: 'null', ref: { fieldId: 'f_meta', rowKey: 'original' }, origin: 'user' },
    },
    {
      name: 'remove on the array container holding a signed row',
      operation: { kind: 'remove', ref: { fieldId: 'f_docs' }, origin: 'user' },
    },
    {
      name: 'null on the array container holding a signed row',
      operation: { kind: 'null', ref: { fieldId: 'f_docs' }, origin: 'user' },
    },
  ])('refuses $name', ({ operation }) => {
    expect(run(operation)).toBe('ACCESS_DENIED');
  });

  it('commits the same drop of a member that carries no signature', () => {
    // The negative control: `remove` and `null` on a plain member are ordinary user writes, so
    // the refusals above are about the signature and not about the operations being unsupported.
    expect(
      run({ kind: 'remove', ref: { fieldId: 'f_note', rowKey: 'original' }, origin: 'user' }),
    ).toBe('committed');
    expect(
      run({ kind: 'null', ref: { fieldId: 'f_note', rowKey: 'original' }, origin: 'user' }),
    ).toBe('committed');
  });

  it('commits the same drop when the host performs it', () => {
    // The other half of the control: the origin, not the operation, is what the guard keys on.
    expect(
      run({ kind: 'remove', ref: { fieldId: 'f_sig', rowKey: 'original' }, origin: 'system' }),
    ).toBe('committed');
    expect(
      run({ kind: 'null', ref: { fieldId: 'f_sig', rowKey: 'original' }, origin: 'system' }),
    ).toBe('committed');
  });
});

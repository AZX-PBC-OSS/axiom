/**
 * Attack 5b — `signature_ref` anti-forgery.
 *
 * `[ACCESS-1.2.4]` states that a user write to a `signature_ref` is refused whatever the
 * overlay says: only the host's system-origin capture ceremony may record one. The session
 * guards a direct write and a container value that carries or drops a signature; these cases
 * probe whether a structural operation is the way around that guard.
 */
import { describe, expect, it } from 'vitest';
import { createEngine, evaluate, signatureBinding } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { at, exact, overlay } from './support.js';

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_docs',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_name' },
    fields: [
      { fieldId: 'f_name', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_sig',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_name'],
      },
    ],
  },
];

const SCHEMA: CompiledSchema = {
  schemaId: 'security_signature',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: [],
};

/** An overlay that grants a user every write the overlay vocabulary can grant. */
const WRITABLE = overlay([], { accessVersion: 1 });

/**
 * A signature blob shaped as the wire contract admits it.
 *
 * `StoredSignature` is the narrow view verification reads; a record carries the whole blob, so
 * the fixture states the record's members as values.
 */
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

/** One signed row, as the host's capture ceremony would have written it. */
function signedRow(name: string): Readonly<Record<string, WireValue>> {
  return { f_name: name, f_sig: signature(name) };
}

/** A session open over one record with a user-writable array. */
function sessionWith(rows: readonly Readonly<Record<string, WireValue>>[]) {
  return createEngine(SCHEMA, {
    input: { values: { f_docs: [...rows] }, overlay: WRITABLE },
    ports: {},
  });
}

describe('the direct routes to a signature are refused', () => {
  it('refuses a user write to the signature field itself', () => {
    const session = sessionWith([signedRow('original')]);
    const outcome = session.batch([
      {
        kind: 'value',
        ref: { fieldId: 'f_sig', rowKey: 'original' },
        value: signature('original'),
        origin: 'user',
      },
    ]);
    expect(outcome.outcome).toBe('refused');
    expect(outcome.outcome === 'refused' ? outcome.code : undefined).toBe('ACCESS_DENIED');
  });

  it('refuses a user write to a row whose value carries a signature', () => {
    const session = sessionWith([signedRow('original')]);
    const outcome = session.batch([
      {
        kind: 'value',
        ref: { fieldId: 'f_docs', rowKey: 'original' },
        value: signedRow('original'),
        origin: 'user',
      },
    ]);
    expect(outcome.outcome).toBe('refused');
    expect(outcome.outcome === 'refused' ? outcome.code : undefined).toBe('ACCESS_DENIED');
  });

  it('refuses a user write that replaces the whole list with a signed row', () => {
    const session = sessionWith([]);
    const outcome = session.batch([
      { kind: 'value', ref: { fieldId: 'f_docs' }, value: [signedRow('forged')], origin: 'user' },
    ]);
    expect(outcome.outcome).toBe('refused');
    expect(outcome.outcome === 'refused' ? outcome.code : undefined).toBe('ACCESS_DENIED');
  });
});

describe('a structural operation is a write to the members it carries', () => {
  const rowsOf = (session: ReturnType<typeof sessionWith>): readonly Record<string, unknown>[] =>
    (session.values()['f_docs'] as readonly Record<string, unknown>[]) ?? [];

  it('refuses a user append that carries a signature', () => {
    const session = sessionWith([]);
    const outcome = session.batch([
      {
        kind: 'append',
        fieldId: 'f_docs',
        origin: 'user',
        value: signedRow('forged'),
      },
    ]);
    expect(outcome.outcome).toBe('refused');
    expect(outcome.outcome === 'refused' ? outcome.code : undefined).toBe('ACCESS_DENIED');
    expect(rowsOf(session)).toEqual([]);
  });

  it('refuses a user insert that carries a signature', () => {
    const session = sessionWith([signedRow('original')]);
    const outcome = session.batch([
      {
        kind: 'insert',
        fieldId: 'f_docs',
        index: 1,
        origin: 'user',
        value: signedRow('forged'),
      },
    ]);
    expect(outcome.outcome).toBe('refused');
    expect(outcome.outcome === 'refused' ? outcome.code : undefined).toBe('ACCESS_DENIED');
    expect(rowsOf(session).map((row) => row['f_name'])).toEqual(['original']);
  });

  it('refuses a user append that reaches a signature nested inside a record member', () => {
    const nested: CompiledSchema = {
      ...SCHEMA,
      fields: [
        {
          fieldId: 'f_docs',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_name' },
          fields: [
            { fieldId: 'f_name', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_meta',
              primitive: 'record',
              fields: [
                {
                  fieldId: 'f_sig',
                  primitive: 'signature_ref',
                  control: 'signature_capture',
                  covers: ['f_name'],
                },
              ],
            },
          ],
        },
      ],
    };
    const session = createEngine(nested, {
      input: { values: { f_docs: [] }, overlay: WRITABLE },
      ports: {},
    });
    const outcome = session.batch([
      {
        kind: 'append',
        fieldId: 'f_docs',
        origin: 'user',
        value: { f_name: 'forged', f_meta: { f_sig: signature('forged') } },
      },
    ]);
    expect(outcome.outcome).toBe('refused');
    expect(outcome.outcome === 'refused' ? outcome.code : undefined).toBe('ACCESS_DENIED');
  });

  it('refuses a user append to a write_only container that carries a signature', () => {
    const session = createEngine(SCHEMA, {
      input: { values: { f_docs: [] }, overlay: overlay([exact('f_docs', 'write_only')]) },
      ports: {},
    });
    const outcome = session.batch([
      { kind: 'append', fieldId: 'f_docs', origin: 'user', value: signedRow('forged') },
    ]);
    expect(outcome.outcome).toBe('refused');
    expect(outcome.outcome === 'refused' ? outcome.code : undefined).toBe('ACCESS_DENIED');
  });

  it('refuses a malformed signature as an invalid value, never a commit', () => {
    const session = sessionWith([]);
    const outcome = session.batch([
      {
        kind: 'append',
        fieldId: 'f_docs',
        origin: 'user',
        value: { f_name: 'bad', f_sig: { id: 'not-a-signature' } },
      },
    ]);
    expect(outcome.outcome).toBe('refused');
    expect(outcome.outcome === 'refused' ? outcome.code : undefined).toBe('INVALID_VALUE');
    expect(rowsOf(session)).toEqual([]);
  });

  it('refuses a user removeRow that drops a row whose signature is nested', () => {
    const nested: CompiledSchema = {
      ...SCHEMA,
      fields: [
        {
          fieldId: 'f_docs',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_name' },
          fields: [
            { fieldId: 'f_name', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_meta',
              primitive: 'record',
              fields: [
                {
                  fieldId: 'f_sig',
                  primitive: 'signature_ref',
                  control: 'signature_capture',
                  covers: ['f_name'],
                },
              ],
            },
          ],
        },
      ],
    };
    const session = createEngine(nested, {
      input: {
        values: {
          f_docs: [{ f_name: 'original', f_meta: { f_sig: signature('original') } }],
        },
        overlay: WRITABLE,
      },
      ports: {},
    });
    const outcome = session.batch([
      { kind: 'removeRow', fieldId: 'f_docs', rowKey: 'original', origin: 'user' },
    ]);
    expect(outcome.outcome).toBe('refused');
    expect(outcome.outcome === 'refused' ? outcome.code : undefined).toBe('ACCESS_DENIED');
  });

  it('leaves move alone: a signed row may be reordered', () => {
    const session = sessionWith([signedRow('original'), { f_name: 'other' }]);
    const outcome = session.batch([
      { kind: 'move', fieldId: 'f_docs', rowKey: 'original', toIndex: 1, origin: 'user' },
    ]);
    expect(outcome.outcome).toBe('committed');
    expect(rowsOf(session).map((row) => row['f_name'])).toEqual(['other', 'original']);
  });
});

describe('a remove is the same write to the members it drops', () => {
  const rowsOf = (session: ReturnType<typeof sessionWith>): readonly Record<string, unknown>[] =>
    (session.values()['f_docs'] as readonly Record<string, unknown>[]) ?? [];

  it('refuses a user removeRow of a signed row, naming the array', () => {
    const session = sessionWith([signedRow('original')]);
    const outcome = session.batch([
      { kind: 'removeRow', fieldId: 'f_docs', rowKey: 'original', origin: 'user' },
    ]);
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome !== 'refused') return;
    expect(outcome.code).toBe('ACCESS_DENIED');
    // The refusal names the container the caller wrote, matching the value path.
    expect(outcome.fieldId).toBe('f_docs');
    expect(rowsOf(session).map((row) => row['f_name'])).toEqual(['original']);
  });

  it('commits a system removeRow of a signed row', () => {
    const session = sessionWith([signedRow('original')]);
    const outcome = session.batch([
      { kind: 'removeRow', fieldId: 'f_docs', rowKey: 'original', origin: 'system' },
    ]);
    expect(outcome.outcome).toBe('committed');
    expect(rowsOf(session)).toEqual([]);
  });

  it('commits a user removeRow of an unsigned row', () => {
    const session = sessionWith([{ f_name: 'plain' }, signedRow('original')]);
    const outcome = session.batch([
      { kind: 'removeRow', fieldId: 'f_docs', rowKey: 'plain', origin: 'user' },
    ]);
    expect(outcome.outcome).toBe('committed');
    expect(rowsOf(session).map((row) => row['f_name'])).toEqual(['original']);
  });
});

describe('an operation that reaches no signature still commits', () => {
  const rowsOf = (session: ReturnType<typeof sessionWith>): readonly Record<string, unknown>[] =>
    (session.values()['f_docs'] as readonly Record<string, unknown>[]) ?? [];
  it('commits a user append that carries no signature', () => {
    const session = sessionWith([]);
    const outcome = session.batch([
      { kind: 'append', fieldId: 'f_docs', origin: 'user', value: { f_name: 'plain' } },
    ]);
    expect(outcome.outcome).toBe('committed');
    expect(rowsOf(session).map((row) => row['f_name'])).toEqual(['plain']);
  });

  it('commits an index-shift insert that leaves the signed row untouched', () => {
    const session = sessionWith([signedRow('original')]);
    const outcome = session.batch([
      {
        kind: 'insert',
        fieldId: 'f_docs',
        index: 0,
        origin: 'user',
        value: { f_name: 'plain' },
      },
    ]);
    expect(outcome.outcome).toBe('committed');
    const rows = rowsOf(session);
    expect(rows.map((row) => row['f_name'])).toEqual(['plain', 'original']);
    expect((rows[1]?.['f_sig'] as { dataHash?: string } | undefined)?.dataHash).toBe(
      signature('original')['dataHash'],
    );
  });
});

describe('the artifact guard the bypass avoids is real', () => {
  it('reports a forged signature as unverifiable rather than rendering it verified', () => {
    // The broken verification rule is refused by the engine's own signature-coverage guard;
    // a hand-built artifact cannot present a stored digest comparison as a verification.
    const rules: readonly CompiledRule[] = [
      {
        ruleId: 'r_verify',
        kind: 'validate' as const,
        scope: 'record' as const,
        severity: 'block' as const,
        evaluateOn: 'client' as const,
        messageKey: 'm',
        expr: {
          kind: 'compare' as const,
          op: '==' as const,
          args: [at('f_sig.dataHash'), { kind: 'call' as const, op: 'digest', args: [] }],
        },
      },
    ];
    const schema: CompiledSchema = {
      ...SCHEMA,
      rules,
      messages: { m: { en: 'verify' } },
    };
    const report = evaluate(
      schema,
      { values: { f_docs: [signedRow('original')] }, overlay: WRITABLE },
      {},
    );
    const rule = report.rules.find((result) => result.ruleId === 'r_verify');
    expect(rule?.status).not.toBe('PASS');
    expect(report.diagnostics.some((diagnostic) => diagnostic.code === 'ENGINE_ERROR')).toBe(true);
  });

  it('still refuses nothing for the system capture ceremony', () => {
    // The negative control: `system` is the one origin the guard lets write a signature.
    const session = sessionWith([]);
    const outcome = session.batch([
      { kind: 'append', fieldId: 'f_docs', origin: 'system', value: signedRow('captured') },
    ]);
    expect(outcome.outcome).toBe('committed');
  });
});

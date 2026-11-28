import { describe, expect, it } from 'vitest';
import {
  evaluate,
  exportSubmission,
  gateItemsOf,
  signatureBinding,
  verifySignature,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  StoredSignature,
} from '@azx-pbc/axiom-runtime';

/**
 * Adversarial probes at the stateless boundary: the row key the report contract admits,
 * and the companion field a `defaultCompute` override record is read from.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

function schema(rules: readonly CompiledRule[], fields: readonly CompiledField[]): CompiledSchema {
  return { schemaId: 'test_boundary', schemaVersion: 1, exprVersion: 1, fields, rules };
}

/** The one retained artifact a verification resolves by its recorded version. */
function catalogueOf(compiled: CompiledSchema): ReadonlyMap<number, CompiledSchema> {
  return new Map([[compiled.schemaVersion, compiled]]);
}

describe('the row key a report may carry', () => {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    {
      fieldId: 'f_items',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_points', primitive: 'integer', control: 'integer' },
      ],
    },
  ];
  const itemRule: CompiledRule = {
    ruleId: 'r_item',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_items',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.item',
    expr: { kind: 'path', path: '$it.f_points' },
  };

  it('refuses an empty rowKey on an access entry instead of reporting it', () => {
    // The report metaschema admits any non-empty string as a row key, so an empty one
    // projected into `report.access` would make the artifact's own output invalid.
    expect(() =>
      evaluate(
        schema([], fields),
        { values: {}, access: [{ fieldId: 'f_items', rowKey: '', access: 'hidden' }] },
        {},
      ),
    ).toThrow(/rowKey must be a non-empty string or a safe integer/);
  });

  it('refuses an empty rowKey on a redacted reference', () => {
    expect(() =>
      evaluate(
        schema([], fields),
        { values: {}, redacted: [{ fieldId: 'f_items', rowKey: '' }] },
        {},
      ),
    ).toThrow(/rowKey must be a non-empty string or a safe integer/);
  });

  it('refuses an empty rowKey before resolving a whole-array session write', () => {
    expect(() =>
      exportSubmission(
        schema([], fields),
        {
          values: { f_items: [] },
          redacted: [{ fieldId: 'f_items', rowKey: '' }],
          sessionWrites: [{ fieldId: 'f_items' }],
        },
        {},
      ),
    ).toThrow(/rowKey must be a non-empty string or a safe integer/);
  });

  it('fails an item rule closed when a row carries an empty natural key', () => {
    // A row the engine cannot name cannot carry a result: reporting it
    // under `""` would put a key in the report that its metaschema refuses.
    const report = evaluate(
      schema([itemRule], fields),
      { values: { f_items: [{ f_code: '', f_points: 1 }] } },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    // An empty key names no row: the identity failure names the array and the reason, and no
    // result carries a key the report metaschema would refuse.
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ROW_IDENTITY');
    expect(report.rules[0]?.rowKey).toBeUndefined();
  });
});

describe('the companion field of a computed default', () => {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_panel',
      primitive: 'record',
      fields: [
        {
          fieldId: 'f_override',
          primitive: 'record',
          fields: [{ fieldId: 'f_override_reason', primitive: 'string', control: 'text' }],
        },
      ],
    },
  ];
  const rule: CompiledRule = {
    ruleId: 'r_note_default',
    kind: 'defaultCompute',
    scope: 'field',
    fieldId: 'f_note',
    overrideFieldId: 'f_override',
    evaluateOn: 'client',
    expr: { kind: 'literal', domain: 'string', value: 'draft' },
  };

  it('reads a companion declared inside a record by its fieldId, not its path', () => {
    // A fieldId names a declaration, which is not always the path it sits at; an override
    // stored inside a record is still the companion the rule declares.
    const withOverride = evaluate(
      schema([rule], fields),
      {
        values: {
          f_note: 'kept',
          f_panel: { f_override: { f_override_reason: 'REVIEW' } },
        },
      },
      {},
    );
    expect(withOverride.rules[0]?.status).toBe('PASS');
    expect(withOverride.rules[0]?.value).toBe('kept');
    expect(withOverride.diagnostics).toEqual([]);

    const withoutOverride = evaluate(
      schema([rule], fields),
      { values: { f_note: 'kept', f_panel: {} } },
      {},
    );
    expect(withoutOverride.rules[0]?.status).toBe('PASS');
    expect(withoutOverride.rules[0]?.value).toBe('draft');
  });

  it('reports no engine error for a default that names a field no declaration carries', () => {
    // A hand-built artifact cannot be compiled, so the runtime has to fail closed rather
    // than answer the default: the companion it names does not exist.
    const broken = { ...rule, overrideFieldId: 'f_nowhere' };
    const report = evaluate(schema([broken], fields), { values: { f_note: 'kept' } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.rules[0]?.value).toBeNull();
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(['ENGINE_ERROR']);
  });
});

describe('a gate item that only asks presence of a refused field', () => {
  const presenceFields: readonly CompiledField[] = [
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
  ];

  it('records the refusal the read made, whatever its answer', () => {
    // answers presence from the record, but the read still consults the
    // overlay; the gate's policy is what decides whether that diagnostic blocks it.
    const rule: CompiledRule = {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'gate.blocked',
      expr: TRUE,
      gate: {
        hard: false,
        items: [
          {
            itemId: 'g_present',
            messageKey: 'gate.present',
            expr: { kind: 'call', op: 'present', args: [{ kind: 'path', path: 'f_note' }] },
          },
        ],
      },
    };
    const report = evaluate(
      schema([rule], presenceFields),
      { values: { f_note: 'x' }, access: [{ fieldId: 'f_note', access: 'masked' }] },
      {},
    );
    expect(gateItemsOf(report.gates?.['r_gate'])[0]?.status).toBe('PASS');
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ACCESS_DENIED');
    // The declared default is `block`, so the gate fails closed.
    expect(report.rules[0]?.status).toBe('FAIL');
  });
});

describe('a comparison against a stored `dataHash`', () => {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_hash', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_amount'],
    },
  ];
  const SIGNATURE = {
    id: 'sig_01',
    mediaRefId: 'media_01',
    signerRole: 'OPERATOR',
    signedAt: '2026-11-20T14:06:00.000Z',
    schemaVersion: 1,
    coveredTargets: [{ fieldId: 'f_amount' }],
    dataHash: 'a'.repeat(64),
    status: 'SIGNED',
  };
  const path = (name: string): ExprNode => ({ kind: 'path', path: name });
  const equal = (left: ExprNode, right: ExprNode): ExprNode => ({
    kind: 'compare',
    op: '==',
    args: [left, right],
  });
  const digest = (version: ExprNode): ExprNode => ({
    kind: 'call',
    op: 'digest',
    args: [{ kind: 'list', items: [path('f_amount')] }, version],
  });
  const verifier = (expr: ExprNode): CompiledRule => ({
    ruleId: 'r_verify',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_signature',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.signature',
    expr,
  });
  const VALUES = { f_amount: '5', f_hash: 'a'.repeat(64), f_signature: SIGNATURE };

  it('fails closed when a computed field stands in for the digest', () => {
    // A hand-built artifact can reach the runtime without the compiler's coverage check. The
    // comparison names no digest, so nothing proves which targets it recomputed; the rule is
    // refused rather than comparing two stored hashes and calling the result verification.
    const report = evaluate(
      schema([verifier(equal(path('f_hash'), path('f_signature.dataHash')))], fields),
      { values: VALUES },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toEqual([
      expect.objectContaining({ code: 'ENGINE_ERROR', ruleId: 'r_verify' }),
    ]);
  });

  it('evaluates the digest form instead of refusing it', () => {
    const report = evaluate(
      schema(
        [verifier(equal(digest(path('context.schema_version')), path('f_signature.dataHash')))],
        fields,
      ),
      { values: VALUES },
      {},
    );
    // The stored digest is not the one this record produces, so the rule fails on its value —
    // which is the rule doing its job, not the engine refusing the expression.
    expect(report.rules[0]?.status).toBe('FAIL');
    expect(report.diagnostics).toEqual([]);
  });
});

describe('what a verified signature binds', () => {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_amount'],
    },
  ];
  const binding = signatureBinding([{ target: { fieldId: 'f_amount' }, value: '5' }], 1);

  it('binds the covered values and nothing about the signature’s own metadata', () => {
    // The digest is over `(coveredTargets, valueDigest, schemaVersion)`. `status`, `signerRole`,
    // `signedAt`, `id` and `mediaRefId` are the blob's and the record's claims about the
    // signer, not bytes the signature binds, so verification answers "do the covered values
    // still match this digest" and leaves "may this signature be relied on" to the host.
    const stored: StoredSignature = {
      coveredTargets: [{ fieldId: 'f_amount' }],
      schemaVersion: 1,
      dataHash: binding,
    };
    expect(
      verifySignature(
        catalogueOf(schema([], fields)),
        { values: { f_amount: '5' } },
        'f_signature',
        stored,
      ),
    ).toEqual({ kind: 'verified', dataHash: binding });
    // Editing a covered value is what verification refuses.
    expect(
      verifySignature(
        catalogueOf(schema([], fields)),
        { values: { f_amount: '6' } },
        'f_signature',
        stored,
      ),
    ).toMatchObject({ kind: 'tampered' });
  });
});

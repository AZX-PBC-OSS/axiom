import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  canonicalizeDecimalText,
  canonicalizeRestricted,
  createCancellationPort,
  createEngine,
  evaluateForm,
  evaluateSubmission,
  exportSubmission,
  fieldKey,
  normalizeDecimalString,
  projectSubmission,
  submissionVerdict,
  toContextRootKey,
  toWireValue,
  tryExportSubmission,
  tryProjectSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  AddressValue,
  BoundaryRefusal,
  CancellationSignal,
  CompiledSchema,
  CoordinateValue,
  DecimalString,
  DurationValue,
  Engine,
  EvaluationEnv,
  EvaluationEnvDocument,
  EvaluationInput,
  ExportedRowIdentity,
  HostAbortSignal,
  LookupPort,
  MoneyValue,
  NaturalRowIdentity,
  QuantityValue,
  SubmissionDecision,
  SubmissionExportResult,
  SubmissionRowIdentity,
  TimeslotValue,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { tryExportSubmission as narrowTryExportSubmission } from '@azx-pbc/axiom-runtime/evaluate';
import type {
  EvaluationEnvDocument as NarrowEvaluationEnvDocument,
  ExportedRowIdentity as NarrowExportedRowIdentity,
  HostAbortSignal as NarrowHostAbortSignal,
  NaturalRowIdentity as NarrowNaturalRowIdentity,
  SubmissionExportResult as NarrowSubmissionExportResult,
  SubmissionRowIdentity as NarrowSubmissionRowIdentity,
} from '@azx-pbc/axiom-runtime/evaluate';
import { MemoryLookupStore, resolveDatasetPins } from '@azx-pbc/axiom-runtime/lookup';
import type {
  BoundDatasetPin,
  MissedDatasetPin,
  ResolvedDatasetPin,
} from '@azx-pbc/axiom-runtime/lookup';
import { sealsPerformed } from '@azx-pbc/axiom-runtime/testing';
import { restoreProperty } from '../../../../test/support/properties.js';

/** Standard recursive JSON value shape used to prove wire type alias assignability. */
type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

function makeIdFactory(prefix = 'id'): () => string {
  let count = 0;
  return () => {
    count += 1;
    return `${prefix}_${String(count)}`;
  };
}

const ASSIGNED_SCHEMA: CompiledSchema = {
  schemaId: 'export_contracts_assigned',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_title', primitive: 'string', control: 'text' },
    { fieldId: 'f_readonly', primitive: 'string', control: 'text' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_item', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_secret', primitive: 'string', control: 'text' },
      ],
    },
    {
      fieldId: 'f_tags',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
    },
  ],
};

const NATURAL_SCHEMA: CompiledSchema = {
  schemaId: 'export_contracts_natural',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_z_masked', primitive: 'string', control: 'text' },
    { fieldId: 'f_a_masked', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
      ],
    },
    {
      fieldId: 'f_int_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_label', primitive: 'string', control: 'text' },
      ],
    },
  ],
};

const SIGNATURE_SCHEMA: CompiledSchema = {
  schemaId: 'export_contracts_signature',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_sig',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_secret'],
    },
  ],
};

const VALID_SIGNATURE: WireRecord = {
  id: 'sig_1',
  mediaRefId: 'media_1',
  signerRole: 'SIGNER',
  signedAt: '2026-03-01T12:00:00.000Z',
  schemaVersion: 1,
  dataHash: 'a'.repeat(64),
  status: 'SIGNED',
  coveredTargets: [{ fieldId: 'f_secret' }],
};

describe('wire value type aliases and narrowed export contracts', () => {
  it('makes all six closed wire value shapes assignable to JsonValue, WireValue, and WireRecord', () => {
    expectTypeOf<MoneyValue>().toExtend<JsonValue>();
    expectTypeOf<QuantityValue>().toExtend<JsonValue>();
    expectTypeOf<TimeslotValue>().toExtend<JsonValue>();
    expectTypeOf<DurationValue>().toExtend<JsonValue>();
    expectTypeOf<AddressValue>().toExtend<JsonValue>();
    expectTypeOf<CoordinateValue>().toExtend<JsonValue>();

    expectTypeOf<MoneyValue>().toExtend<WireValue>();
    expectTypeOf<QuantityValue>().toExtend<WireValue>();
    expectTypeOf<TimeslotValue>().toExtend<WireValue>();
    expectTypeOf<DurationValue>().toExtend<WireValue>();
    expectTypeOf<AddressValue>().toExtend<WireValue>();
    expectTypeOf<CoordinateValue>().toExtend<WireValue>();

    expectTypeOf<MoneyValue>().toExtend<WireRecord>();
    expectTypeOf<QuantityValue>().toExtend<WireRecord>();
    expectTypeOf<TimeslotValue>().toExtend<WireRecord>();
    expectTypeOf<DurationValue>().toExtend<WireRecord>();
    expectTypeOf<AddressValue>().toExtend<WireRecord>();
    expectTypeOf<CoordinateValue>().toExtend<WireRecord>();

    expectTypeOf<WireRecord>().toExtend<JsonValue>();
    expectTypeOf<WireValue>().toExtend<JsonValue>();
  });

  it('narrows projectSubmission, exportSubmission, Engine.exportSubmission, and SubmissionDecision.SUBMIT.values to WireRecord', () => {
    expectTypeOf<ReturnType<typeof projectSubmission>>().toEqualTypeOf<WireRecord>();
    expectTypeOf<ReturnType<typeof exportSubmission>>().toEqualTypeOf<WireRecord>();
    expectTypeOf<ReturnType<Engine['exportSubmission']>>().toEqualTypeOf<WireRecord>();
    expectTypeOf<
      Extract<SubmissionDecision, { readonly outcome: 'SUBMIT' }>['values']
    >().toEqualTypeOf<WireRecord>();
    expectTypeOf<SubmissionExportResult>().toEqualTypeOf<NarrowSubmissionExportResult>();
    expectTypeOf<NaturalRowIdentity>().toEqualTypeOf<NarrowNaturalRowIdentity>();
    expectTypeOf<ExportedRowIdentity>().toEqualTypeOf<NarrowExportedRowIdentity>();
    expectTypeOf<SubmissionRowIdentity>().toEqualTypeOf<NarrowSubmissionRowIdentity>();
    expectTypeOf<
      Extract<SubmissionExportResult, { readonly ok: true }>['rowIdentity']
    >().toEqualTypeOf<SubmissionRowIdentity>();
    expectTypeOf<
      Extract<SubmissionExportResult, { readonly ok: true }>['values']
    >().toEqualTypeOf<WireRecord>();
    expectTypeOf<
      Extract<SubmissionExportResult, { readonly ok: false }>['refusal']
    >().toEqualTypeOf<BoundaryRefusal>();
  });
});

describe('tryProjectSubmission, tryExportSubmission, Engine.tryExportSubmission, and Engine.rowManifest(options?)', () => {
  it('returns aligned values, rowManifest, and sorted withheld keys in one walk', () => {
    const engine = createEngine(ASSIGNED_SCHEMA, {
      input: {
        values: {
          f_title: 'Order',
          f_readonly: 'ServerNote',
          f_secret: 'TOP-SECRET',
          f_rows: [
            { f_item: 'First', f_row_secret: 'S1' },
            { f_item: 'Second', f_row_secret: 'S2' },
          ],
          f_tags: ['alpha', 'beta'],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [
            { kind: 'exact', match: 'f_readonly', access: 'read_only' },
            { kind: 'exact', match: 'f_secret', access: 'masked' },
            {
              kind: 'exact',
              match: fieldKey({ fieldId: 'f_rows', rowKey: 'id_2' }),
              access: 'read_only',
            },
            { kind: 'exact', match: 'f_row_secret', access: 'masked' },
          ],
        },
      },
      identity: {
        f_rows: ['id_1', 'id_2'],
        f_tags: ['t_1', 't_2'],
      },
      ports: { idFactory: makeIdFactory('next') },
    });

    const full = engine.tryExportSubmission();
    expect(full).toEqual({
      ok: true,
      values: {
        f_title: 'Order',
        f_readonly: 'ServerNote',
        f_rows: [{ f_item: 'First' }, { f_item: 'Second' }],
        f_tags: ['alpha', 'beta'],
      },
      rowManifest: {
        f_rows: ['id_1', 'id_2'],
        f_tags: ['t_1', 't_2'],
      },
      rowIdentity: {
        f_rows: { mode: 'assigned', keys: ['id_1', 'id_2'] },
        f_tags: { mode: 'assigned', keys: ['t_1', 't_2'] },
      },
      withheld: [
        fieldKey({ fieldId: 'f_row_secret', rowKey: 'id_1' }),
        fieldKey({ fieldId: 'f_row_secret', rowKey: 'id_2' }),
        'f_secret',
      ],
    });

    // Writable-only omits read_only fields and rows without marking them withheld.
    const writable = engine.tryExportSubmission({ writableOnly: true });
    expect(writable).toEqual({
      ok: true,
      values: {
        f_title: 'Order',
        f_rows: [{ f_item: 'First' }],
        f_tags: ['alpha', 'beta'],
      },
      rowManifest: {
        f_rows: ['id_1'],
        f_tags: ['t_1', 't_2'],
      },
      rowIdentity: {
        f_rows: { mode: 'assigned', keys: ['id_1'] },
        f_tags: { mode: 'assigned', keys: ['t_1', 't_2'] },
      },
      withheld: [fieldKey({ fieldId: 'f_row_secret', rowKey: 'id_1' }), 'f_secret'],
    });

    // Unfiltered session persistence manifest keeps all assigned rows; writableOnly aligns 1:1.
    expect(engine.rowManifest()).toEqual({
      f_rows: ['id_1', 'id_2'],
      f_tags: ['t_1', 't_2'],
    });
    expect(engine.rowManifest({})).toEqual({
      f_rows: ['id_1', 'id_2'],
      f_tags: ['t_1', 't_2'],
    });
    expect(engine.rowManifest({ writableOnly: false })).toEqual({
      f_rows: ['id_1', 'id_2'],
      f_tags: ['t_1', 't_2'],
    });
    expect(engine.rowManifest({ writableOnly: undefined })).toEqual({
      f_rows: ['id_1', 'id_2'],
      f_tags: ['t_1', 't_2'],
    });
    expect(engine.rowManifest({ writableOnly: true })).toEqual({
      f_rows: ['id_1'],
      f_tags: ['t_1', 't_2'],
    });
  });

  it('omits withheld or non-writable assigned arrays from rowManifest without leaking ids', () => {
    const engine = createEngine(ASSIGNED_SCHEMA, {
      input: {
        values: {
          f_rows: [{ f_item: 'HiddenRow', f_row_secret: 'S' }],
          f_tags: ['secret-tag'],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [
            { kind: 'exact', match: 'f_rows', access: 'hidden' },
            { kind: 'exact', match: 'f_tags', access: 'read_only' },
          ],
        },
      },
      identity: {
        f_rows: ['secret_row_id'],
        f_tags: ['tag_id_1'],
      },
      ports: { idFactory: makeIdFactory('next') },
    });

    const writable = engine.tryExportSubmission({ writableOnly: true });
    expect(writable).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: ['f_rows'],
    });
    expect(canonicalizeRestricted(writable)).not.toContain('secret_row_id');
    expect(engine.rowManifest({ writableOnly: true })).toEqual({});
    // Default unfiltered persistence door retains both manifests for lossless draft replay.
    expect(engine.rowManifest()).toEqual({
      f_rows: ['secret_row_id'],
      f_tags: ['tag_id_1'],
    });
  });

  it('never adds natural-key arrays to Engine.rowManifest or tryExportSubmission.rowManifest', () => {
    const engine = createEngine(NATURAL_SCHEMA, {
      input: {
        values: {
          f_rows: [{ f_key: 'k1', f_note: 'ok' }],
          f_int_rows: [{ f_code: 7, f_label: 'seven' }],
        },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
    });
    expect(engine.rowManifest()).toEqual({});
    expect(engine.rowManifest({ writableOnly: true })).toEqual({});
    const exported = engine.tryExportSubmission({ writableOnly: true });
    expect(exported.ok).toBe(true);
    if (exported.ok) {
      expect(exported.rowManifest).toEqual({});
      // The rows those arrays export are named by the export-aligned map instead.
      expect(exported.rowIdentity).toEqual({
        f_rows: { mode: 'natural', rows: [{ kind: 'key', rowKey: 'k1' }] },
        f_int_rows: { mode: 'natural', rows: [{ kind: 'key', rowKey: 7 }] },
      });
    }
  });

  it('exposes the exported record row identity on the engine, matching both export doors', () => {
    const engine = createEngine(NATURAL_SCHEMA, {
      input: {
        values: {
          f_rows: [
            { f_key: 'renamed', f_note: 'ok' },
            { f_key: 'k1', f_note: 'also ok' },
          ],
          f_int_rows: [{ f_code: 7, f_label: 'seven' }],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [
            { kind: 'exact', match: 'f_label', access: 'read_only' },
            {
              kind: 'exact',
              match: fieldKey({ fieldId: 'f_rows', rowKey: 'k1' }),
              access: 'read_only',
            },
          ],
        },
      },
    });

    const before = sealsPerformed();
    const identity = engine.rowIdentity();
    // The identity is read off committed state; it evaluates and seals nothing.
    expect(sealsPerformed() - before).toBe(0);
    // The counter is live in this fixture, so the zero above is a reading rather than a dead hook:
    // asking for the sealed report is exactly what it counts.
    const beforeSeal = sealsPerformed();
    engine.report();
    expect(sealsPerformed() - beforeSeal).toBe(1);
    expect(identity).toEqual({
      f_rows: {
        mode: 'natural',
        rows: [
          { kind: 'key', rowKey: 'renamed' },
          { kind: 'key', rowKey: 'k1' },
        ],
      },
      f_int_rows: { mode: 'natural', rows: [{ kind: 'key', rowKey: 7 }] },
    });

    for (const writableOnly of [false, true]) {
      const exported = engine.tryExportSubmission({ writableOnly });
      expect(exported.ok).toBe(true);
      if (exported.ok) expect(exported.rowIdentity).toEqual(engine.rowIdentity({ writableOnly }));
    }

    // A row the principal may not write is the server's row rather than this body's, so the
    // writable body exports one line and the identity map names one line with it.
    expect(engine.rowIdentity({ writableOnly: true })).toEqual({
      f_rows: { mode: 'natural', rows: [{ kind: 'key', rowKey: 'renamed' }] },
      f_int_rows: { mode: 'natural', rows: [{ kind: 'key', rowKey: 7 }] },
    });
  });

  it('freezes every exported row identity entry, key list, and natural row descriptor', () => {
    const compiled: CompiledSchema = {
      schemaId: 'export_contracts_frozen_row_identity',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_assigned',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'string' },
        },
        {
          fieldId: 'f_natural',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
        },
      ],
      rules: [],
    };
    const result = tryExportSubmission(
      compiled,
      { values: { f_assigned: ['a'], f_natural: [{ f_key: 'k1' }] } },
      {},
      { assignedRowKeys: () => ['id-1'] },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const assigned = result.rowIdentity['f_assigned'];
    const natural = result.rowIdentity['f_natural'];
    expect(assigned?.mode).toBe('assigned');
    expect(natural?.mode).toBe('natural');
    if (assigned?.mode !== 'assigned' || natural?.mode !== 'natural') return;
    expect(Object.isFrozen(assigned)).toBe(true);
    expect(Object.isFrozen(assigned.keys)).toBe(true);
    expect(Object.isFrozen(natural)).toBe(true);
    expect(Object.isFrozen(natural.rows)).toBe(true);
    expect(natural.rows).toHaveLength(1);
    expect(natural.rows.every((row) => Object.isFrozen(row))).toBe(true);
  });

  it('returns { ok: false, refusal } for signature coverage exclusions and boundary refusals on all try doors', () => {
    const input: EvaluationInput = {
      values: { f_secret: 'hidden', f_sig: VALID_SIGNATURE },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
      },
    };

    const rootResult = tryExportSubmission(SIGNATURE_SCHEMA, input);
    const narrowResult = narrowTryExportSubmission(SIGNATURE_SCHEMA, input);
    const engine = createEngine(SIGNATURE_SCHEMA, { input });
    const engineResult = engine.tryExportSubmission();
    const form = evaluateForm(SIGNATURE_SCHEMA, input);
    const projectResult = tryProjectSubmission(SIGNATURE_SCHEMA, input, {
      report: form.report,
      access: form.access.snapshotAccess(),
    });

    for (const res of [rootResult, narrowResult, engineResult, projectResult]) {
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.refusal.code).toBe('SIGNATURE_COVER_EXCLUDED');
        expect(res.refusal.path).toBe('$.values.f_sig');
      }
    }

    // Passing `assignedRowKeys` directly to `tryProjectSubmission` returns a BoundaryRefusal.
    const badOptions = tryProjectSubmission(
      SIGNATURE_SCHEMA,
      { values: {} },
      { report: form.report, access: form.access.snapshotAccess() },
      { assignedRowKeys: () => [] } as unknown as { readonly writableOnly?: boolean },
    );
    expect(badOptions.ok).toBe(false);
    if (!badOptions.ok) {
      expect(badOptions.refusal.code).toBe('ENGINE_ERROR');
    }

    // Invalid wire values return a structured BoundaryRefusal on tryExportSubmission.
    const badValue = tryExportSubmission(ASSIGNED_SCHEMA, {
      values: { f_title: 123 },
    });
    expect(badValue.ok).toBe(false);
    if (!badValue.ok) {
      expect(badValue.refusal.code).toBe('ENGINE_ERROR');
      expect(badValue.refusal.path).toBe('$.values.f_title');
    }
  });
});

describe('lookup pin types, EvaluationEnvDocument, and SubmissionEnvGuard', () => {
  it('exports BoundDatasetPin and MissedDatasetPin for cast-free narrowing of ResolvedDatasetPin', () => {
    expectTypeOf<ResolvedDatasetPin>().toEqualTypeOf<BoundDatasetPin | MissedDatasetPin>();

    const schema: CompiledSchema = {
      schemaId: 'pin_test',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_code', primitive: 'string', control: 'text' }],
      datasets: [
        { tableId: 't_found', tableVersion: 1, sha256: 'a'.repeat(64) },
        { tableId: 't_missing', tableVersion: 1, sha256: 'b'.repeat(64) },
      ],
    };

    const pins = resolveDatasetPins(schema, [
      {
        tableId: 't_found',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: ['A'],
      },
    ]);

    const bound: BoundDatasetPin[] = [];
    const missed: MissedDatasetPin[] = [];
    for (const pin of pins) {
      if ('reason' in pin) {
        missed.push(pin);
      } else {
        bound.push(pin);
      }
    }

    expect(bound).toHaveLength(1);
    expect(bound[0]?.tableId).toBe('t_found');
    expect(bound[0]?.tableSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(missed).toEqual([{ tableId: 't_missing', reason: 'missing_table' }]);
  });

  it('enforces EvaluationEnvDocument on submissionVerdict and SubmissionEnvGuard on evaluateSubmission', () => {
    expectTypeOf<EvaluationEnvDocument>().toEqualTypeOf<
      Omit<EvaluationEnv, 'lookup'> & { readonly lookup?: never }
    >();
    expectTypeOf<EvaluationEnvDocument>().toEqualTypeOf<NarrowEvaluationEnvDocument>();

    const compiled: CompiledSchema = {
      schemaId: 'env_guard_test',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_x', primitive: 'string', control: 'text' }],
    };

    const docEnv: EvaluationEnvDocument = { tier: 'client', recordDate: '2026-03-01' };
    const untrustedEnv: unknown = JSON.parse('{"tier":"client"}');
    const openRecordEnv: Record<string, unknown> = { tier: 'client' };
    const lookup: LookupPort = new MemoryLookupStore([]);
    const fullEnv: EvaluationEnv = { tier: 'client', lookup };

    // Valid callers compile and succeed at runtime.
    expect(submissionVerdict(compiled, { values: { f_x: 'ok' } }, docEnv).outcome).toBe('SUBMIT');
    expect(evaluateSubmission(compiled, { values: { f_x: 'ok' } }).outcome).toBe('evaluated');
    expect(evaluateSubmission(compiled, { values: { f_x: 'ok' } }, docEnv).outcome).toBe(
      'evaluated',
    );
    expect(evaluateSubmission(compiled, { values: { f_x: 'ok' } }, untrustedEnv).outcome).toBe(
      'evaluated',
    );
    expect(evaluateSubmission(compiled, { values: { f_x: 'ok' } }, openRecordEnv).outcome).toBe(
      'evaluated',
    );

    // Compile-time rejection of `{ lookup }` and `EvaluationEnv` on both submission doors.
    const checkRejections = (): void => {
      // @ts-expect-error -- `lookup` is a host port and must be passed on `authority.lookup`
      submissionVerdict(compiled, { values: {} }, { lookup });
      // @ts-expect-error -- `EvaluationEnv` may carry `lookup` and is rejected by `EvaluationEnvDocument`
      submissionVerdict(compiled, { values: {} }, fullEnv);
      // @ts-expect-error -- `SubmissionEnvGuard` statically rejects `{ lookup }`
      evaluateSubmission(compiled, { values: {} }, { lookup });
      // @ts-expect-error -- `SubmissionEnvGuard` statically rejects `EvaluationEnv`
      evaluateSubmission(compiled, { values: {} }, fullEnv);
    };
    expect(typeof checkRejections).toBe('function');

    // Untrusted JSON containing `lookup` is still refused at runtime by the boundary reader.
    const untrustedWithLookup: unknown = { tier: 'client', lookup };
    const refused = evaluateSubmission(compiled, { values: {} }, untrustedWithLookup);
    expect(refused.outcome).toBe('refused');
  });
});

describe('normalizeDecimalString and toContextRootKey', () => {
  it.each([
    ['51.454500000', '51.4545'],
    ['10.00', '10'],
    ['0.50', '0.5'],
    ['-0.500', '-0.5'],
    ['-0', '0'],
    ['-0.0', '0'],
    ['-0.00', '0'],
    ['0.000', '0'],
    ['0', '0'],
    ['100', '100'],
    ['9007199254740993.000', '9007199254740993'],
    [
      '0.100000000000000000000000000000000000000000100',
      '0.1000000000000000000000000000000000000000001',
    ],
  ] as const)('normalizes %s to canonical DecimalString %s', (input, expected) => {
    const normalized = normalizeDecimalString(input);
    expectTypeOf(normalized).toEqualTypeOf<DecimalString | undefined>();
    expect(normalized).toBe(expected);
    expect(canonicalizeDecimalText(input)).toBe(expected);
    expect(toWireValue(normalized, '$.f', { primitive: 'decimal' })).toBe(expected);
  });

  it.each([
    '',
    ' 1',
    '1 ',
    '+1',
    '1e5',
    '01',
    '00',
    '1.',
    '.5',
    'NaN',
    'Infinity',
    '1,5',
    '--1',
  ] as const)('returns undefined without throwing for non-fixed-decimal text %s', (invalid) => {
    expect(normalizeDecimalString(invalid)).toBeUndefined();
  });

  it('returns undefined for non-string inputs and leaves toWireValue strict', () => {
    expect(Reflect.apply(normalizeDecimalString, undefined, [42])).toBeUndefined();
    expect(Reflect.apply(normalizeDecimalString, undefined, [null])).toBeUndefined();
    // Wire ingestion never silently normalizes non-canonical decimal text.
    expect(() => toWireValue('1.50', '$.f', { primitive: 'decimal' })).toThrow(
      /not canonical decimal text/,
    );
    expect(() => toWireValue('-0.0', '$.f', { primitive: 'decimal' })).toThrow(
      /not canonical decimal text/,
    );
  });

  it.each([
    ['context.org', 'org'],
    ['context.org.tier', 'org.tier'],
    ['context.context.org', 'context.org'],
    ['org', 'org'],
    ['org.tier', 'org.tier'],
    ['context', 'context'],
    ['context.', ''],
    ['my_context.org', 'my_context.org'],
    ['', ''],
  ] as const)('toContextRootKey(%j) -> %j', (input, expected) => {
    expect(toContextRootKey(input)).toBe(expected);
  });

  it('does not mutate authored ContextRoot objects', () => {
    const root = Object.freeze({ path: 'context.org.tier', primitive: 'string' as const });
    expect(toContextRootKey(root.path)).toBe('org.tier');
    expect(root.path).toBe('context.org.tier');
  });
});

describe('HostAbortSignal and CancellationSignal.abortSignal bridge', () => {
  it('re-exports HostAbortSignal from root and ./evaluate and admits platform AbortSignal', () => {
    expectTypeOf<HostAbortSignal>().toEqualTypeOf<NarrowHostAbortSignal>();
    expectTypeOf<AbortSignal>().toExtend<HostAbortSignal>();
    expectTypeOf<CancellationSignal['abortSignal']>().toEqualTypeOf<HostAbortSignal | undefined>();
  });

  it('backs CancellationSignal.abortSignal with a real platform AbortSignal and aborts it on cancel', () => {
    const port = createCancellationPort();
    const first = port.begin();
    expect(first.abortSignal).toBeDefined();
    expect(first.abortSignal).toBeInstanceOf(AbortSignal);
    expect(first.abortSignal?.aborted).toBe(false);

    const events: string[] = [];
    first.abortSignal?.addEventListener('abort', () => {
      events.push(`native:${String(first.aborted)}:${String(first.abortSignal?.aborted)}`);
    });
    first.onAbort(() => {
      events.push(`onAbort:${String(first.aborted)}:${String(first.abortSignal?.aborted)}`);
    });

    // Superseding via `begin()` aborts the real platform AbortSignal before invoking onAbort.
    const second = port.begin();
    expect(first.aborted).toBe(true);
    expect(first.abortSignal?.aborted).toBe(true);
    expect(second.aborted).toBe(false);
    expect(second.abortSignal).toBeInstanceOf(AbortSignal);
    expect(second.abortSignal?.aborted).toBe(false);
    expect(events).toEqual(['native:true:true', 'onAbort:true:true']);

    // Direct `abort()` also aborts the backing platform AbortSignal.
    let secondNativeFired = 0;
    second.abortSignal?.addEventListener('abort', () => {
      secondNativeFired += 1;
    });
    second.abort();
    second.abort();
    expect(second.aborted).toBe(true);
    expect(second.abortSignal?.aborted).toBe(true);
    expect(secondNativeFired).toBe(1);
  });

  it('leaves abortSignal honestly undefined on bare Hermes runtimes without globalThis.AbortController', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'AbortController');
    Object.defineProperty(globalThis, 'AbortController', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      const port = createCancellationPort();
      const first = port.begin();
      expect(first.abortSignal).toBeUndefined();
      expect(Object.hasOwn(first, 'abortSignal')).toBe(false);

      let abortedViaListener = false;
      first.onAbort(() => {
        abortedViaListener = true;
      });
      const second = port.begin();
      expect(first.aborted).toBe(true);
      expect(abortedViaListener).toBe(true);
      expect(second.abortSignal).toBeUndefined();
      expect(second.aborted).toBe(false);
      second.abort();
      expect(second.aborted).toBe(true);
    } finally {
      restoreProperty(globalThis, 'AbortController', descriptor);
    }
  });
});

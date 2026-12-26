import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AxiomError,
  JsonIngestError,
  RUNTIME_DIAGNOSTIC_CODES,
  canonicalizeRestricted,
  createEngine,
  describeFormState,
  diagnosticDoc,
  evaluate,
  evaluateExpr,
  evaluateGate,
  evaluateSubmission,
  explain,
  exportSubmission,
  findUnattestedWriteOnly,
  gateInputHash,
  isRuntimeDiagnosticCode,
  signatureBinding,
  tryCanonicalizeRestricted,
  tryDescribeFormState,
  tryEvaluateGate,
  tryEvaluateSubmission,
  tryExportSubmission,
  tryFieldRef,
  tryParseRestrictedJson,
  verifySignature,
} from '@azx-pbc/axiom-runtime';
import {
  findUnattestedWriteOnly as narrowFindUnattestedWriteOnly,
  tryEvaluateGate as narrowTryEvaluateGate,
  tryEvaluateSubmission as narrowTryEvaluateSubmission,
  tryExportSubmission as narrowTryExportSubmission,
} from '@azx-pbc/axiom-runtime/evaluate';
import { MemoryLookupStore, createMemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type {
  AccessOverlay,
  BoundaryRefusal,
  CanonicalizeRestrictedRefusal,
  CompiledExpression,
  CompiledSchema,
  ExprNode,
  GateRefusal,
  LookupTableDocument,
  SchemaCatalogue,
  StoredSignature,
} from '@azx-pbc/axiom-runtime';

const lit = (
  domain: 'boolean' | 'integer' | 'string',
  value: boolean | number | string,
): ExprNode => ({ kind: 'literal', domain, value }) as ExprNode;

const path = (name: string): ExprNode => ({ kind: 'path', path: name });

const gt = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '>',
  args: [left, right],
});

const CLIENT_SCHEMA: CompiledSchema = {
  schemaId: 'client_tier_test',
  schemaVersion: 1,
  exprVersion: 1,
  target: 'client',
  fields: [{ fieldId: 'f_amount', primitive: 'integer', control: 'integer' }],
  rules: [
    {
      ruleId: 'r_positive',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'validate.positive',
      expr: gt(path('f_amount'), lit('integer', 0)),
    },
    {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'gate.blocked',
      expr: lit('boolean', true),
      gate: {
        hard: false,
        items: [
          {
            itemId: 'i_positive',
            messageKey: 'gate.positive',
            expr: {
              kind: 'call',
              op: 'rule_ok',
              args: [lit('string', 'r_positive')],
            },
          },
        ],
      },
    },
  ],
  primaryGateId: 'r_gate',
};

const SERVER_SCHEMA: CompiledSchema = {
  ...CLIENT_SCHEMA,
  schemaId: 'server_tier_test',
  target: 'server',
};

const SET_TABLE = (tableId: string, tableVersion: number): LookupTableDocument => ({
  tableId,
  tableVersion,
  kind: 'set',
  binding: 'behavior',
  values: ['alpha', 'beta'],
});

describe('CLIENT_ARTIFACT_AT_SERVER_TIER diagnostic and tier-pairing refusal', () => {
  it('registers CLIENT_ARTIFACT_AT_SERVER_TIER in the runtime diagnostic vocabulary and catalogue', () => {
    expect(RUNTIME_DIAGNOSTIC_CODES).toContain('CLIENT_ARTIFACT_AT_SERVER_TIER');
    expect(isRuntimeDiagnosticCode('CLIENT_ARTIFACT_AT_SERVER_TIER')).toBe(true);
    const doc = diagnosticDoc('CLIENT_ARTIFACT_AT_SERVER_TIER');
    expect(doc.stage).toBe('runtime');
    expect(doc.severity).toBe('block');
    expect(doc.messageKey).toBe('runtime.client_artifact_at_server_tier');
  });

  it('throws AxiomError with CLIENT_ARTIFACT_AT_SERVER_TIER on throwing evaluation doors', () => {
    const input = { values: { f_amount: 10 } };
    const serverEnv = { tier: 'server' as const };
    for (const run of [
      () => evaluate(CLIENT_SCHEMA, input, serverEnv),
      () => evaluateSubmission(CLIENT_SCHEMA, input, serverEnv),
      () => describeFormState(CLIENT_SCHEMA, input, serverEnv),
      () => evaluateGate(CLIENT_SCHEMA, input, serverEnv),
    ]) {
      let caught: unknown;
      try {
        run();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AxiomError);
      if (caught instanceof AxiomError) {
        expect(caught.code).toBe('CLIENT_ARTIFACT_AT_SERVER_TIER');
        expect(caught.path).toBe('$.target');
      }
    }
  });

  it('folds CLIENT_ARTIFACT_AT_SERVER_TIER on every try* Result door', () => {
    const input = { values: { f_amount: 10 } };
    const serverEnv = { tier: 'server' as const };

    const described = tryDescribeFormState(CLIENT_SCHEMA, input, serverEnv);
    expect(described.ok).toBe(false);
    if (!described.ok) {
      expect(described.refusal.code).toBe('CLIENT_ARTIFACT_AT_SERVER_TIER');
      expect(described.refusal.path).toBe('$.target');
    }

    for (const door of [tryEvaluateGate, narrowTryEvaluateGate]) {
      const gate = door(CLIENT_SCHEMA, input, serverEnv);
      expect(gate.ok).toBe(false);
      if (!gate.ok) {
        expect(gate.refusal.code).toBe('CLIENT_ARTIFACT_AT_SERVER_TIER');
        expect(gate.refusal.path).toBe('$.target');
      }
    }

    for (const door of [tryExportSubmission, narrowTryExportSubmission]) {
      const exported = door(CLIENT_SCHEMA, input, serverEnv);
      expect(exported.ok).toBe(false);
      if (!exported.ok) {
        expect(exported.refusal.code).toBe('CLIENT_ARTIFACT_AT_SERVER_TIER');
        expect(exported.refusal.path).toBe('$.target');
      }
    }
  });
});

describe('verifySignature and evaluateExpr fold boundary AxiomErrors', () => {
  it('folds boundary AxiomErrors in verifySignature into unverifiable instead of throwing', () => {
    const schema: CompiledSchema = {
      schemaId: 'sig_boundary_fold',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_amount'],
        },
      ],
    };
    const catalogue: SchemaCatalogue = new Map([[1, schema]]);
    const dataHash = signatureBinding([{ target: { fieldId: 'f_amount' }, value: 42 }], 1);
    const stored: StoredSignature = {
      coveredTargets: [{ fieldId: 'f_amount' }],
      schemaVersion: 1,
      dataHash,
    };

    const badPair = {
      values: { f_amount: 42 },
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      access: [{ fieldId: 'f_amount', access: 'read_write' }],
    } as unknown as Parameters<typeof verifySignature>[1];
    const result = verifySignature(catalogue, badPair, 'f_sig', stored);
    expect(result.kind).toBe('unverifiable');
    if (result.kind === 'unverifiable') {
      expect(result.diagnostic.code).toBe('ENGINE_ERROR');
      expect(result.diagnostic.params?.['path']).toBe('$.access');
    }

    const badOverlay = {
      values: { f_amount: 42 },
      overlay: { accessVersion: -1, defaultAccess: 'read_write', rules: [] },
    } as unknown as Parameters<typeof verifySignature>[1];
    const overlayResult = verifySignature(catalogue, badOverlay, 'f_sig', stored);
    expect(overlayResult.kind).toBe('unverifiable');
    if (overlayResult.kind === 'unverifiable') {
      expect(overlayResult.diagnostic.code).toBe('ENGINE_ERROR');
      expect(overlayResult.diagnostic.params?.['path']).toBe('$.overlay.accessVersion');
    }

    // Read-loop boundary refusal on a covered target preserves target addressing and cause details.
    const wrongDomainResult = verifySignature(
      catalogue,
      { values: { f_amount: 'not-an-integer' } },
      'f_sig',
      stored,
    );
    expect(wrongDomainResult.kind).toBe('unverifiable');
    if (wrongDomainResult.kind === 'unverifiable') {
      expect(wrongDomainResult.diagnostic.code).toBe('ENGINE_ERROR');
      expect(wrongDomainResult.diagnostic.fieldId).toBe('f_amount');
      expect(wrongDomainResult.diagnostic.params?.['path']).toBe('f_amount');
      expect(wrongDomainResult.diagnostic.params?.['detail']).toMatch(/integer/i);
    }

    // Row-addressed covered target read refusal preserves both fieldId and rowKey beside cause.
    const rowSchema: CompiledSchema = {
      schemaId: 'sig_row_boundary_fold',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          ],
        },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
        },
      ],
    };
    const rowCatalogue: SchemaCatalogue = new Map([[1, rowSchema]]);
    const rowStored: StoredSignature = {
      coveredTargets: [{ fieldId: 'f_qty', rowKey: 'line-1' }],
      schemaVersion: 1,
      dataHash: signatureBinding([{ target: { fieldId: 'f_qty', rowKey: 'line-1' }, value: 2 }], 1),
    };
    const badRowResult = verifySignature(
      rowCatalogue,
      { values: { f_lines: [{ f_key: 'line-1', f_qty: 'bad-qty' }] } },
      'f_sig',
      rowStored,
    );
    expect(badRowResult.kind).toBe('unverifiable');
    if (badRowResult.kind === 'unverifiable') {
      expect(badRowResult.diagnostic.code).toBe('ENGINE_ERROR');
      expect(badRowResult.diagnostic.fieldId).toBe('f_qty');
      expect(badRowResult.diagnostic.rowKey).toBe('line-1');
      expect(badRowResult.diagnostic.params?.['path']).toBe('f_lines[0].f_qty');
      expect(badRowResult.diagnostic.params?.['detail']).toMatch(/integer/i);
    }

    // Row-scoped write_only denial preserves ACCESS_DENIED with both fieldId and rowKey.
    const deniedRowResult = verifySignature(
      rowCatalogue,
      {
        values: { f_lines: [{ f_key: 'line-1', f_qty: 2 }] },
        access: [
          { fieldId: 'f_lines', access: 'read_write' },
          { fieldId: 'f_key', access: 'read_write' },
          { fieldId: 'f_qty', rowKey: 'line-1', access: 'write_only' },
        ],
      },
      'f_sig',
      rowStored,
    );
    expect(deniedRowResult.kind).toBe('unverifiable');
    if (deniedRowResult.kind === 'unverifiable') {
      expect(deniedRowResult.diagnostic.code).toBe('ACCESS_DENIED');
      expect(deniedRowResult.diagnostic.fieldId).toBe('f_qty');
      expect(deniedRowResult.diagnostic.rowKey).toBe('line-1');
    }

    // When an earlier covered row succeeds and a later covered row is write_only, the diagnostic
    // attributes ACCESS_DENIED to the denied row rather than dropping or misattributing rowKey.
    const multiRowStored: StoredSignature = {
      coveredTargets: [
        { fieldId: 'f_qty', rowKey: 'line-1' },
        { fieldId: 'f_qty', rowKey: 'line-2' },
      ],
      schemaVersion: 1,
      dataHash: signatureBinding(
        [
          { target: { fieldId: 'f_qty', rowKey: 'line-1' }, value: 2 },
          { target: { fieldId: 'f_qty', rowKey: 'line-2' }, value: 5 },
        ],
        1,
      ),
    };
    const deniedSecondRow = verifySignature(
      rowCatalogue,
      {
        values: {
          f_lines: [
            { f_key: 'line-1', f_qty: 2 },
            { f_key: 'line-2', f_qty: 5 },
          ],
        },
        access: [
          { fieldId: 'f_lines', access: 'read_write' },
          { fieldId: 'f_key', access: 'read_write' },
          { fieldId: 'f_qty', rowKey: 'line-1', access: 'read_write' },
          { fieldId: 'f_qty', rowKey: 'line-2', access: 'write_only' },
        ],
      },
      'f_sig',
      multiRowStored,
    );
    expect(deniedSecondRow.kind).toBe('unverifiable');
    if (deniedSecondRow.kind === 'unverifiable') {
      expect(deniedSecondRow.diagnostic.code).toBe('ACCESS_DENIED');
      expect(deniedSecondRow.diagnostic.fieldId).toBe('f_qty');
      expect(deniedSecondRow.diagnostic.rowKey).toBe('line-2');
    }
  });

  it('folds boundary AxiomErrors in evaluateExpr into failed while keeping assertExpressionReceipt throwing TypeError', () => {
    const compiled: CompiledExpression = {
      exprVersion: 1,
      expr: gt(path('f_amount'), lit('integer', 0)),
      declarations: {
        fields: [{ fieldId: 'f_amount', primitive: 'integer', control: 'integer' }],
        context: { roots: [{ path: 'policy.cap', primitive: 'integer' }] },
      },
    };

    // Boundary refusal from conflicting overlay + access folds into `failed`.
    const badInput = {
      values: { f_amount: 5 },
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      access: [{ fieldId: 'f_amount', access: 'read_write' }],
    } as unknown as Parameters<typeof evaluateExpr>[1];
    const conflict = evaluateExpr(compiled, badInput);
    expect(conflict.kind).toBe('failed');
    if (conflict.kind === 'failed') {
      expect(conflict.outcome).toBe('UNKNOWN');
      expect(conflict.diagnostic.code).toBe('ENGINE_ERROR');
      expect(conflict.diagnostics).toEqual([conflict.diagnostic]);
    }

    // Boundary refusal from nested context folds into `failed`.
    const nested = evaluateExpr(compiled, {
      values: { f_amount: 5 },
      context: { policy: { cap: 100 } },
    });
    expect(nested.kind).toBe('failed');
    if (nested.kind === 'failed') {
      expect(nested.outcome).toBe('UNKNOWN');
      expect(nested.diagnostic.code).toBe('ENGINE_ERROR');
      expect(nested.diagnostic.params?.['path']).toBe('$.context.policy');
    }

    // Invalid expression receipt MUST still throw TypeError.
    expect(() =>
      evaluateExpr({ exprVersion: 2, expr: compiled.expr, declarations: {} } as never, {
        values: {},
      }),
    ).toThrow(TypeError);
  });
});

describe('6 Result doors with domain-named success properties', () => {
  it('createMemoryLookupStore returns { ok: true, store } or { ok: false, refusal } with tableIndex and optional tableId', () => {
    const ok = createMemoryLookupStore([SET_TABLE('t_codes', 1)]);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.store).toBeInstanceOf(MemoryLookupStore);
      expect(ok.store.contains('t_codes', 'alpha').outcome).toBe('MEMBER');
    }

    // Malformed table at index 1 carrying tableId
    const malformedWithId = createMemoryLookupStore([
      SET_TABLE('t_ok', 1),
      {
        tableId: 't_bad',
        tableVersion: 0,
        kind: 'set',
        binding: 'behavior',
      } as unknown as LookupTableDocument,
    ]);
    expect(malformedWithId.ok).toBe(false);
    if (!malformedWithId.ok) {
      expect(malformedWithId.refusal.tableIndex).toBe(1);
      expect(malformedWithId.refusal.tableId).toBe('t_bad');
      expect(malformedWithId.refusal.code).toBe('ENGINE_ERROR');
    }

    // Malformed table with no tableId omits tableId
    const malformedNoId = createMemoryLookupStore([null as unknown as LookupTableDocument]);
    expect(malformedNoId.ok).toBe(false);
    if (!malformedNoId.ok) {
      expect(malformedNoId.refusal.tableIndex).toBe(0);
      expect(malformedNoId.refusal.tableId).toBeUndefined();
      expect(Object.hasOwn(malformedNoId.refusal, 'tableId')).toBe(false);
    }

    // Duplicate table version carries the offending second table's index and tableId
    const duplicate = createMemoryLookupStore([
      SET_TABLE('t_other', 1),
      SET_TABLE('t_dup', 1),
      SET_TABLE('t_dup', 1),
    ]);
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.refusal.tableIndex).toBe(2);
      expect(duplicate.refusal.tableId).toBe('t_dup');
      expect(duplicate.refusal.code).toBe('ENGINE_ERROR');
    }
  });

  it('reports the exact non-zero offending tableIndex for every dataset installation problem kind', () => {
    const dataSet = (
      tableId: string,
      tableVersion: number,
      effectiveFrom: string,
      effectiveTo: string,
    ): LookupTableDocument => ({
      tableId,
      tableVersion,
      kind: 'set',
      binding: 'data',
      effectiveFrom,
      effectiveTo,
      values: ['alpha'],
    });
    const dataLookup = (
      tableId: string,
      tableVersion: number,
      effectiveFrom: string,
      effectiveTo: string,
    ): LookupTableDocument => ({
      tableId,
      tableVersion,
      kind: 'lookup',
      binding: 'data',
      hitPolicy: 'UNIQUE',
      effectiveFrom,
      effectiveTo,
      columns: [
        { columnId: 'c_key', primitive: 'string', role: 'key' },
        { columnId: 'c_val', primitive: 'integer', role: 'output' },
      ],
      rows: [{ rowId: 'r_1', key: ['alpha'], output: { c_val: 1 } }],
    });
    const behaviorLookup = (tableId: string, tableVersion: number): LookupTableDocument => ({
      tableId,
      tableVersion,
      kind: 'lookup',
      binding: 'behavior',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'c_key', primitive: 'string', role: 'key' },
        { columnId: 'c_val', primitive: 'integer', role: 'output' },
      ],
      rows: [{ rowId: 'r_1', key: ['alpha'], output: { c_val: 1 } }],
    });

    // multiple_behavior_versions at non-zero index 2
    const multiBehavior = createMemoryLookupStore([
      SET_TABLE('t_unrelated', 1),
      SET_TABLE('t_beh', 1),
      SET_TABLE('t_beh', 2),
    ]);
    expect(multiBehavior.ok).toBe(false);
    if (!multiBehavior.ok) {
      expect(multiBehavior.refusal.tableIndex).toBe(2);
      expect(multiBehavior.refusal.tableId).toBe('t_beh');
      expect(multiBehavior.refusal.detail).toContain('behavior-bound');
    }

    // inconsistent_table (kind mismatch) when index 1 has only a binding mismatch and index 2 has a kind mismatch:
    // kind mismatch is reported first, so tableIndex must point at index 2 rather than index 1.
    const kindAndBinding = createMemoryLookupStore([
      dataLookup('t_mix', 1, '2026-01-01', '2026-06-01'),
      behaviorLookup('t_mix', 2),
      dataSet('t_mix', 3, '2026-06-01', '2026-12-01'),
    ]);
    expect(kindAndBinding.ok).toBe(false);
    if (!kindAndBinding.ok) {
      expect(kindAndBinding.refusal.tableIndex).toBe(2);
      expect(kindAndBinding.refusal.tableId).toBe('t_mix');
      expect(kindAndBinding.refusal.detail).toContain('more than one kind');
    }

    // inconsistent_table (binding mismatch only) at non-zero index 2
    const bindingOnly = createMemoryLookupStore([
      SET_TABLE('t_unrelated', 1),
      dataSet('t_bind', 1, '2026-01-01', '2026-06-01'),
      SET_TABLE('t_bind', 2),
    ]);
    expect(bindingOnly.ok).toBe(false);
    if (!bindingOnly.ok) {
      expect(bindingOnly.refusal.tableIndex).toBe(2);
      expect(bindingOnly.refusal.tableId).toBe('t_bind');
      expect(bindingOnly.refusal.detail).toContain('more than one clock binding');
    }

    // overlapping_window at non-zero index 2
    const overlap = createMemoryLookupStore([
      SET_TABLE('t_unrelated', 1),
      dataSet('t_win', 1, '2026-01-01', '2026-07-01'),
      dataSet('t_win', 2, '2026-06-01', '2026-12-01'),
    ]);
    expect(overlap.ok).toBe(false);
    if (!overlap.ok) {
      expect(overlap.refusal.tableIndex).toBe(2);
      expect(overlap.refusal.tableId).toBe('t_win');
      expect(overlap.refusal.detail).toContain('overlapping effective windows');
    }

    // version_order at non-zero index 2 (later window carries lower version number)
    const order = createMemoryLookupStore([
      SET_TABLE('t_unrelated', 1),
      dataSet('t_ord', 2, '2026-01-01', '2026-06-01'),
      dataSet('t_ord', 1, '2026-06-01', '2026-12-01'),
    ]);
    expect(order.ok).toBe(false);
    if (!order.ok) {
      expect(order.refusal.tableIndex).toBe(2);
      expect(order.refusal.tableId).toBe('t_ord');
      expect(order.refusal.detail).toContain('covers a later window');
    }
  });

  it('tryParseRestrictedJson preserves JsonIngestError.detail, offset, and reason', () => {
    const ok = tryParseRestrictedJson('{"a": 1, "b": "ok"}');
    expect(ok).toEqual({ ok: true, value: { a: 1, b: 'ok' } });

    const duplicate = tryParseRestrictedJson('{"a": 1, "a": 2}');
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.refusal.code).toBe('ENGINE_ERROR');
      expect(duplicate.refusal.reason).toBe('duplicate_member');
      expect(duplicate.refusal.path).toBe('$');
      expect(duplicate.refusal.offset).toBeGreaterThan(0);
      expect(duplicate.refusal.detail).not.toMatch(/ at \$/);
      expect(duplicate.refusal.detail).toContain('duplicate object member');
    }

    const directError = new JsonIngestError('bad token', 3, '$.x', 'syntax');
    expect(directError.detail).toBe('bad token');
    expect(directError.message).toBe('bad token at $.x');

    const floatRefusal = tryParseRestrictedJson('{"n": 1.5}');
    expect(floatRefusal.ok).toBe(false);
    if (!floatRefusal.ok) {
      expect(floatRefusal.refusal.reason).toBe('integer');
      expect(floatRefusal.refusal.path).toBe('$.n');
      expect(floatRefusal.refusal.offset).toBeGreaterThan(0);
    }
  });

  it('tryCanonicalizeRestricted returns { ok: true, text } or refusal preserving error.detail', () => {
    expectTypeOf<CanonicalizeRestrictedRefusal>().toEqualTypeOf<BoundaryRefusal>();
    const ok = tryCanonicalizeRestricted({ b: 2, a: 1 });
    expect(ok).toEqual({ ok: true, text: canonicalizeRestricted({ b: 2, a: 1 }) });

    const refused = tryCanonicalizeRestricted({ n: 1.5 });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      let thrown: AxiomError | undefined;
      try {
        canonicalizeRestricted({ n: 1.5 });
      } catch (error) {
        if (error instanceof AxiomError) thrown = error;
      }
      expect(refused.refusal.code).toBe('ENGINE_ERROR');
      expect(refused.refusal.path).toBe('$.n');
      expect(refused.refusal.detail).toBe(thrown?.detail);
      expect(refused.refusal.detail).toContain('safe integers');
    }
  });

  it('tryFieldRef returns { ok: true, ref } or { ok: false, refusal }', () => {
    expect(tryFieldRef({ fieldId: 'f_name' })).toEqual({ ok: true, ref: { fieldId: 'f_name' } });
    expect(tryFieldRef({ fieldId: 'f_name', rowKey: 7 })).toEqual({
      ok: true,
      ref: { fieldId: 'f_name', rowKey: 7 },
    });
    expect(tryFieldRef({ fieldId: 'f_name', rowKey: undefined })).toEqual({
      ok: true,
      ref: { fieldId: 'f_name' },
    });

    const badKey = tryFieldRef({ fieldId: 'f_name', rowKey: 'current' }, '$.ref');
    expect(badKey.ok).toBe(false);
    if (!badKey.ok) {
      expect(badKey.refusal.code).toBe('ENGINE_ERROR');
      expect(badKey.refusal.path).toBe('$.ref.rowKey');
    }

    const badId = tryFieldRef({ fieldId: 'BadId' });
    expect(badId.ok).toBe(false);
    if (!badId.ok) {
      expect(badId.refusal.code).toBe('ENGINE_ERROR');
      expect(badId.refusal.path).toBe('$.fieldId');
    }
  });

  it('tryDescribeFormState validates toEvaluationInput and returns { ok: true, state }', () => {
    const ok = tryDescribeFormState(SERVER_SCHEMA, { values: { f_amount: 5 } }, { tier: 'server' });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.state.verdict).toBe('SUBMIT');
    }

    const badInput = tryDescribeFormState(SERVER_SCHEMA, {
      values: 'not-a-record',
    } as unknown as Parameters<typeof tryDescribeFormState>[1]);
    expect(badInput.ok).toBe(false);
    if (!badInput.ok) {
      expect(badInput.refusal.code).toBe('ENGINE_ERROR');
      expect(badInput.refusal.path).toBe('$.values');
    }

    expect(() => tryDescribeFormState({} as CompiledSchema, { values: {} })).toThrow(TypeError);
  });

  it('tryEvaluateGate validates toEvaluationInput, returns { ok: true, evaluation }, and is exported from both . and ./evaluate', () => {
    expect(tryEvaluateGate).toBe(narrowTryEvaluateGate);
    const ok = tryEvaluateGate(SERVER_SCHEMA, { values: { f_amount: 5 } }, { tier: 'server' });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.evaluation.hasGate).toBe(true);
      if (ok.evaluation.hasGate) {
        const { evaluation } = ok;
        expect(evaluation.outcome).toBe('OPEN');
        const expectedHash = evaluation.report.rules.find(
          (r) => r.ruleId === evaluation.gateId,
        )?.ruleHash;
        expect(evaluation.ruleHash).toBe(expectedHash);
      }
    }

    const badInput = tryEvaluateGate(SERVER_SCHEMA, {
      values: {},
      extraMember: true,
    } as unknown as Parameters<typeof tryEvaluateGate>[1]);
    expect(badInput.ok).toBe(false);
    if (!badInput.ok) {
      expect(badInput.refusal.code).toBe('ENGINE_ERROR');
      expect(badInput.refusal.path).toBe('$');
    }

    expect(() => tryEvaluateGate({} as CompiledSchema, { values: {} })).toThrow(TypeError);
  });

  it('exportSubmission and tryExportSubmission agree on malformed JS inputs and inherited options', () => {
    const badValues = { values: 'not-a-record' } as unknown as Parameters<
      typeof exportSubmission
    >[1];
    const tryBadValues = tryExportSubmission(SERVER_SCHEMA, badValues, { tier: 'server' });
    expect(tryBadValues.ok).toBe(false);
    let thrownBadValues: unknown;
    try {
      exportSubmission(SERVER_SCHEMA, badValues, { tier: 'server' });
    } catch (error) {
      thrownBadValues = error;
    }
    expect(thrownBadValues).toBeInstanceOf(AxiomError);
    if (!tryBadValues.ok && thrownBadValues instanceof AxiomError) {
      expect(thrownBadValues.code).toBe(tryBadValues.refusal.code);
      expect(thrownBadValues.path).toBe(tryBadValues.refusal.path);
      expect(tryBadValues.refusal.path).toBe('$.values');
    }

    const extraMember = { values: { f_amount: 5 }, unknownRoot: true } as unknown as Parameters<
      typeof exportSubmission
    >[1];
    const tryExtra = tryExportSubmission(SERVER_SCHEMA, extraMember, { tier: 'server' });
    expect(tryExtra.ok).toBe(false);
    expect(() => exportSubmission(SERVER_SCHEMA, extraMember, { tier: 'server' })).toThrow(
      AxiomError,
    );

    // Inherited writableOnly on prototype is honored by both doors.
    const proto = { writableOnly: true };
    const options = Object.create(proto) as { readonly writableOnly?: boolean };
    const input = {
      values: { f_amount: 5 },
      access: [{ fieldId: 'f_amount', access: 'read_only' as const }],
    };
    const exported = exportSubmission(SERVER_SCHEMA, input, { tier: 'server' }, options);
    const tried = tryExportSubmission(SERVER_SCHEMA, input, { tier: 'server' }, options);
    expect(exported).toEqual({});
    expect(tried).toEqual({
      ok: true,
      values: {},
      rowManifest: {},
      rowIdentity: {},
      withheld: [],
    });

    // Invalid artifact receipt throws TypeError on both doors.
    expect(() => exportSubmission({} as CompiledSchema, { values: {} })).toThrow(TypeError);
    expect(() => tryExportSubmission({} as CompiledSchema, { values: {} })).toThrow(TypeError);
  });

  it('tryEvaluateSubmission folds CLIENT_ARTIFACT_AT_SERVER_TIER into refused, matches evaluateSubmission on evaluated and body-refused submissions, keeps receipt TypeError, and is exported from both . and ./evaluate', () => {
    expect(typeof tryEvaluateSubmission).toBe('function');
    expect(tryEvaluateSubmission).toBe(narrowTryEvaluateSubmission);
    const input = { values: { f_amount: 10 } };
    const serverEnv = { tier: 'server' as const };

    for (const door of [tryEvaluateSubmission, narrowTryEvaluateSubmission]) {
      const tierRefused = door(CLIENT_SCHEMA, input, serverEnv);
      expect(tierRefused.outcome).toBe('refused');
      if (tierRefused.outcome === 'refused') {
        expect(tierRefused.refusal.code).toBe('CLIENT_ARTIFACT_AT_SERVER_TIER');
        expect(tierRefused.refusal.path).toBe('$.target');
      }

      const evaluated = door(SERVER_SCHEMA, input, serverEnv);
      const baseline = evaluateSubmission(SERVER_SCHEMA, input, serverEnv);
      expect(evaluated).toEqual(baseline);
      expect(evaluated.outcome).toBe('evaluated');
      if (evaluated.outcome === 'evaluated') {
        expect(evaluated.readiness.verdict).toBe('SUBMIT');
      }

      const bodyRefused = door(SERVER_SCHEMA, { values: 'not-a-record' }, serverEnv);
      const baselineRefused = evaluateSubmission(
        SERVER_SCHEMA,
        { values: 'not-a-record' },
        serverEnv,
      );
      expect(bodyRefused).toEqual(baselineRefused);
      expect(bodyRefused.outcome).toBe('refused');

      expect(() => door({} as CompiledSchema, { values: {} })).toThrow(TypeError);
    }
  });

  it('rethrows a post-admission malformed-artifact ENGINE_ERROR on both submission doors instead of folding it into refused', () => {
    const broken: CompiledSchema = {
      schemaId: 'try_submission_broken_artifact',
      schemaVersion: 1,
      exprVersion: 1,
      target: 'server',
      fields: [{ fieldId: 'f_amount', primitive: 'integer', control: 'integer' }],
      rules: [
        {
          ruleId: 'r_bad',
          kind: 'validate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'm',
          expr: { kind: 'call', op: 'concat', args: 'x' } as unknown as ExprNode,
        },
      ],
    };
    for (const door of [evaluateSubmission, tryEvaluateSubmission]) {
      let caught: unknown;
      try {
        door(broken, { values: {} });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AxiomError);
      if (caught instanceof AxiomError) expect(caught.code).toBe('ENGINE_ERROR');
    }
  });
});

describe('overridden?: true sideband across FieldComputation and RuleExplanation', () => {
  const DEFAULT_SCHEMA: CompiledSchema = {
    schemaId: 'default_compute_override',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_base', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_unrelated', primitive: 'string', control: 'text' },
    ],
    rules: [
      {
        ruleId: 'r_total',
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_total',
        overrideFieldId: 'f_override',
        evaluateOn: 'client',
        expr: { kind: 'call', op: '*', args: [path('f_base'), lit('integer', 2)] },
      },
    ],
  };

  it('marks value, withheld, and undetermined FieldComputation arms and RuleExplanation without mutating sealed RuleResult', () => {
    // 1. Not overridden: default applies, overridden absent everywhere
    const normalState = describeFormState(DEFAULT_SCHEMA, { values: { f_base: 10 } });
    const normalField = normalState.fields.find((f) => f.fieldId === 'f_total');
    expect(normalField?.computation).toEqual({ kind: 'value', value: 20 });
    expect(Object.hasOwn(normalField?.computation ?? {}, 'overridden')).toBe(false);
    const normalExplain = explain(DEFAULT_SCHEMA, { values: { f_base: 10 } });
    expect(normalExplain.rules[0]?.overridden).toBeUndefined();

    // 2. Active override + deliverable value arm
    const overriddenInput = { values: { f_base: 10, f_total: 77, f_override: true } };
    const overriddenState = describeFormState(DEFAULT_SCHEMA, overriddenInput);
    const overriddenField = overriddenState.fields.find((f) => f.fieldId === 'f_total');
    expect(overriddenField?.computation).toEqual({ kind: 'value', value: 77, overridden: true });
    const overriddenExplain = explain(DEFAULT_SCHEMA, overriddenInput);
    expect(overriddenExplain.rules[0]).toMatchObject({
      ruleId: 'r_total',
      fieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
    });
    // Sealed RuleResult MUST NOT carry `overridden`, `defaultValue`, `fieldId`, or `overrideFieldId`
    const sealed = evaluate(DEFAULT_SCHEMA, overriddenInput);
    const sealedRule = sealed.rules[0];
    expect(sealedRule).toBeDefined();
    expect(Object.hasOwn(sealedRule ?? {}, 'overridden')).toBe(false);
    expect(Object.hasOwn(sealedRule ?? {}, 'defaultValue')).toBe(false);
    expect(Object.hasOwn(sealedRule ?? {}, 'fieldId')).toBe(false);
    expect(Object.hasOwn(sealedRule ?? {}, 'overrideFieldId')).toBe(false);

    // 3. Active override + withheld arm (masked with allowMaskedRead)
    const withheldOverlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: ['f_total'],
      rules: [{ kind: 'exact', match: 'f_total', access: 'masked' }],
    };
    const withheldState = describeFormState(DEFAULT_SCHEMA, {
      ...overriddenInput,
      overlay: withheldOverlay,
    });
    expect(withheldState.fields.find((f) => f.fieldId === 'f_total')?.computation).toEqual({
      kind: 'withheld',
      overridden: true,
    });
    expect(
      explain(DEFAULT_SCHEMA, { ...overriddenInput, overlay: withheldOverlay }).rules[0]
        ?.overridden,
    ).toBe(true);

    // 4. Active override + undetermined arm (masked without allowMaskedRead)
    const undeterminedOverlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_total', access: 'masked' }],
    };
    const undeterminedState = describeFormState(DEFAULT_SCHEMA, {
      ...overriddenInput,
      overlay: undeterminedOverlay,
    });
    expect(undeterminedState.fields.find((f) => f.fieldId === 'f_total')?.computation).toEqual({
      kind: 'undetermined',
      status: 'UNKNOWN',
      overridden: true,
    });
    expect(
      explain(DEFAULT_SCHEMA, { ...overriddenInput, overlay: undeterminedOverlay }).rules[0]
        ?.overridden,
    ).toBe(true);
  });

  it('preserves overridden?: true across incremental Engine passes and per-row item-scoped defaultCompute', () => {
    const engine = createEngine(DEFAULT_SCHEMA, {
      input: {
        values: { f_base: 10, f_total: 77, f_override: true },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
    });
    expect(engine.getField('f_total').computation).toEqual({
      kind: 'value',
      value: 77,
      overridden: true,
    });
    // Editing an unrelated field replays cached contribution and keeps `overridden: true`
    engine.setValue({ fieldId: 'f_unrelated' }, 'note', 'user');
    expect(engine.getField('f_total').computation).toEqual({
      kind: 'value',
      value: 77,
      overridden: true,
    });
    // Clearing the override recomputes and drops `overridden`
    engine.setNull({ fieldId: 'f_override' }, 'user');
    expect(engine.getField('f_total').computation).toEqual({ kind: 'value', value: 20 });
    expect(Object.hasOwn(engine.getField('f_total').computation, 'overridden')).toBe(false);

    // Per-row item-scoped defaultCompute: row 'a' overridden, row 'b' computed
    const itemSchema: CompiledSchema = {
      schemaId: 'item_default_compute_meta',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_item_line',
          kind: 'defaultCompute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_line',
          overrideFieldId: 'f_flag',
          evaluateOn: 'client',
          expr: { kind: 'call', op: '*', args: [path('$it.f_qty'), lit('integer', 10)] },
        },
      ],
    };
    const itemInput = {
      values: {
        f_rows: [
          { f_key: 'a', f_qty: 2, f_line: 99, f_flag: true },
          { f_key: 'b', f_qty: 3 },
        ],
      },
    };
    const itemState = describeFormState(itemSchema, itemInput);
    const lineField = itemState.fields.find((f) => f.fieldId === 'f_line');
    expect(lineField?.rows?.find((r) => r.rowKey === 'a')?.computation).toEqual({
      kind: 'value',
      value: 99,
      overridden: true,
    });
    expect(lineField?.rows?.find((r) => r.rowKey === 'b')?.computation).toEqual({
      kind: 'value',
      value: 30,
    });
    const itemExplain = explain(itemSchema, itemInput);
    const rowA = itemExplain.rules.find((r) => r.rowKey === 'a');
    const rowB = itemExplain.rules.find((r) => r.rowKey === 'b');
    expect(rowA).toMatchObject({
      ruleId: 'r_item_line',
      fieldId: 'f_rows',
      targetFieldId: 'f_line',
      overrideFieldId: 'f_flag',
      overridden: true,
    });
    expect(rowB).toMatchObject({
      ruleId: 'r_item_line',
      fieldId: 'f_rows',
      targetFieldId: 'f_line',
      overrideFieldId: 'f_flag',
    });
    expect(rowB?.overridden).toBeUndefined();
  });
});

describe('findUnattestedWriteOnly collects all unattested write_only claims in one walk', () => {
  const WRITE_ONLY_SCHEMA: CompiledSchema = {
    schemaId: 'write_only_audit',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_pin', primitive: 'string', control: 'password' },
      { fieldId: 'f_public', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_nested',
        primitive: 'record',
        fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'password' }],
      },
      {
        fieldId: 'f_items',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_id' },
        fields: [
          { fieldId: 'f_id', primitive: 'string', control: 'text' },
          { fieldId: 'f_code', primitive: 'string', control: 'password' },
        ],
      },
    ],
  };

  it('collects every unattested write_only claim across fields, nested records, and array rows', () => {
    expect(findUnattestedWriteOnly).toBe(narrowFindUnattestedWriteOnly);

    const refusals = findUnattestedWriteOnly(WRITE_ONLY_SCHEMA, {
      values: {
        f_pin: '1234',
        f_public: 'hello',
        f_nested: { f_secret: 'shh' },
        f_items: [
          { f_id: 'r1', f_code: 'c1' },
          { f_id: 'r2', f_code: 'c2' },
        ],
      },
      access: [
        { fieldId: 'f_pin', access: 'write_only' },
        { fieldId: 'f_public', access: 'read_write' },
        { fieldId: 'f_nested', access: 'read_write' },
        { fieldId: 'f_secret', access: 'write_only' },
        { fieldId: 'f_items', access: 'read_write' },
        { fieldId: 'f_id', access: 'read_write' },
        { fieldId: 'f_code', access: 'write_only' },
      ],
      sessionWrites: [{ fieldId: 'f_code', rowKey: 'r1' }],
    });

    expect(refusals).toHaveLength(3);
    expect(
      refusals.map((r) => ({ code: r.code, path: r.path, ref: r.ref, access: r.access })),
    ).toEqual([
      {
        code: 'WRITE_UNRECORDED',
        path: '$.values.f_pin',
        ref: { fieldId: 'f_pin' },
        access: 'write_only',
      },
      {
        code: 'WRITE_UNRECORDED',
        path: '$.values.f_nested.f_secret',
        ref: { fieldId: 'f_secret' },
        access: 'write_only',
      },
      {
        code: 'WRITE_UNRECORDED',
        path: '$.values.f_items[1].f_code',
        ref: { fieldId: 'f_code', rowKey: 'r2' },
        access: 'write_only',
      },
    ]);
  });

  it('returns empty array when all write_only claims are attested in sessionWrites', () => {
    const refusals = findUnattestedWriteOnly(WRITE_ONLY_SCHEMA, {
      values: { f_pin: '1234', f_public: 'ok' },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_pin', access: 'write_only' }],
      },
      sessionWrites: [{ fieldId: 'f_pin' }],
    });
    expect(refusals).toEqual([]);
  });

  it('never discloses a write_only natural row key in returned refs or detail', () => {
    const secretKey = 'SECRET-NATURAL-42';
    const refusals = findUnattestedWriteOnly(WRITE_ONLY_SCHEMA, {
      values: {
        f_items: [{ f_id: secretKey, f_code: 'c1' }],
      },
      access: [
        { fieldId: 'f_items', access: 'read_write' },
        { fieldId: 'f_id', access: 'write_only' },
        { fieldId: 'f_code', access: 'write_only' },
      ],
    });

    expect(refusals).toHaveLength(2);
    expect(JSON.stringify(refusals)).not.toContain(secretKey);
    expect(refusals.map((r) => ({ code: r.code, path: r.path, ref: r.ref }))).toEqual([
      {
        code: 'WRITE_UNRECORDED',
        path: '$.values.f_items[0].f_id',
        ref: { fieldId: 'f_id' },
      },
      {
        code: 'WRITE_UNRECORDED',
        path: '$.values.f_items[0].f_code',
        ref: { fieldId: 'f_code' },
      },
    ]);
    for (const refusal of refusals) {
      expect(refusal.detail).toContain('{ fieldId, rowKey }');
      expect(refusal.detail).toContain('sessionWrites');
      expect(refusal.detail).not.toContain('list it in');
    }
  });
});

describe('Gate metadata: FormBlocker.fields, GateEvaluation.ruleHash, and closed GateRefusal', () => {
  it('populates gate FormBlocker.fields and GateEvaluation.ruleHash, and narrows closed GateRefusal', () => {
    const blockedInput = { values: { f_amount: -5 } };
    const state = describeFormState(SERVER_SCHEMA, blockedInput, { tier: 'server' });
    const gateBlocker = state.blockers.find((b) => b.kind === 'gate');
    expect(gateBlocker).toEqual({
      kind: 'gate',
      gateId: 'r_gate',
      itemId: 'i_positive',
      messageKey: 'gate.positive',
      fields: [{ fieldId: 'f_amount' }],
    });

    const evalGate = evaluateGate(SERVER_SCHEMA, blockedInput, { tier: 'server' }, [
      { bad: true },
      {
        gateId: 'r_unknown',
        actor: 'reviewer',
        reasonCode: 'MANUAL_OK',
        inputHash: '0'.repeat(64),
        ruleHash: '0'.repeat(64),
        behaviorHash: '0'.repeat(64),
      },
    ]);
    expect(evalGate.hasGate).toBe(true);
    if (!evalGate.hasGate) return;
    const expectedHash = evalGate.report.rules.find((r) => r.ruleId === 'r_gate')?.ruleHash;
    expect(evalGate.ruleHash).toBe(expectedHash);

    // Closed GateRefusal discriminated union narrows cleanly on `reason`
    const refused: readonly GateRefusal[] = evalGate.overrides.refused;
    expect(refused).toHaveLength(2);
    for (const entry of refused) {
      if (entry.reason === 'malformed') {
        // Compile-time proof that `path` and `detail` are non-optional strings here
        const pathText: string = entry.path;
        const detailText: string = entry.detail;
        expect(pathText).toBe('$.overrides[0]');
        expect(detailText.length).toBeGreaterThan(0);
      } else {
        // Compile-time proof that `override` is `GateOverride` and `path`/`detail` are `never`
        const gateId: string = entry.override.gateId;
        const noPath: undefined = entry.path;
        const noDetail: undefined = entry.detail;
        expect(gateId).toBe('r_unknown');
        expect(noPath).toBeUndefined();
        expect(noDetail).toBeUndefined();
      }
    }

    // Valid override using `evalGate.ruleHash` directly opens the gate
    const inputHash = gateInputHash(
      SERVER_SCHEMA,
      blockedInput,
      { tier: 'server' },
      evalGate.report,
      evalGate.gateId,
    );
    const overridden = evaluateGate(SERVER_SCHEMA, blockedInput, { tier: 'server' }, [
      {
        gateId: evalGate.gateId,
        actor: 'reviewer',
        reasonCode: 'APPROVED_EXCEPTION',
        inputHash,
        ruleHash: evalGate.ruleHash,
        behaviorHash: evalGate.report.behaviorHash,
      },
    ]);
    expect(overridden.hasGate && overridden.outcome).toBe('OVERRIDDEN');
  });
});

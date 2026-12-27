import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  canonicalizeOwned,
  canonicalizeRestricted,
  createEngine,
  describeFormState,
  evaluate,
  exportSubmission,
  inspectDeps,
  projectSubmission,
  resolveSchemaLocale,
  sealReport,
  signatureBinding,
  toCoordinateValue,
  toFieldRef,
  upcastRecord,
  valueDomainOf,
  verifySignature,
  wireDeclarationOfDomain,
} from '@azx-pbc/axiom-runtime';
import { MemoryOfflineStore, checkReadiness, readSealedReport } from '@azx-pbc/axiom-runtime/cache';
import type {
  AccessOverlay,
  CompiledSchema,
  DependencyInspectionOptions,
  EngineConfig,
  EnginePorts,
  EvaluationEnv,
  EvaluationInput,
  FieldRef,
  FormStateOptions,
  OptionItem,
  OptionPage,
  SchemaLocaleOptions,
  SignatureVerificationOptions,
  SubmissionAuthority,
  SubmissionExportOptions,
  SubmissionProjectionOptions,
  SubmissionSnapshot,
  SubmissionTrust,
  UpcastContext,
  UpcastRequest,
  ValueDomainDeclaration,
  WireDeclaration,
} from '@azx-pbc/axiom-runtime';
import type {
  AvailableArtifact,
  PublishRequest,
  ReclaimStaleRequest,
  SubmissionEnvelope,
} from '@azx-pbc/axiom-runtime/cache';

const SIMPLE_SCHEMA: CompiledSchema = {
  schemaId: 'exact_opt_runtime',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  messages: { 'm.ok': { en: 'OK' } },
  fields: [
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
  ],
  rules: [
    {
      ruleId: 'r_check',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'm.ok',
      expr: {
        kind: 'compare',
        op: '>',
        args: [
          { kind: 'path', path: 'f_amount' },
          { kind: 'literal', domain: 'integer', value: 0 },
        ],
      },
    },
  ],
};

describe('FieldRef.rowKey: undefined normalization in sealReport and offline storage', () => {
  it('canonicalizeRestricted and canonicalizeOwned still strictly refuse undefined on FieldRef', () => {
    const refWithUndefined: FieldRef = { fieldId: 'f_amount', rowKey: undefined };
    expect(() => canonicalizeRestricted(refWithUndefined)).toThrow(AxiomError);
    expect(() => canonicalizeOwned(refWithUndefined)).toThrow(AxiomError);
  });

  it('sealReport normalizes FieldRef.rowKey: undefined to omitted keys and matches canonical reportHash', () => {
    const baseline = evaluate(SIMPLE_SCHEMA, { values: { f_amount: 5 } });
    const { reportHash: _hash, ...baseBody } = baseline;

    // Construct a report body with explicit `rowKey: undefined` on `FieldRef` inside `rules[].fields`
    const refWithUndefined: FieldRef = { fieldId: 'f_amount', rowKey: undefined };
    const bodyWithUndefinedRowKey = {
      ...baseBody,
      rules: baseBody.rules.map((rule) => ({
        ...rule,
        fields: [refWithUndefined],
      })),
    };

    const sealed = sealReport(bodyWithUndefinedRowKey);
    expect(sealed.reportHash).toBe(baseline.reportHash);
    const sealedRef = sealed.rules[0]?.fields?.[0];
    expect(sealedRef).toEqual({ fieldId: 'f_amount' });
    expect(Object.hasOwn(sealedRef ?? {}, 'rowKey')).toBe(false);

    // Other `undefined` properties MUST still be refused by `sealReport` / `canonicalHashOwned`
    const bodyWithOtherUndefined = {
      ...baseBody,
      rules: baseBody.rules.map((rule) => ({
        ...rule,
        messageKey: undefined as unknown as string,
      })),
    };
    expect(() => sealReport(bodyWithOtherUndefined)).toThrow(AxiomError);

    // Extra member alongside `rowKey: undefined` is not a valid FieldRef and must still be refused.
    const bodyWithExtraOnRef = {
      ...baseBody,
      rules: baseBody.rules.map((rule) => ({
        ...rule,
        fields: [{ fieldId: 'f_amount', rowKey: undefined, extra: 1 } as unknown as FieldRef],
      })),
    };
    expect(() => sealReport(bodyWithExtraOnRef)).toThrow(AxiomError);
  });

  it('normalizes rules[].suggestions[].operations[].ref and gates[].items[].fields in both sealReport and readSealedReport', () => {
    const gateAndSuggestSchema: CompiledSchema = {
      ...SIMPLE_SCHEMA,
      schemaId: 'exact_opt_slots',
      primaryGateId: 'r_gate',
      rules: [
        ...(SIMPLE_SCHEMA.rules ?? []),
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'm.ok',
          expr: { kind: 'literal', domain: 'boolean', value: true },
          gate: {
            hard: false,
            items: [
              {
                itemId: 'i_amount',
                messageKey: 'm.ok',
                expr: {
                  kind: 'compare',
                  op: '>',
                  args: [
                    { kind: 'path', path: 'f_amount' },
                    { kind: 'literal', domain: 'integer', value: 0 },
                  ],
                },
              },
            ],
          },
        },
        {
          ruleId: 'r_inactive_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'm.ok',
          expr: { kind: 'literal', domain: 'boolean', value: true },
          gate: {
            hard: false,
            activeWhen: { kind: 'literal', domain: 'boolean', value: false },
            items: [
              {
                itemId: 'i_never',
                messageKey: 'm.ok',
                expr: { kind: 'literal', domain: 'boolean', value: true },
              },
            ],
          },
        },
      ],
    };
    const evaluated = evaluate(gateAndSuggestSchema, { values: { f_amount: 5 } });
    const { reportHash: _discard, ...evalBody } = evaluated;

    const cleanBody = {
      ...evalBody,
      rules: evalBody.rules.map((rule) =>
        rule.ruleId === 'r_check'
          ? {
              ...rule,
              suggestions: [
                {
                  labelKey: 'm.ok',
                  operations: [
                    { kind: 'value' as const, ref: { fieldId: 'f_amount' }, value: 1 },
                    { kind: 'null' as const, ref: { fieldId: 'f_name' } },
                    { kind: 'remove' as const, ref: { fieldId: 'f_name', rowKey: 'r1' } },
                    { kind: 'append' as const, fieldId: 'f_rows', row: { f_key: 'k1' } },
                    { kind: 'removeRow' as const, fieldId: 'f_rows', rowKey: 'k1' },
                  ],
                },
              ],
            }
          : rule,
      ),
    };
    const canonicalSealed = sealReport(cleanBody);

    const widenedBody = {
      ...evalBody,
      rules: evalBody.rules.map((rule) =>
        rule.ruleId === 'r_check'
          ? {
              ...rule,
              fields: [{ fieldId: 'f_amount', rowKey: undefined }],
              suggestions: [
                {
                  labelKey: 'm.ok',
                  operations: [
                    {
                      kind: 'value' as const,
                      ref: { fieldId: 'f_amount', rowKey: undefined },
                      value: 1,
                    },
                    { kind: 'null' as const, ref: { fieldId: 'f_name', rowKey: undefined } },
                    { kind: 'remove' as const, ref: { fieldId: 'f_name', rowKey: 'r1' } },
                    { kind: 'append' as const, fieldId: 'f_rows', row: { f_key: 'k1' } },
                    { kind: 'removeRow' as const, fieldId: 'f_rows', rowKey: 'k1' },
                  ],
                },
              ],
            }
          : rule,
      ),
      gates: {
        r_gate: {
          items: [
            {
              itemId: 'i_amount',
              status: 'PASS' as const,
              messageKey: 'm.ok',
              fields: [{ fieldId: 'f_amount', rowKey: undefined }],
            },
          ],
        },
        r_inactive_gate: { active: false as const },
      },
    };

    const resealed = sealReport(widenedBody);
    expect(resealed.reportHash).toBe(canonicalSealed.reportHash);
    const checkRule = resealed.rules.find((r) => r.ruleId === 'r_check');
    const ops = checkRule?.suggestions?.[0]?.operations ?? [];
    expect(ops[0]?.kind === 'value' && Object.hasOwn(ops[0].ref, 'rowKey')).toBe(false);
    expect(ops[1]?.kind === 'null' && Object.hasOwn(ops[1].ref, 'rowKey')).toBe(false);
    expect(ops[2]?.kind === 'remove' && ops[2].ref.rowKey).toBe('r1');
    const gateEntry = resealed.gates?.['r_gate'];
    expect(
      gateEntry !== undefined &&
        'items' in gateEntry &&
        Object.hasOwn(gateEntry.items[0]?.fields?.[0] ?? {}, 'rowKey'),
    ).toBe(false);

    // readSealedReport admits the widened report (including null-prototype input) with matching hash.
    const admitted = readSealedReport({ ...widenedBody, reportHash: canonicalSealed.reportHash });
    expect(admitted.ok).toBe(true);
    if (admitted.ok) {
      expect(admitted.report.reportHash).toBe(canonicalSealed.reportHash);
      const admittedGate = admitted.report.gates?.['r_gate'];
      expect(
        admittedGate !== undefined &&
          'items' in admittedGate &&
          Object.hasOwn(admittedGate.items[0]?.fields?.[0] ?? {}, 'rowKey'),
      ).toBe(false);
    }

    const nullProtoReport = Object.assign(Object.create(null) as Record<string, unknown>, {
      ...widenedBody,
      reportHash: canonicalSealed.reportHash,
    });
    expect(readSealedReport(nullProtoReport).ok).toBe(true);

    // Sparse rules/fields arrays and extra properties on FieldRef are still refused by readSealedReport.
    const sparseFields: FieldRef[] = [];
    sparseFields[1] = { fieldId: 'f_amount', rowKey: undefined };
    expect(
      readSealedReport({
        ...canonicalSealed,
        rules: canonicalSealed.rules.map((rule) =>
          rule.ruleId === 'r_check' ? { ...rule, fields: sparseFields } : rule,
        ),
      }).ok,
    ).toBe(false);
    expect(
      readSealedReport({
        ...canonicalSealed,
        rules: canonicalSealed.rules.map((rule) =>
          rule.ruleId === 'r_check'
            ? { ...rule, fields: [{ fieldId: 'f_amount', rowKey: undefined, extra: 1 }] }
            : rule,
        ),
      }).ok,
    ).toBe(false);
    expect(
      readSealedReport({
        ...canonicalSealed,
        gates: 'not-an-object',
      }).ok,
    ).toBe(false);
  });

  it('readSealedReport and MemoryOfflineStore.saveReport normalize FieldRef.rowKey: undefined cleanly', async () => {
    const sealed = evaluate(SIMPLE_SCHEMA, { values: { f_amount: 5 } });
    const reportWithUndefinedRowKey = {
      ...sealed,
      rules: sealed.rules.map((rule) => ({
        ...rule,
        fields: [{ fieldId: 'f_amount', rowKey: undefined }],
      })),
    };

    const admitted = readSealedReport(reportWithUndefinedRowKey);
    expect(admitted.ok).toBe(true);
    if (admitted.ok) {
      expect(admitted.report.reportHash).toBe(sealed.reportHash);
      const ref = admitted.report.rules[0]?.fields?.[0];
      expect(ref).toEqual({ fieldId: 'f_amount' });
      expect(Object.hasOwn(ref ?? {}, 'rowKey')).toBe(false);
    }

    // Non-FieldRef `undefined` must still be refused by readSealedReport
    const badReport = { ...sealed, primaryGateId: undefined };
    const refused = readSealedReport(badReport);
    expect(refused.ok).toBe(false);

    // MemoryOfflineStore.saveReport stores the normalized report
    const store = new MemoryOfflineStore();
    const saved = await store.saveReport({
      reportId: 'rep-1',
      schemaId: sealed.schemaId,
      schemaVersion: sealed.schemaVersion,
      reportHash: sealed.reportHash,
      report: reportWithUndefinedRowKey,
      sealedAt: '2026-12-08T00:00:00.000Z',
    });
    expect(saved).toBe(true);
    const readBack = await store.readReport('rep-1');
    expect(readBack?.report.reportHash).toBe(sealed.reportHash);
    expect(Object.hasOwn(readBack?.report.rules[0]?.fields?.[0] ?? {}, 'rowKey')).toBe(false);
  });

  it('MemoryOfflineStore.enqueue omits explicit principal: undefined', async () => {
    const store = new MemoryOfflineStore();
    const envelope: SubmissionEnvelope = {
      submissionId: 'sub-1',
      schemaId: 'exact_opt_runtime',
      schemaVersion: 1,
      artifactSha256: 'a'.repeat(64),
      reportId: 'rep-1',
      reportHash: 'b'.repeat(64),
      payload: { f_amount: 5 },
      queuedAt: '2026-12-08T00:00:00.000Z',
      principal: undefined,
    };
    const outcome = await store.enqueue(envelope);
    expect(outcome).toBe('queued');
    const submissions = await store.readSubmissions();
    expect(submissions).toHaveLength(1);
    const stored = submissions[0]?.submission;
    expect(stored).toBeDefined();
    expect(Object.hasOwn(stored ?? {}, 'principal')).toBe(false);
  });
});

describe('exactOptionalPropertyTypes: true explicit-undefined parity across runtime inputs/options', () => {
  it('accepts explicit undefined on every widened pure runtime input and options interface', async () => {
    const ref: FieldRef = { fieldId: 'f_amount', rowKey: undefined };
    expect(toFieldRef(ref, '$')).toEqual({ fieldId: 'f_amount' });
    expect(signatureBinding([{ target: ref, value: 5 }], 1)).toMatch(/^[0-9a-f]{64}$/);

    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      allowMaskedRead: undefined,
      rules: [],
    };
    const input: EvaluationInput = {
      values: { f_amount: 5 },
      context: undefined,
      redacted: undefined,
      sessionWrites: undefined,
      overlay,
    };
    const env: EvaluationEnv = {
      tier: undefined,
      accessVersion: undefined,
      recordDate: undefined,
      capabilities: undefined,
      lookup: undefined,
    };
    const formOptions: FormStateOptions = {
      identity: undefined,
      optionDomains: undefined,
    };
    expect(evaluate(SIMPLE_SCHEMA, input, env, formOptions).status).toBe('PASS');
    expect(describeFormState(SIMPLE_SCHEMA, input, env, formOptions).verdict).toBe('SUBMIT');

    const authority: SubmissionAuthority = {
      context: undefined,
      redacted: undefined,
      sessionWrites: undefined,
      heldValues: undefined,
      lookup: undefined,
    };
    expect(authority.context).toBeUndefined();

    // `SubmissionAuthority.values` MUST remain `never` (not widened to `undefined`)
    const badAuthority: SubmissionAuthority = {
      // @ts-expect-error -- SubmissionAuthority.values stays `never` to reject merged records
      values: {},
    };
    expect(badAuthority).toBeDefined();

    const trust: SubmissionTrust = {
      kind: 'access',
      entries: [{ fieldId: 'f_amount', rowKey: undefined, access: 'read_write' }],
      signatures: undefined,
    };
    expect(trust.kind).toBe('access');

    const ports: EnginePorts = {
      idFactory: undefined,
      observer: undefined,
      onListenerError: undefined,
      optionDomains: undefined,
    };
    const config: EngineConfig = {
      input,
      env: undefined,
      identity: undefined,
      ports,
    };
    const engine = createEngine(SIMPLE_SCHEMA, config);
    expect(engine.getFormState().verdict).toBe('SUBMIT');

    const projectionOptions: SubmissionProjectionOptions = { writableOnly: undefined };
    const exportOptions: SubmissionExportOptions = {
      writableOnly: undefined,
      assignedRowKeys: undefined,
    };
    expect(exportSubmission(SIMPLE_SCHEMA, input, env, exportOptions)).toEqual({ f_amount: 5 });
    const snapshot: SubmissionSnapshot = {
      report: engine.getFormState().report,
      access: {
        access: { entries: new Map([['f_amount', 'read_write']]), rowEntries: new Map() },
        sessionWrites: new Set(),
      },
      window: undefined,
      assignedRowKeys: undefined,
    };
    expect(projectSubmission(SIMPLE_SCHEMA, input, snapshot, projectionOptions)).toEqual({
      f_amount: 5,
    });

    const sigOptions: SignatureVerificationOptions = { assignedRowKeys: undefined };
    expect(
      verifySignature(
        new Map([[1, SIMPLE_SCHEMA]]),
        input,
        'f_missing',
        { coveredTargets: [ref], schemaVersion: 1, dataHash: 'a'.repeat(64) },
        sigOptions,
      ).kind,
    ).toBe('unverifiable');

    const localeOptions: SchemaLocaleOptions = { strict: undefined };
    expect(resolveSchemaLocale(SIMPLE_SCHEMA, 'en', localeOptions).ok).toBe(true);

    const depOptions: DependencyInspectionOptions = { selfReads: undefined };
    expect(inspectDeps(SIMPLE_SCHEMA, depOptions).ok).toBe(true);

    const upcastContext: UpcastContext = { from: 1, to: 1, currency: undefined };
    const upcastRequest: UpcastRequest = {
      values: { f_amount: 5 },
      from: 1,
      to: 1,
      catalogue: new Map([[1, SIMPLE_SCHEMA]]),
      upcasters: new Map(),
      currency: undefined,
    };
    expect(upcastContext.currency).toBeUndefined();
    expect(upcastRecord(upcastRequest).kind).toBe('upcasted');

    const optionItem: OptionItem = {
      value: 'a',
      labelKey: 'opt.a',
      deprecated: undefined,
      available: undefined,
      unavailableMessageKey: undefined,
      unavailableParams: undefined,
    };
    const optionPage: OptionPage = {
      items: [optionItem],
      nextCursor: null,
      domainComplete: undefined,
      meta: undefined,
    };
    expect(optionPage.items).toHaveLength(1);

    const available: AvailableArtifact = {
      artifactId: 'exact_opt_runtime',
      artifactVersion: 1,
      sha256: 'a'.repeat(64),
      binding: undefined,
      effectiveFrom: undefined,
      effectiveTo: undefined,
    };
    expect(
      checkReadiness(
        [{ artifactId: 'exact_opt_runtime', artifactVersion: 1, sha256: 'a'.repeat(64) }],
        [available],
        { from: '2026-01-01', to: '2026-12-31' },
      ).stale,
    ).toHaveLength(1);

    const reclaimRequest: ReclaimStaleRequest = {
      staleBefore: '2026-12-08T00:00:00.000Z',
      submissionId: undefined,
    };
    const store = new MemoryOfflineStore();
    expect(await store.reclaimStale(reclaimRequest)).toEqual([]);

    const publishRequest: PublishRequest = {
      artifact: SIMPLE_SCHEMA,
      expectedSha256: '0'.repeat(64),
      datasets: undefined,
    };
    expect((await store.publish(publishRequest)).kind).toBe('refused');

    const domainDecl: ValueDomainDeclaration = {
      primitive: 'string',
      currency: undefined,
      scale: undefined,
      units: undefined,
      unit: undefined,
      items: undefined,
      fields: undefined,
    };
    const wireDecl: WireDeclaration = {
      ...wireDeclarationOfDomain(valueDomainOf(domainDecl)),
      currency: undefined,
      scale: undefined,
      units: undefined,
      unit: undefined,
      fields: undefined,
      items: undefined,
      valueIdentity: undefined,
    };
    expect(wireDecl.primitive).toBe('string');

    expect(
      toCoordinateValue({ latitude: '12.50', longitude: '-45.0', accuracy: undefined }),
    ).toEqual({
      latitude: '12.5',
      longitude: '-45',
    });
  });
});

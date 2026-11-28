import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  DEFAULT_EVALUATION_TIER,
  canonicalHash,
  evaluateGate,
  exportSubmission,
  gateInputHash,
  gateItemsOf,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
  GateOverride,
  LookupMissReason,
  LookupProvenance,
  Outcome,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

/**
 * An approved gate override belongs to the record it was approved for and
 * replaying it against a record that differs in any fact the gate judged —
 * a value, the context, the withheld targets, the record date, a resolved table — must be
 * refused. Every record here crosses the JSON request boundary through `toEvaluationInput`
 * and `toEvaluationEnv`, so the guarantee is pinned on the path a host actually uses.
 */

const codesFirstHalf: LookupTableDocument = {
  tableId: 't_codes',
  tableVersion: 2,
  binding: 'data',
  kind: 'set',
  effectiveFrom: '2026-01-01',
  effectiveTo: '2026-07-01',
  values: ['alpha'],
};

/** The same table version with different content: a republished document, same number. */
const codesRewritten: LookupTableDocument = { ...codesFirstHalf, values: ['beta'] };

/** A later version of the same table, which this artifact does not pin. */
const codesNextHalf: LookupTableDocument = {
  ...codesFirstHalf,
  tableVersion: 3,
  effectiveFrom: '2026-07-01',
  effectiveTo: '2027-01-01',
};

const rateNorth: LookupTableDocument = {
  tableId: 't_rate',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'region', primitive: 'string', role: 'key' },
    { columnId: 'band', primitive: 'integer', role: 'output' },
  ],
  rows: [{ rowId: 'row_north', key: ['north'], output: { band: 3 } }],
};

const rateSouth: LookupTableDocument = {
  ...rateNorth,
  rows: [{ rowId: 'row_south', key: ['south'], output: { band: 5 } }],
};

function declarationOf(document: LookupTableDocument): CompiledDatasetDeclaration {
  const compiled = compileDataset({ format: 'json', text: JSON.stringify(document) });
  if (!compiled.ok) {
    throw new Error(`the fixture table did not compile: ${compiled.diagnostics[0]?.detail}`);
  }
  return compiled.dataset.declaration;
}

const declarations = [codesFirstHalf, rateNorth].map(declarationOf);

function document(
  rules: readonly Record<string, unknown>[],
  extraFields: readonly Record<string, unknown>[] = [],
): Record<string, unknown> {
  return {
    schemaId: 'demo_gate_replay',
    schemaVersion: 4,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      // Hidden and excluded from the submission while `r_show_code` fails, which never stops
      // an expression reading it — so the gate judges a value the
      // submission does not carry.
      { fieldId: 'f_code', primitive: 'string', control: 'text', onHide: 'exclude' },
      { fieldId: 'f_region', primitive: 'string', control: 'text' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      ...extraFields,
    ],
    datasets: [
      { tableId: 't_codes', tableVersion: 2 },
      { tableId: 't_rate', tableVersion: 1 },
    ],
    // A gate approval binds the context it was read with, so the host's own `operator` root has to
    // be declared here: a context record may supply only a root the artifact states.
    context: { roots: [{ path: 'operator', primitive: 'string', nullability: 'optional' }] },
    messages: {
      'visible.code': { en: 'The code is shown while the flag is set.' },
      'gate.blocked': { en: 'The close-out gate is not satisfied.' },
      'gate.code': { en: 'The code is not accepted.' },
      'gate.rate': { en: 'The region has no published rate.' },
    },
    primaryGateId: 'r_gate',
    rules,
  };
}

const showCode = {
  ruleId: 'r_show_code',
  kind: 'visible',
  scope: 'field',
  fieldId: 'f_code',
  evaluateOn: 'client',
  messageKey: 'visible.code',
  expr: 'f_flag',
};

const gateRule = {
  ruleId: 'r_gate',
  kind: 'gate',
  scope: 'record',
  evaluateOn: 'client',
  severity: 'block',
  messageKey: 'gate.blocked',
  expr: 'f_flag',
  gate: {
    hard: false,
    items: [
      // A comparison reads the hidden value without putting it in a report section: the item
      // states the field it read, never the value, so the hash still binds what the gate judged.
      { itemId: 'g_code', expr: 'f_code == "alpha"', messageKey: 'gate.code' },
      { itemId: 'g_rate', expr: 'lookup(t_rate, [f_region]) != null', messageKey: 'gate.rate' },
      // The set test's key is a report fact, so while `f_code` is hidden and excluded it goes
      // undecided and leaves no provenance; while the field is visible it resolves normally.
      { itemId: 'g_codes', expr: 'in_set(t_codes, f_code)', messageKey: 'gate.code' },
    ],
  },
};

function artifactOf(
  rules: readonly Record<string, unknown>[],
  extraFields: readonly Record<string, unknown>[] = [],
): CompiledSchema {
  const result = compile(JSON.stringify(document(rules, extraFields)), {
    datasets: declarations,
  });
  if (!result.ok) {
    throw new Error(
      `the fixture document did not compile: ${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path} ${entry.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

const artifact = artifactOf([showCode, gateRule]);

/** The record every scenario starts from, read through the request boundary. */
const RECORD: Readonly<Record<string, unknown>> = {
  f_flag: true,
  f_code: 'alpha',
  f_region: 'north',
  f_note: 'first',
};

function inputOf(
  values: Readonly<Record<string, unknown>> = RECORD,
  extra: Readonly<Record<string, unknown>> = {},
): EvaluationInput {
  return toEvaluationInput({ values, ...extra });
}

/** The environment a host derives from its JSON request, plus the store it resolves tables in. */
function envOf(tables: readonly LookupTableDocument[], recordDate = '2026-03-01'): EvaluationEnv {
  return { ...toEvaluationEnv({ recordDate }), lookup: new MemoryLookupStore(tables) };
}

const live = envOf([codesFirstHalf, rateNorth]);

/** An approved override recorded against one record, framed the way a host frames one. */
function approvalOf(
  input: EvaluationInput,
  env: EvaluationEnv,
  overrides: Partial<GateOverride> = {},
): GateOverride {
  const decided = evaluateGate(artifact, input, env);
  const gateResult = decided.report.rules.find((entry) => entry.ruleId === gateRule.ruleId);
  if (gateResult === undefined) throw new Error('the gate rule reported no result');
  return {
    gateId: gateRule.ruleId,
    actor: 'operator_17',
    reasonCode: 'REVIEW_APPROVAL',
    inputHash: gateInputHash(artifact, input, env, decided.report, gateRule.ruleId),
    ruleHash: gateResult.ruleHash,
    behaviorHash: decided.report.behaviorHash,
    ...overrides,
  };
}

function hashOf(input: EvaluationInput, env: EvaluationEnv = live): string {
  return gateInputHash(
    artifact,
    input,
    env,
    evaluateGate(artifact, input, env).report,
    gateRule.ruleId,
  );
}

/** The named code a refusal carries, so a failure path is asserted by its contract. */
function refusalCodeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof AxiomError ? error.code : undefined;
  }
}

function outcomeOf(input: EvaluationInput, env: EvaluationEnv, override: GateOverride) {
  return evaluateGate(artifact, input, env, [override]);
}

/**
 * The error a digest refusal throws when the store's bytes are not the artifact's pin.
 *
 * Every evaluation door verifies the pin before a rule reads a value, so a same-version
 * republished table yields a thrown `AxiomError` rather than a report. Returning the code and
 * message keeps the assertion in the test while naming the vocabulary offline admission uses:
 * the table, the version and both digests.
 */
function digestRefusalOf(
  run: () => unknown,
): { readonly code: string; readonly message: string } | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return { code: error.code, message: error.message };
  }
}

/** The sentence one digest mismatch states, as `datasetDigestMismatchMessage` spells it. */
function digestMismatchMessage(
  tableId: string,
  tableVersion: number,
  expected: string,
  actual: string,
): string {
  return `table ${tableId} version ${String(tableVersion)} canonical digest mismatch: expected ${expected}, actual ${actual}`;
}

/** The one provenance entry for a table, resolved or stale. */
function provenanceOf(
  lookups: readonly LookupProvenance[],
  tableId: string,
): LookupProvenance | undefined {
  return lookups.find((entry) => entry.tableId === tableId);
}

describe('an override belongs to the record it was approved for', () => {
  const input = inputOf();

  it('satisfies the gate it was approved against', () => {
    const result = outcomeOf(input, live, approvalOf(input, live));
    expect(result.hasGate && result.outcome).toBe('OVERRIDDEN');
    expect(result.overrides.accepted).toHaveLength(1);
  });

  it('is refused after the record date moves off the table it resolved', () => {
    const approved = approvalOf(input, live);
    // The record reads the same value, but on a date only the unpinned later version covers,
    // so the pinned table cannot answer.
    const later = envOf([codesFirstHalf, codesNextHalf, rateNorth], '2026-08-01');
    const result = outcomeOf(input, later, approved);
    expect(result.overrides.refused).toEqual([{ override: approved, reason: 'stale' }]);
    expect(result.hasGate && result.outcome).toBe('BLOCKED');
  });

  it('is refused after the record date moves, even where it resolves the same table', () => {
    const approved = approvalOf(input, live);
    // One version of every table covers both dates, so the tables resolved and the values read
    // are unchanged: the date the record was judged on is the fact that moved.
    const later = envOf([codesFirstHalf, rateNorth], '2026-05-01');
    expect(evaluateGate(artifact, input, later).report.lookups).toEqual(
      evaluateGate(artifact, input, live).report.lookups.map((entry) =>
        'asOfDate' in entry ? { ...entry, asOfDate: '2026-05-01' } : entry,
      ),
    );
    expect(hashOf(input, later)).not.toBe(hashOf(input, live));
    const result = outcomeOf(input, later, approved);
    expect(result.overrides.refused).toEqual([{ override: approved, reason: 'stale' }]);
  });

  it('is refused when the host begins supplying the record date it approved without', () => {
    // A host that upgrades to supplying `recordDate` re-runs every stored approval against a
    // record date it never had. No lookup resolved either way, so the date is the only fact
    // binds that moved.
    const withoutDate = toEvaluationEnv({});
    const withDate = toEvaluationEnv({ recordDate: '2026-03-01' });
    expect(evaluateGate(artifact, input, withDate).report.lookups).toEqual(
      evaluateGate(artifact, input, withoutDate).report.lookups,
    );
    const approved = approvalOf(input, withoutDate);
    expect(hashOf(input, withDate)).not.toBe(hashOf(input, withoutDate));
    const result = outcomeOf(input, withDate, approved);
    expect(result.overrides.refused).toEqual([{ override: approved, reason: 'stale' }]);
  });

  it('is refused when a table the store did not hold is later served', () => {
    // a store outage at approval time leaves the table unresolvable, so the
    // approval binds `(tableId, reason)`. A table that appears afterwards is a different
    // commitment, so the approval does not cover the gate item the table now answers.
    const dark = toEvaluationEnv({ recordDate: '2026-03-01' });
    expect(provenanceOf(evaluateGate(artifact, input, dark).report.lookups, 't_codes')).toEqual({
      tableId: 't_codes',
      reason: 'missing_table',
    });
    const approved = approvalOf(input, dark);
    expect(hashOf(input, live)).not.toBe(hashOf(input, dark));
    const result = outcomeOf(input, live, approved);
    expect(result.overrides.refused).toEqual([{ override: approved, reason: 'stale' }]);
  });

  it('is refused when a stale table stops being missing and becomes unpinned', () => {
    // Both states leave every table unresolved, so the gate items are `UNKNOWN` twice and no
    // version or digest was ever committed. The reason the store could not answer is the fact
    // that moved — `missing_table` at approval time, `version_mismatch` after a refresh served
    // versions the artifact never pinned.
    const dark = toEvaluationEnv({ recordDate: '2026-03-01' });
    const refreshed = envOf(
      [
        { ...codesFirstHalf, tableVersion: 3 },
        { ...rateNorth, tableVersion: 2 },
      ],
      '2026-03-01',
    );
    const approved = approvalOf(input, dark);
    expect(evaluateGate(artifact, input, refreshed).report.lookups).toEqual([
      { tableId: 't_codes', reason: 'version_mismatch' },
      { tableId: 't_rate', reason: 'version_mismatch' },
    ]);
    expect(hashOf(input, refreshed)).not.toBe(hashOf(input, dark));
    const result = outcomeOf(input, refreshed, approved);
    expect(result.overrides.refused).toEqual([{ override: approved, reason: 'stale' }]);
  });

  it('is refused after a resolved table is republished under the same version', () => {
    const approved = approvalOf(input, live);
    const republished = envOf([codesRewritten, rateNorth]);
    // A same-version republish is a pairing failure now: the evaluation refuses before any rule
    // reads a value, so no report and no input hash exist for the override to be weighed
    // against. That is stronger than a `stale` verdict over bytes the approval never named.
    expect(digestRefusalOf(() => evaluateGate(artifact, input, republished, [approved]))).toEqual({
      code: 'ENGINE_ERROR',
      message: expect.stringContaining(
        digestMismatchMessage(
          't_codes',
          2,
          canonicalHash(codesFirstHalf),
          canonicalHash(codesRewritten),
        ),
      ),
    });
  });

  it('is refused after a resolved table is served at another version', () => {
    const approved = approvalOf(input, live);
    const nextVersion = envOf([codesNextHalf, rateNorth], '2026-08-01');
    const result = outcomeOf(input, nextVersion, approved);
    expect(result.overrides.refused).toEqual([{ override: approved, reason: 'stale' }]);
    // The report states why: the store serves a version the artifact never checked with.
    expect(provenanceOf(result.report.lookups, 't_codes')).toEqual({
      tableId: 't_codes',
      reason: 'version_mismatch',
    });
  });

  it('refuses a republished set before a membership miss can become a hit, or a hit a miss', () => {
    // `live` answers `alpha` as a member; the republished document would answer it as a miss.
    const hit = provenanceOf(evaluateGate(artifact, input, live).report.lookups, 't_codes');
    expect(hit).toMatchObject({ tableId: 't_codes', hit: true });
    // A set test leaves provenance whether it matched or not, and a resolved entry carries the
    // digest that proves the bytes it answered from.
    expect(hit).toHaveProperty('tableSha256');
    const approvedOnHit = approvalOf(input, live);

    // The flip cannot be constructed: the republished bytes are refused at pairing, so an
    // approval of the hit never reaches a membership fold that could answer the other way.
    const republished = envOf([codesRewritten, rateNorth]);
    expect(
      digestRefusalOf(() => evaluateGate(artifact, input, republished, [approvedOnHit])),
    ).toEqual({
      code: 'ENGINE_ERROR',
      message: expect.stringContaining(
        digestMismatchMessage(
          't_codes',
          2,
          canonicalHash(codesFirstHalf),
          canonicalHash(codesRewritten),
        ),
      ),
    });
    // Nor can the reverse direction be recorded: no evaluation over the republished bytes exists
    // to hash, so there is no approval for the miss to replay.
    expect(() => approvalOf(input, republished)).toThrow(AxiomError);
  });

  it('refuses a republished lookup before a hit can become a miss, or a miss a hit', () => {
    const hit = provenanceOf(evaluateGate(artifact, input, live).report.lookups, 't_rate');
    expect(hit).toMatchObject({ tableId: 't_rate', hit: true, matchedRowId: 'row_north' });
    const approvedOnHit = approvalOf(input, live);

    // `rateSouth` is the same version with the north row replaced by a south row: the row the
    // approval was made on can never be re-read as a miss, because the bytes are refused first.
    const republished = envOf([codesFirstHalf, rateSouth]);
    expect(
      digestRefusalOf(() => evaluateGate(artifact, input, republished, [approvedOnHit])),
    ).toEqual({
      code: 'ENGINE_ERROR',
      message: expect.stringContaining(
        digestMismatchMessage('t_rate', 1, canonicalHash(rateNorth), canonicalHash(rateSouth)),
      ),
    });
    expect(() => approvalOf(input, republished)).toThrow(AxiomError);
  });

  it('is refused after the context it was read with changes', () => {
    const approved = approvalOf(inputOf(RECORD, { context: { operator: 'a' } }), live);
    const result = outcomeOf(inputOf(RECORD, { context: { operator: 'b' } }), live, approved);
    expect(result.overrides.refused).toEqual([{ override: approved, reason: 'stale' }]);
  });

  it('is refused after a withheld target changes', () => {
    const approved = approvalOf(inputOf(RECORD, { redacted: [{ fieldId: 'f_note' }] }), live);
    const result = outcomeOf(
      inputOf(RECORD, { redacted: [{ fieldId: 'f_region' }] }),
      live,
      approved,
    );
    expect(result.overrides.refused).toEqual([{ override: approved, reason: 'stale' }]);
  });

  it('is not moved by the order the host lists its redactions in', () => {
    const first = inputOf(RECORD, {
      redacted: [{ fieldId: 'f_note' }, { fieldId: 'f_region' }],
    });
    const second = inputOf(RECORD, {
      redacted: [{ fieldId: 'f_region' }, { fieldId: 'f_note' }],
    });
    expect(hashOf(second)).toBe(hashOf(first));
  });

  it('is not moved by the order the artifact declares its rules in', () => {
    const reordered = artifactOf([gateRule, showCode]);
    const input = inputOf();
    const approved = approvalOf(input, live);
    const result = evaluateGate(reordered, input, live, [approved]);
    expect(result.overrides.accepted).toEqual([approved]);
    expect(result.hasGate && result.outcome).toBe('OVERRIDDEN');
  });
});

describe('the hash binds the domain the gate evaluated', () => {
  it('binds a value the gate read even though the projection excludes it', () => {
    // `r_show_code` fails, so `f_code` is hidden and its `exclude` policy drops it from the
    // submission — while the gate item still compares it. The value the gate judged must be
    // bound even though the submission never carries it.
    const hidden: Readonly<Record<string, unknown>> = { ...RECORD, f_flag: false };
    const first = inputOf(hidden);
    const second = inputOf({ ...hidden, f_code: 'gamma' });

    expect(exportSubmission(artifact, first)).not.toHaveProperty('f_code');
    expect(
      gateItemsOf(evaluateGate(artifact, first, live).report.gates?.['r_gate'])[0]?.status,
    ).toBe('PASS');
    expect(hashOf(second)).not.toBe(hashOf(first));

    const approved = approvalOf(first, live);
    const result = outcomeOf(second, live, approved);
    expect(result.overrides.refused).toEqual([{ override: approved, reason: 'stale' }]);
  });

  it('binds the submission the overlay projects, not only the stored values', () => {
    // The same record read under an overlay that makes `f_note` a stored `write_only` value:
    // nothing the gate judges changed, but the submission no longer carries the note
    // so an approval of the earlier submission no longer describes it.
    const input = inputOf();
    const withheld = inputOf(RECORD, {
      access: [{ fieldId: 'f_note', access: 'write_only' }],
    });

    const before = evaluateGate(artifact, input, live).report;
    const after = evaluateGate(artifact, withheld, live).report;
    expect(gateItemsOf(after.gates?.['r_gate'])).toEqual(gateItemsOf(before.gates?.['r_gate']));
    expect(after.status).toBe(before.status);

    expect(hashOf(withheld)).not.toBe(hashOf(input));
    const approved = approvalOf(input, live);
    expect(outcomeOf(withheld, live, approved).overrides.refused).toEqual([
      { override: approved, reason: 'stale' },
    ]);
  });

  it('refuses an approval for a record no canonical hash can describe', () => {
    // `f_note` is declared `string`, and no conversion runs between a number and text, so the
    // record has no submission the projection can form.
    const unreadable = toEvaluationInput({ values: { ...RECORD, f_note: 7 } });
    const approved = approvalOf(inputOf(), live);
    const result = evaluateGate(artifact, unreadable, live, [approved]);
    expect(result.overrides.refused).toEqual([{ override: approved, reason: 'unreadable_input' }]);
  });

  it('fails closed when gateInputHash receives a malformed redacted target or record date', () => {
    // Hosts may call `gateInputHash` directly without crossing `toEvaluationInput` or
    // `toEvaluationEnv`, so malformed boundary values must fail closed instead of hashing.
    const report = evaluateGate(artifact, inputOf(), live).report;
    expect(
      refusalCodeOf(() =>
        gateInputHash(
          artifact,
          { values: RECORD, redacted: [{ fieldId: 'f_note', rowKey: '' }] },
          live,
          report,
          gateRule.ruleId,
        ),
      ),
    ).toBe('ENGINE_ERROR');
    expect(
      refusalCodeOf(() =>
        gateInputHash(
          artifact,
          inputOf(),
          { ...live, recordDate: '2026-02-30' },
          report,
          gateRule.ruleId,
        ),
      ),
    ).toBe('ENGINE_ERROR');

    // A schema without data-bound lookups still refuses an impossible record date as
    // `unreadable_input` rather than binding an approval to a date no calendar admits.
    const simpleGate = artifactOf([
      {
        ...gateRule,
        gate: {
          hard: false,
          items: [{ itemId: 'g_flag', expr: 'f_flag', messageKey: 'gate.code' }],
        },
      },
    ]);
    const validEnv = toEvaluationEnv({ recordDate: '2026-03-01' });
    const baseline = evaluateGate(simpleGate, inputOf(), validEnv);
    const baselineGate = baseline.report.rules.find((entry) => entry.ruleId === gateRule.ruleId);
    const approved: GateOverride = {
      gateId: gateRule.ruleId,
      actor: 'operator_17',
      reasonCode: 'REVIEW_APPROVAL',
      inputHash: gateInputHash(simpleGate, inputOf(), validEnv, baseline.report, gateRule.ruleId),
      ruleHash: baselineGate?.ruleHash ?? '',
      behaviorHash: baseline.report.behaviorHash,
    };
    const malformed = evaluateGate(simpleGate, inputOf(), { recordDate: '2026-02-30' }, [approved]);
    expect(malformed.overrides.refused).toEqual([
      { override: approved, reason: 'unreadable_input' },
    ]);
  });

  it('surfaces a document whose signature cannot travel with the values it binds', () => {
    // `f_code` is hidden and excluded while `f_signature` covers it, so the projection
    // refuses. That is an authoring defect, not a record the engine could
    // not read: the caller gets the named refusal instead of an `unreadable_input` verdict.
    const signedArtifact = artifactOf(
      [showCode, gateRule],
      [
        {
          fieldId: 'f_signature',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_code'],
        },
      ],
    );
    const signature = {
      id: 'sig_01',
      mediaRefId: 'media_01',
      signerRole: 'OPERATOR',
      signedAt: '2026-11-20T14:06:00.000Z',
      schemaVersion: 4,
      coveredTargets: [{ fieldId: 'f_code' }],
      dataHash: 'a'.repeat(64),
      status: 'SIGNED',
    };
    const hidden = toEvaluationInput({
      values: { ...RECORD, f_flag: false, f_signature: signature },
    });
    expect(refusalCodeOf(() => exportSubmission(signedArtifact, hidden))).toBe(
      'SIGNATURE_COVER_EXCLUDED',
    );

    const approved = approvalOf(inputOf(), live);
    expect(refusalCodeOf(() => evaluateGate(signedArtifact, hidden, live, [approved]))).toBe(
      'SIGNATURE_COVER_EXCLUDED',
    );
  });
});

describe('the hash binds the domain the gate was decided in', () => {
  /** `itemId:status` for every item, so a swap is visible in one assertion. */
  function itemStatuses(report: EvaluationReport): readonly string[] {
    return gateItemsOf(report.gates?.['r_gate']).map((item) => `${item.itemId}:${item.status}`);
  }

  function decidedGateStatus(report: EvaluationReport): Outcome | undefined {
    return report.rules.find((rule) => rule.kind === 'gate')?.status;
  }

  type TableCommitmentView =
    | { readonly tableId: string; readonly tableVersion: number; readonly tableSha256: string }
    | { readonly tableId: string; readonly reason: LookupMissReason };

  /** What the hash binds about each table, reduced exactly as `gateInputHash` reads it. */
  function tableCommitmentsOf(report: EvaluationReport): readonly TableCommitmentView[] {
    return report.lookups
      .map(
        (entry): TableCommitmentView =>
          'tableSha256' in entry
            ? {
                tableId: entry.tableId,
                tableVersion: entry.tableVersion,
                tableSha256: entry.tableSha256,
              }
            : { tableId: entry.tableId, reason: entry.reason },
      )
      .sort((left, right) => (left.tableId < right.tableId ? -1 : 1));
  }

  function approvalOfArtifact(
    target: CompiledSchema,
    input: EvaluationInput,
    env: EvaluationEnv,
  ): GateOverride {
    const decided = evaluateGate(target, input, env);
    const gateResult = decided.report.rules.find((entry) => entry.ruleId === gateRule.ruleId);
    if (gateResult === undefined) throw new Error('the gate rule reported no result');
    return {
      gateId: gateRule.ruleId,
      actor: 'operator_17',
      reasonCode: 'REVIEW_APPROVAL',
      inputHash: gateInputHash(target, input, env, decided.report, gateRule.ruleId),
      ruleHash: gateResult.ruleHash,
      behaviorHash: decided.report.behaviorHash,
    };
  }

  it('moves with the tier, and reads an absent tier as the fail-closed evaluation default', () => {
    const input = inputOf();
    const fallback = hashOf(input, live);
    expect(DEFAULT_EVALUATION_TIER).toBe('client');
    expect(hashOf(input, { ...live, tier: DEFAULT_EVALUATION_TIER })).toBe(fallback);
    expect(hashOf(input, { ...live, tier: 'server' })).not.toBe(fallback);
  });

  it('binds the capability set, not the order or the repetition', () => {
    const input = inputOf();
    const first = hashOf(input, { ...live, capabilities: ['export', 'approve'] });
    expect(hashOf(input, { ...live, capabilities: ['approve', 'export', 'approve'] })).toBe(first);
    expect(hashOf(input, { ...live, capabilities: ['export'] })).not.toBe(first);
  });

  it('refuses a client-tier DEFERRED approval at the server tier, where the gate fails', () => {
    // The same record, rule and behaviour: only the tier the gate was decided in moves, and
    // that is exactly the fact an approval of a deferred gate must not survive.
    const serverArtifact = artifactOf([{ ...gateRule, evaluateOn: 'server' }]);
    const input = inputOf({ ...RECORD, f_flag: false });
    const clientEnv: EvaluationEnv = { ...live, tier: 'client' };

    const decided = evaluateGate(serverArtifact, input, clientEnv);
    expect(decided.hasGate && decided.outcome).toBe('DEFERRED');
    const approved = approvalOfArtifact(serverArtifact, input, clientEnv);

    const serverEnv: EvaluationEnv = { ...live, tier: 'server' };
    const blocked = evaluateGate(serverArtifact, input, serverEnv);
    expect(blocked.hasGate && blocked.outcome).toBe('BLOCKED');
    const replayed = evaluateGate(serverArtifact, input, serverEnv, [approved]);
    expect(replayed.hasGate && replayed.outcome).toBe('BLOCKED');
    expect(replayed.overrides.refused).toEqual([{ override: approved, reason: 'stale' }]);
  });

  /** A gate whose items both pass while the gate's own expression decides the rule. */
  const statusOnly = artifactOf([
    {
      ...gateRule,
      expr: 'f_flag',
      gate: {
        hard: false,
        items: [
          { itemId: 'g_code', expr: 'in_set(t_codes, f_code)', messageKey: 'gate.code' },
          { itemId: 'g_north', expr: 'f_region == "north"', messageKey: 'gate.rate' },
        ],
      },
    },
  ]);

  it('binds the pre-override gate status even when every item already passed', () => {
    // `f_flag` is the gate's own expression, so it decides the rule while both items keep
    // passing, and the artifact carries no `visible` rule, so neither the projection nor the
    // tables move: the gate status is the only member of the hash input that differs.
    const flagFails = inputOf({ ...RECORD, f_flag: false });
    const reportedFailure = evaluateGate(statusOnly, flagFails, live).report;
    const reportedPass = evaluateGate(statusOnly, inputOf(), live).report;
    expect(itemStatuses(reportedFailure)).toEqual(['g_code:PASS', 'g_north:PASS']);
    expect(itemStatuses(reportedPass)).toEqual(['g_code:PASS', 'g_north:PASS']);
    expect(decidedGateStatus(reportedFailure)).toBe('FAIL');
    expect(decidedGateStatus(reportedPass)).toBe('PASS');
    expect(tableCommitmentsOf(reportedFailure)).toEqual(tableCommitmentsOf(reportedPass));
    expect(gateInputHash(statusOnly, flagFails, live, reportedFailure, gateRule.ruleId)).not.toBe(
      gateInputHash(statusOnly, flagFails, live, reportedPass, gateRule.ruleId),
    );
  });

  it('binds each item status, so a swap is stale though the fold is unchanged', () => {
    // Two items with one failure each. The aggregate gate status is `FAIL` both times, and
    // only one table is read, so its commitment is the same in both reports: the item
    // statuses are the only member of the hash input that moved.
    const twoItems = artifactOf([
      {
        ...gateRule,
        expr: 'true',
        gate: {
          hard: false,
          items: [
            { itemId: 'g_code', expr: 'in_set(t_codes, f_code)', messageKey: 'gate.code' },
            { itemId: 'g_north', expr: 'f_region == "north"', messageKey: 'gate.rate' },
          ],
        },
      },
    ]);
    const codePasses = inputOf({ ...RECORD, f_region: 'south' });
    const northPasses = inputOf({ ...RECORD, f_code: 'beta' });
    const first = evaluateGate(twoItems, codePasses, live).report;
    const second = evaluateGate(twoItems, northPasses, live).report;

    expect(itemStatuses(first)).toEqual(['g_code:PASS', 'g_north:FAIL']);
    expect(itemStatuses(second)).toEqual(['g_code:FAIL', 'g_north:PASS']);
    expect(decidedGateStatus(first)).toBe('FAIL');
    expect(decidedGateStatus(second)).toBe('FAIL');
    expect(tableCommitmentsOf(first)).toEqual(tableCommitmentsOf(second));

    expect(gateInputHash(twoItems, codePasses, live, first, gateRule.ruleId)).not.toBe(
      gateInputHash(twoItems, codePasses, live, second, gateRule.ruleId),
    );
  });
});

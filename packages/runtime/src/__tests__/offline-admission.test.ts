import { describe, expect, it } from 'vitest';
import { canonicalHash, evaluate } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact, admitPinnedDatasets } from '@azx-pbc/axiom-runtime/cache';
import type { PinnedDatasetPin } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { CompiledSchema, ExprNode, LookupTableDocument } from '@azx-pbc/axiom-runtime';

/**
 * The offline admission gate, `DR-AX-05`.
 *
 * Both client applications call `admitOfflineArtifact` before a session opens, so this is the
 * function that decides whether a device paints a form or a stale screen. The cases below change
 * one fact at a time about what the device holds — its artifact text, its table bytes, its table
 * versions, its windows and its record date — because each of those is a state a real
 * installation reaches.
 */

const V1: LookupTableDocument = {
  tableId: 't_price',
  tableVersion: 1,
  binding: 'data',
  kind: 'set',
  values: ['basic'],
  effectiveFrom: '2026-01-01',
  effectiveTo: '2027-01-01',
};

const V2: LookupTableDocument = { ...V1, tableVersion: 2, values: ['basic', 'plus'] };

/** The bytes the artifact pins for v1: the canonical digest of the document above. */
const V1_SHA256 = canonicalHash(V1);

/** A dataset call with the table name as its first operand, as the compiler emits it. */
function inSet(tableId: string): ExprNode {
  return {
    kind: 'call',
    op: 'in_set',
    args: [
      { kind: 'path', path: tableId },
      { kind: 'path', path: 'f_service' },
    ],
  };
}

const ARTIFACT: CompiledSchema = {
  schemaId: 's_priced',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_service', primitive: 'string', control: 'select' }],
  datasets: [{ tableId: 't_price', tableVersion: 1, sha256: V1_SHA256 }],
  // The pin is required because a client-tier rule reaches it: admission ignores a pin no rule
  // can resolve, so the cases below would otherwise admit without checking the table at all.
  rules: [
    {
      ruleId: 'r_price',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_service',
      evaluateOn: 'client',
      messageKey: 'validate.price',
      expr: inSet('t_price'),
    },
  ],
  messages: {},
};

const PIN = canonicalHash(ARTIFACT);

const SERVER_ONLY: LookupTableDocument = {
  tableId: 't_server_only',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['internal'],
};

/**
 * A client artifact that pins two tables: one a client rule reads, and one only a server-tier
 * rule names. The server rule carries its authored expression rather than the compiler's stub, so
 * the case proves the tier decides reachability rather than the stub's literal.
 */
const CLIENT: CompiledSchema = {
  schemaId: 's_client',
  schemaVersion: 1,
  exprVersion: 1,
  target: 'client',
  fields: [{ fieldId: 'f_service', primitive: 'string', control: 'select' }],
  datasets: [
    { tableId: 't_price', tableVersion: 1, sha256: V1_SHA256 },
    { tableId: 't_server_only', tableVersion: 1, sha256: canonicalHash(SERVER_ONLY) },
  ],
  rules: [
    {
      ruleId: 'r_client',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_service',
      evaluateOn: 'client',
      messageKey: 'validate.price',
      expr: inSet('t_price'),
    },
    {
      ruleId: 'r_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_service',
      evaluateOn: 'server',
      messageKey: 'validate.price',
      expr: inSet('t_server_only'),
    },
  ],
  messages: {},
};

const CLIENT_PIN = canonicalHash(CLIENT);

/** A client artifact whose only pin no client rule can reach: an old build's server-only pin. */
const CLIENT_UNREADABLE: CompiledSchema = {
  ...CLIENT,
  datasets: [{ tableId: 't_server_only', tableVersion: 1, sha256: canonicalHash(SERVER_ONLY) }],
};

/** A behavior-bound table: it pins to the case and declares no effective window. */
const THRESHOLD: LookupTableDocument = {
  tableId: 't_threshold',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['low', 'high'],
};

/** An artifact whose only pin is that behavior-bound table. */
const THRESHOLD_ARTIFACT: CompiledSchema = {
  ...ARTIFACT,
  schemaId: 's_threshold',
  datasets: [{ tableId: 't_threshold', tableVersion: 1, sha256: canonicalHash(THRESHOLD) }],
  rules: [
    {
      ruleId: 'r_threshold',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_service',
      evaluateOn: 'client',
      messageKey: 'validate.threshold',
      expr: inSet('t_threshold'),
    },
  ],
};

const THRESHOLD_PIN = canonicalHash(THRESHOLD_ARTIFACT);

/** An artifact that reaches a windowed pin and a behavior-bound one, so the date must choose. */
const MIXED_ARTIFACT: CompiledSchema = {
  ...ARTIFACT,
  schemaId: 's_mixed',
  datasets: [
    { tableId: 't_price', tableVersion: 1, sha256: V1_SHA256 },
    { tableId: 't_threshold', tableVersion: 1, sha256: canonicalHash(THRESHOLD) },
  ],
  rules: [...(ARTIFACT.rules ?? []), ...(THRESHOLD_ARTIFACT.rules ?? [])],
};

function admit(
  overrides: Partial<{
    artifact: CompiledSchema;
    expectedSha256: string;
    tables: readonly LookupTableDocument[];
    recordDate: string | undefined;
  }> = {},
) {
  return admitOfflineArtifact({
    artifact: ARTIFACT,
    expectedSha256: PIN,
    tables: [V1],
    recordDate: '2026-09-01',
    ...overrides,
  });
}

describe('admitOfflineArtifact', () => {
  it('admits the version the artifact pins', () => {
    expect(admit()).toEqual({ kind: 'admitted' });
  });

  it('admits the pinned version while a newer one is cached beside it', () => {
    expect(admit({ tables: [V1, V2] })).toEqual({ kind: 'admitted' });
  });

  it('refuses a table whose bytes differ from the pinned digest, naming both digests', () => {
    // The artifact pins { tableId, tableVersion, sha256 }. A republished document under the same
    // version is the tamper a version number cannot see, so the gate must recompute the digest
    // and refuse it rather than admitting data the decision was never made on.
    const tampered: LookupTableDocument = { ...V1, values: ['not-the-authored-values'] };
    expect(canonicalHash(tampered)).not.toBe(V1_SHA256);
    const admission = admit({ tables: [tampered] });
    expect(admission).toEqual({
      kind: 'refused',
      reason: 'table_digest_mismatch',
      tables: [
        {
          tableId: 't_price',
          tableVersion: 1,
          expected: V1_SHA256,
          actual: canonicalHash(tampered),
        },
      ],
    });
  });

  it('binds the table bytes on the dataset reference itself', () => {
    const pin = ARTIFACT.datasets?.[0];
    expect(pin).toEqual({ tableId: 't_price', tableVersion: 1, sha256: V1_SHA256 });
  });

  it('admits the pinned version when the newer one comes first', () => {
    expect(admit({ tables: [V2, V1] })).toEqual({ kind: 'admitted' });
  });

  it('refuses a table held only at another version, naming the version it is missing', () => {
    const admission = admit({ tables: [V2] });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused' || admission.reason !== 'table_missing') {
      throw new Error(`expected table_missing, got ${JSON.stringify(admission)}`);
    }
    expect(admission.missing.map((entry) => entry.artifactVersion)).toEqual([1]);
    expect(admission.missing.map((entry) => entry.artifactId)).toEqual(['t_price']);
  });

  it('refuses a table whose window does not cover the record date', () => {
    const stale: LookupTableDocument = {
      ...V1,
      effectiveFrom: '2020-01-01',
      effectiveTo: '2021-01-01',
    };
    const artifact: CompiledSchema = {
      ...ARTIFACT,
      datasets: [{ tableId: 't_price', tableVersion: 1, sha256: canonicalHash(stale) }],
    };
    const admission = admit({
      artifact,
      expectedSha256: canonicalHash(artifact),
      tables: [stale],
    });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused' || admission.reason !== 'table_stale') return;
    expect(admission.stale.map((entry) => entry.artifactId)).toEqual(['t_price']);
  });

  it('refuses an artifact whose canonical text is not the pinned digest', () => {
    const admission = admit({ artifact: { ...ARTIFACT, schemaVersion: 2 } });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused' || admission.reason !== 'artifact_hash') {
      throw new Error(`expected artifact_hash, got ${JSON.stringify(admission)}`);
    }
    expect(admission.expected).toBe(PIN);
    expect(admission.actual).toBe(canonicalHash({ ...ARTIFACT, schemaVersion: 2 }));
  });

  it('refuses a data-bound artifact with no record date to check its tables against', () => {
    const admission = admit({ recordDate: undefined });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused') return;
    expect(admission.reason).toBe('no_record_date');
    if (admission.reason !== 'no_record_date') return;
    expect(admission.tables).toEqual(['t_price']);
  });

  it('admits a behavior-bound table with no record date and still resolves the same rows', () => {
    // `DATA-2.1.2`: a behavior table pins to the case and carries no window, so nothing about its
    // coverage reads a date. Demanding one would force the device to invent the one fact this
    // library refuses to read from a clock.
    expect(
      admit({
        artifact: THRESHOLD_ARTIFACT,
        expectedSha256: THRESHOLD_PIN,
        tables: [THRESHOLD],
        recordDate: undefined,
      }),
    ).toEqual({ kind: 'admitted' });

    // Admission does not change how the table answers: a member and a non-member resolve with the
    // same table identity and digest, and no `asOfDate`, because the table never reads one.
    const store = new MemoryLookupStore([THRESHOLD]);
    const lookupsOf = (value: string) =>
      evaluate(
        THRESHOLD_ARTIFACT,
        { values: { f_service: value } },
        { tier: 'client', lookup: store },
      ).lookups;
    const identity = {
      tableId: 't_threshold',
      tableVersion: 1,
      tableSha256: canonicalHash(THRESHOLD),
    };
    expect(lookupsOf('low')).toEqual([
      { ...identity, key: ['low'], hit: true, matchedRowId: null },
    ]);
    expect(lookupsOf('unlisted')).toEqual([
      { ...identity, key: ['unlisted'], hit: false, matchedRowId: null },
    ]);
    // A date the caller does have would not change the answer: the table never reads one.
    const withDate = evaluate(
      THRESHOLD_ARTIFACT,
      { values: { f_service: 'low' } },
      { tier: 'client', recordDate: '2026-09-01', lookup: store },
    );
    expect(withDate.lookups).toEqual(lookupsOf('low'));
  });

  it('names only the window-bound table when a record date is missing', () => {
    // Both pins are held and verified; only `t_price` would read the date. Naming it alone is
    // what lets a device tell "this table needs a date" from "my cache is wrong".
    expect(
      admit({
        artifact: MIXED_ARTIFACT,
        expectedSha256: canonicalHash(MIXED_ARTIFACT),
        tables: [V1, THRESHOLD],
        recordDate: undefined,
      }),
    ).toEqual({ kind: 'refused', reason: 'no_record_date', tables: ['t_price'] });
  });

  it('still demands a date from a copy that states a window, whatever its binding says', () => {
    // `DATA-2.1.2` says a behavior table carries no window, so a copy that states one is windowed
    // in fact. Reading the binding alone would skip the date that stated window must be tested
    // against.
    const windowed: LookupTableDocument = {
      ...THRESHOLD,
      effectiveFrom: '2026-01-01',
      effectiveTo: '2027-01-01',
    };
    const artifact: CompiledSchema = {
      ...THRESHOLD_ARTIFACT,
      datasets: [{ tableId: 't_threshold', tableVersion: 1, sha256: canonicalHash(windowed) }],
    };
    expect(
      admit({
        artifact,
        expectedSha256: canonicalHash(artifact),
        tables: [windowed],
        recordDate: undefined,
      }),
    ).toEqual({ kind: 'refused', reason: 'no_record_date', tables: ['t_threshold'] });
  });

  it('does not read a pin it holds no copy of as date-free', () => {
    // The binding lives in the held document. With no copy, the gate cannot see it, so it does not
    // assume the answer that admits: the date is demanded rather than a table that was never held.
    expect(
      admit({
        artifact: THRESHOLD_ARTIFACT,
        expectedSha256: THRESHOLD_PIN,
        tables: [],
        recordDate: undefined,
      }),
    ).toEqual({ kind: 'refused', reason: 'no_record_date', tables: ['t_threshold'] });
  });

  it('admits a behavior-only artifact with no record date, because it pins no table', () => {
    const { datasets: _pinned, ...behavior } = ARTIFACT;
    const unpinned: CompiledSchema = behavior;
    expect(
      admit({
        artifact: unpinned,
        expectedSha256: canonicalHash(unpinned),
        tables: [],
        recordDate: undefined,
      }),
    ).toEqual({ kind: 'admitted' });
  });

  it('refuses no_record_date before an unbound pin when both defects are present', () => {
    const unbound = {
      ...ARTIFACT,
      datasets: [{ tableId: 't_price', tableVersion: 1 }],
    } as unknown as CompiledSchema;
    expect(
      admit({
        artifact: unbound,
        expectedSha256: canonicalHash(unbound),
        tables: [V1],
        recordDate: undefined,
      }),
    ).toEqual({ kind: 'refused', reason: 'no_record_date', tables: ['t_price'] });
  });
});

describe('a client artifact pins only what a client rule can read', () => {
  it('verifies the table a client rule reads and its digest', () => {
    expect(admit({ artifact: CLIENT, expectedSha256: CLIENT_PIN, tables: [V1] })).toEqual({
      kind: 'admitted',
    });
  });

  it('does not demand a table only a server-tier rule names', () => {
    // `t_server_only` is pinned but unreachable on the device: no client rule resolves it, and a
    // server-tier rule is deferred even when it carries its authored expression. The device must
    // not be asked to hold bytes no evaluation can use.
    expect(admit({ artifact: CLIENT, expectedSha256: CLIENT_PIN, tables: [V1] })).toEqual({
      kind: 'admitted',
    });
  });

  it('admits an artifact whose only pin no client rule can read, with no tables and no date', () => {
    // The red-first case: before pins were tier-aware this demanded `t_server_only` and, with no
    // record date, refused `no_record_date`. An unreadable pin is not a data requirement.
    expect(
      admit({
        artifact: CLIENT_UNREADABLE,
        expectedSha256: canonicalHash(CLIENT_UNREADABLE),
        tables: [],
        recordDate: undefined,
      }),
    ).toEqual({ kind: 'admitted' });
  });

  it('still refuses a tampered copy of the table a client rule reads', () => {
    const tampered: LookupTableDocument = { ...V1, values: ['tampered'] };
    const admission = admit({
      artifact: CLIENT,
      expectedSha256: CLIENT_PIN,
      tables: [tampered],
    });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused') return;
    expect(admission.reason).toBe('table_digest_mismatch');
  });

  it('refuses a pin that carries no digest rather than resolving an unverified table', () => {
    // A legacy or hand-built artifact can omit the digest at runtime; a version is a name, and a
    // name is not the bytes. The gate fails closed and names the table.
    const unbound = {
      ...ARTIFACT,
      datasets: [{ tableId: 't_price', tableVersion: 1 }],
    } as unknown as CompiledSchema;
    const admission = admit({ artifact: unbound, expectedSha256: canonicalHash(unbound) });
    expect(admission).toEqual({
      kind: 'refused',
      reason: 'table_digest_missing',
      tables: [{ tableId: 't_price', tableVersion: 1 }],
    });
  });
});

const PRICE_PINS: readonly PinnedDatasetPin[] = [
  { tableId: 't_price', tableVersion: 1, sha256: V1_SHA256 },
];

const CLIENT_PINS: readonly PinnedDatasetPin[] = [
  { tableId: 't_price', tableVersion: 1, sha256: V1_SHA256 },
  { tableId: 't_server_only', tableVersion: 1, sha256: canonicalHash(SERVER_ONLY) },
];

describe('admitPinnedDatasets', () => {
  it('admits an empty pin list', () => {
    expect(admitPinnedDatasets({ pins: [], tables: [], recordDate: undefined })).toEqual({
      kind: 'admitted',
    });
  });

  it('admits a windowed copy covering the record date and agrees with admitOfflineArtifact', () => {
    expect(
      admitPinnedDatasets({ pins: PRICE_PINS, tables: [V1], recordDate: '2026-09-01' }),
    ).toEqual(admit());
  });

  it('agrees with admitOfflineArtifact on no_record_date', () => {
    expect(admitPinnedDatasets({ pins: PRICE_PINS, tables: [V1], recordDate: undefined })).toEqual(
      admit({ recordDate: undefined }),
    );
  });

  it('refuses an unbound pin without a cast', () => {
    expect(
      admitPinnedDatasets({
        pins: [{ tableId: 't_price', tableVersion: 1 }],
        tables: [V1],
        recordDate: '2026-09-01',
      }),
    ).toEqual({
      kind: 'refused',
      reason: 'table_digest_missing',
      tables: [{ tableId: 't_price', tableVersion: 1 }],
    });
  });

  it('refuses no_record_date before an unbound pin when both defects are present', () => {
    expect(
      admitPinnedDatasets({
        pins: [{ tableId: 't_price', tableVersion: 1 }],
        tables: [V1],
        recordDate: undefined,
      }),
    ).toEqual({ kind: 'refused', reason: 'no_record_date', tables: ['t_price'] });
  });

  it('agrees with admitOfflineArtifact on table_digest_missing', () => {
    const unbound = {
      ...ARTIFACT,
      datasets: [{ tableId: 't_price', tableVersion: 1 }],
    } as unknown as CompiledSchema;
    expect(
      admitPinnedDatasets({
        pins: unbound.datasets ?? [],
        tables: [V1],
        recordDate: '2026-09-01',
      }),
    ).toEqual(admit({ artifact: unbound, expectedSha256: canonicalHash(unbound) }));
  });

  it('agrees with admitOfflineArtifact on table_missing', () => {
    expect(
      admitPinnedDatasets({ pins: PRICE_PINS, tables: [V2], recordDate: '2026-09-01' }),
    ).toEqual(admit({ tables: [V2] }));
  });

  it('agrees with admitOfflineArtifact on table_digest_mismatch', () => {
    const tampered: LookupTableDocument = { ...V1, values: ['not-the-authored-values'] };
    expect(
      admitPinnedDatasets({ pins: PRICE_PINS, tables: [tampered], recordDate: '2026-09-01' }),
    ).toEqual(admit({ tables: [tampered] }));
  });

  it('agrees with admitOfflineArtifact on table_stale', () => {
    const stale: LookupTableDocument = {
      ...V1,
      effectiveFrom: '2020-01-01',
      effectiveTo: '2021-01-01',
    };
    const artifact: CompiledSchema = {
      ...ARTIFACT,
      datasets: [{ tableId: 't_price', tableVersion: 1, sha256: canonicalHash(stale) }],
    };
    const pins = artifact.datasets ?? [];
    expect(admitPinnedDatasets({ pins, tables: [stale], recordDate: '2026-09-01' })).toEqual(
      admit({ artifact, expectedSha256: canonicalHash(artifact), tables: [stale] }),
    );
  });

  it('admits a behavior-bound date-free copy without a record date', () => {
    const pins = THRESHOLD_ARTIFACT.datasets ?? [];
    expect(admitPinnedDatasets({ pins, tables: [THRESHOLD], recordDate: undefined })).toEqual({
      kind: 'admitted',
    });
  });

  it('ignores extra unrelated tables', () => {
    expect(
      admitPinnedDatasets({
        pins: PRICE_PINS,
        tables: [V1, THRESHOLD, SERVER_ONLY],
        recordDate: '2026-09-01',
      }),
    ).toEqual({ kind: 'admitted' });
  });

  it('admits a complete pin list including a server-only pin', () => {
    expect(
      admitPinnedDatasets({
        pins: CLIENT_PINS,
        tables: [V1, SERVER_ONLY],
        recordDate: '2026-09-01',
      }),
    ).toEqual({ kind: 'admitted' });
  });

  it('refuses a missing server-only pin that admitOfflineArtifact still admits', () => {
    expect(
      admitPinnedDatasets({ pins: CLIENT_PINS, tables: [V1], recordDate: '2026-09-01' }),
    ).toEqual({
      kind: 'refused',
      reason: 'table_missing',
      missing: [
        {
          artifactId: 't_server_only',
          artifactVersion: 1,
          sha256: canonicalHash(SERVER_ONLY),
        },
      ],
      stale: [],
    });
    expect(admit({ artifact: CLIENT, expectedSha256: CLIENT_PIN, tables: [V1] })).toEqual({
      kind: 'admitted',
    });
  });

  it('refuses a mismatched server-only pin that admitOfflineArtifact still admits', () => {
    const tampered: LookupTableDocument = { ...SERVER_ONLY, values: ['not-the-authored-values'] };
    expect(
      admitPinnedDatasets({ pins: CLIENT_PINS, tables: [V1, tampered], recordDate: '2026-09-01' }),
    ).toEqual({
      kind: 'refused',
      reason: 'table_digest_mismatch',
      tables: [
        {
          tableId: 't_server_only',
          tableVersion: 1,
          expected: canonicalHash(SERVER_ONLY),
          actual: canonicalHash(tampered),
        },
      ],
    });
    expect(admit({ artifact: CLIENT, expectedSha256: CLIENT_PIN, tables: [V1, tampered] })).toEqual(
      {
        kind: 'admitted',
      },
    );
  });
});

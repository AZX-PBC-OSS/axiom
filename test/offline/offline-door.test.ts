import { compile, compileDataset, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  canonicalHash,
  canonicalizeRestricted,
  evaluate,
  evaluateSubmission,
  readArtifact,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact, checkReadiness } from '@azx-pbc/axiom-runtime/cache';
import type { ArtifactRequirement, AvailableArtifact } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { describe, expect, it } from 'vitest';

/**
 * The device's door, proved through the public entries only.
 *
 * `admitOfflineArtifact` and `checkReadiness` are what an offline client calls before a session
 * opens, so this suite states the promises a device relies on rather than the internals that make
 * them: the artifact must be the digest the host pinned, each pinned table must be the exact
 * canonical bytes the artifact names, a table no client rule can reach is not a device
 * requirement, readiness names what is absent, and a server-tier rule reports `DEFERRED` without
 * making the report irreproducible.
 *
 * Where a promise is enforced by a second door — the tier pairing by evaluation, the publish
 * verdict by `verifyPublishReadiness` — the case names that door instead of pretending admission
 * answers a question it has no argument for: `admitOfflineArtifact` takes no tier, so it cannot
 * refuse a document for its target, and the cases below state what it does instead.
 */

const RECORD_DATE = '2026-09-01';

/** A data-bound table the client rule reads, with its half-open window. */
const PRICE: LookupTableDocument = {
  tableId: 't_price',
  tableVersion: 1,
  binding: 'data',
  kind: 'set',
  values: ['basic', 'plus'],
  effectiveFrom: '2026-01-01',
  effectiveTo: '2027-01-01',
};

/** A table only the document's server-tier rule reads. */
const SERVER_ONLY: LookupTableDocument = {
  tableId: 't_server_only',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['internal'],
};

/** The same table at the same version with different bytes: the republish a version cannot see. */
const REPUBLISHED_PRICE: LookupTableDocument = {
  ...PRICE,
  values: ['basic', 'plus', 'staff'],
};

/** A table whose window closes before the record date, pinned as its own document. */
const EXPIRED_PRICE: LookupTableDocument = {
  ...PRICE,
  effectiveFrom: '2020-01-01',
  effectiveTo: '2021-01-01',
};

/** One document with a client rule that reads `t_price` and a server rule that reads the other. */
const DOCUMENT = {
  schemaId: 's_offline_door',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_service',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.service',
      options: [{ code: 'basic', labelKey: 'option.basic' }],
    },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer', labelKey: 'field.qty' },
  ],
  datasets: [
    { tableId: 't_price', tableVersion: 1 },
    { tableId: 't_server_only', tableVersion: 1 },
  ],
  rules: [
    {
      ruleId: 'r_price',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_service',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'validate.price',
      expr: 'in_set(t_price, f_service)',
    },
    {
      ruleId: 'r_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_service',
      evaluateOn: 'server',
      severity: 'block',
      messageKey: 'validate.server',
      expr: 'in_set(t_server_only, f_service)',
      // A case only the server artifact carries: a client compile strips it with the stub.
      testCases: [{ caseId: 'c_server', values: { f_service: 'internal' }, expected: 'PASS' }],
    },
  ],
  messages: {
    'field.service': { en: 'Service' },
    'option.basic': { en: 'Basic' },
    'field.qty': { en: 'Quantity' },
    'validate.price': { en: 'Choose a priced service.' },
    'validate.server': { en: 'Service is not available.' },
  },
};

/** The table declarations the document's pins are bound to, compiled by the public door. */
const DECLARATIONS = [PRICE, SERVER_ONLY].map((table) => {
  const compiled = compileDataset({ format: 'json', text: JSON.stringify(table) });
  if (!compiled.ok) throw new Error(`the fixture table did not compile: ${table.tableId}`);
  return compiled.dataset.declaration;
});

function compileOrThrow(target: 'client' | 'server'): CompiledSchema {
  const result = compile(JSON.stringify(DOCUMENT), { target, datasets: DECLARATIONS });
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.code} ${entry.path}`).join('\n'));
  }
  return result.schema;
}

const CLIENT = compileOrThrow('client');
const SERVER = compileOrThrow('server');

/** The device's record, which supplies the client rule's value and leaves the rest absent. */
const RECORD = { values: { f_service: 'basic', f_qty: 4 } };

function admit(overrides: Partial<Parameters<typeof admitOfflineArtifact>[0]> = {}) {
  return admitOfflineArtifact({
    artifact: CLIENT,
    expectedSha256: canonicalHash(CLIENT),
    tables: [PRICE],
    recordDate: RECORD_DATE,
    ...overrides,
  });
}

describe('the artifact digest is the device was told to expect', () => {
  it('refuses an artifact whose canonical text is not the pinned digest, naming both', () => {
    const expected = canonicalHash(CLIENT);
    const admission = admit({ expectedSha256: '0'.repeat(64) });
    expect(admission).toEqual({
      kind: 'refused',
      reason: 'artifact_hash',
      expected: '0'.repeat(64),
      actual: expected,
    });
  });

  it('admits exactly the pinned document with the pinned table', () => {
    expect(admit()).toEqual({ kind: 'admitted' });
  });
});

describe('a pinned table digest binds the bytes, not the version', () => {
  it('refuses a same-version republished table and names both digests', () => {
    const admission = admit({ tables: [REPUBLISHED_PRICE] });
    expect(admission).toEqual({
      kind: 'refused',
      reason: 'table_digest_mismatch',
      tables: [
        {
          tableId: 't_price',
          tableVersion: 1,
          expected: canonicalHash(PRICE),
          actual: canonicalHash(REPUBLISHED_PRICE),
        },
      ],
    });
  });

  it('admits the pinned bytes beside a newer version a device also cached', () => {
    const newer: LookupTableDocument = { ...PRICE, tableVersion: 2, values: ['basic'] };
    expect(admit({ tables: [newer, PRICE] })).toEqual({ kind: 'admitted' });
  });

  it('refuses a pin that names a version but carries no digest', () => {
    // A version is a name, not the bytes the decision was made on. The receipt admits the
    // document; admission refuses the pin because no digest can bind what the device holds.
    const withoutDigest = {
      ...CLIENT,
      datasets: (CLIENT.datasets ?? []).map(({ tableId, tableVersion }) => ({
        tableId,
        tableVersion,
      })),
    };
    const read = readArtifact(withoutDigest);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(
      admitOfflineArtifact({
        artifact: read.artifact,
        expectedSha256: canonicalHash(read.artifact),
        tables: [PRICE],
        recordDate: RECORD_DATE,
      }),
    ).toEqual({
      kind: 'refused',
      reason: 'table_digest_missing',
      tables: [{ tableId: 't_price', tableVersion: 1 }],
    });
  });
});

describe('the tier is part of what an artifact states', () => {
  it('compiles the device artifact with a client target and strips the server rule', () => {
    expect(CLIENT.target).toBe('client');
    // A server artifact states no target: absent means the default.
    expect(SERVER.target).toBeUndefined();

    const clientRule = CLIENT.rules?.find((rule) => rule.ruleId === 'r_server');
    const serverRule = SERVER.rules?.find((rule) => rule.ruleId === 'r_server');
    expect(clientRule?.evaluateOn).toBe('server');
    // The device keeps the declaration and loses the authored check and its case.
    expect(clientRule?.testCases).toBeUndefined();
    expect(serverRule?.testCases).toHaveLength(1);
    expect(canonicalizeRestricted(clientRule?.expr)).not.toBe(
      canonicalizeRestricted(serverRule?.expr),
    );
  });

  it('refuses a client artifact paired with the server tier before any rule reads a value', () => {
    // A client artifact's server rules are stubs, so a server host that evaluated it would
    // credit each stub as a check it never ran. The refusal is the evaluation door's, and both
    // public doors reach it: the stateless one and the submission boundary.
    expect(() => evaluate(CLIENT, RECORD, { tier: 'server' })).toThrow(AxiomError);
    expect(() => evaluate(CLIENT, RECORD, { tier: 'server' })).toThrow(
      /client artifact cannot be evaluated at the server tier/,
    );
    expect(() => evaluateSubmission(CLIENT, RECORD, { tier: 'server' })).toThrow(
      /client artifact cannot be evaluated at the server tier/,
    );
  });

  it('refuses a device artifact as publish evidence and names the server artifact', () => {
    const verdict = verifyPublishReadiness(CLIENT);
    expect(verdict.ready).toBe(false);
    if (verdict.ready) return;
    expect(verdict.gaps.map((gap) => gap.kind)).toContain('client_artifact');
  });

  it('does not admit a server artifact against the tables a device holds', () => {
    // Admission has no tier argument: it cannot judge a target, so a server document is refused
    // by the pins it names. Every table a server artifact pins is required, including the one a
    // client compile prunes, so the device's own table set refuses the server artifact.
    const admission = admitOfflineArtifact({
      artifact: SERVER,
      expectedSha256: canonicalHash(SERVER),
      tables: [PRICE],
      recordDate: RECORD_DATE,
    });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused' || admission.reason !== 'table_missing') {
      throw new Error(`expected table_missing, got ${JSON.stringify(admission)}`);
    }
    expect(admission.missing.map((entry) => entry.artifactId)).toEqual(['t_server_only']);
  });

  it('answers bytes and tables, never who is asking: the tier is refused where it is stated', () => {
    // The door is tier-blind on purpose, and the boundary is worth stating: given every pin the
    // server document names, it admits. The target is refused at the doors that state a tier —
    // `evaluate`/`evaluateSubmission` for the pairing, `verifyPublishReadiness` for publish
    // evidence — and a device host ships the client compile, which omits the server pins.
    expect(
      admitOfflineArtifact({
        artifact: SERVER,
        expectedSha256: canonicalHash(SERVER),
        tables: [PRICE, SERVER_ONLY],
        recordDate: RECORD_DATE,
      }),
    ).toEqual({ kind: 'admitted' });
    // The guarantee a device relies on is unchanged: the server rule still defers on the device.
    const report = evaluate(SERVER, RECORD, {
      tier: 'client',
      recordDate: RECORD_DATE,
      lookup: new MemoryLookupStore([PRICE, SERVER_ONLY]),
    });
    expect(report.rules.find((rule) => rule.ruleId === 'r_server')?.status).toBe('DEFERRED');
  });
});

describe('a table no client rule can reach is not a device requirement', () => {
  it('pins only the table the client rule reads', () => {
    expect(CLIENT.datasets?.map((ref) => ref.tableId)).toEqual(['t_price']);
    // The server artifact keeps the pin, because its rule reads that table.
    expect(SERVER.datasets?.map((ref) => ref.tableId)).toEqual(['t_price', 't_server_only']);
  });

  it('admits an older client artifact that still carries the unreachable pin', () => {
    // Artifacts compiled before pins were tier-aware still name the server table. Admission
    // walks the client-tier rules, so a pin no device evaluation can resolve is not required.
    const older: CompiledSchema = {
      ...CLIENT,
      datasets: [
        ...(CLIENT.datasets ?? []),
        { tableId: 't_server_only', tableVersion: 1, sha256: canonicalHash(SERVER_ONLY) },
      ],
    };
    expect(
      admit({ artifact: older, expectedSha256: canonicalHash(older), tables: [PRICE] }),
    ).toEqual({ kind: 'admitted' });
  });
});

describe('checkReadiness names what is absent or stale', () => {
  /** The requirement an artifact pin states for one table. */
  function requirementOf(table: LookupTableDocument): ArtifactRequirement {
    return {
      artifactId: table.tableId,
      artifactVersion: table.tableVersion,
      sha256: canonicalHash(table),
    };
  }

  /** What a device holds for one table document, in the readiness fold's shape. */
  function heldOf(table: LookupTableDocument): AvailableArtifact {
    return {
      artifactId: table.tableId,
      artifactVersion: table.tableVersion,
      sha256: canonicalHash(table),
      ...(table.binding === undefined ? {} : { binding: table.binding }),
      ...(table.effectiveFrom === undefined ? {} : { effectiveFrom: table.effectiveFrom }),
      ...(table.effectiveTo === undefined ? {} : { effectiveTo: table.effectiveTo }),
    };
  }

  const priceRequirement = requirementOf(PRICE);
  const serverRequirement = requirementOf(SERVER_ONLY);
  const priceHeld = heldOf(PRICE);
  const serverHeld = heldOf(SERVER_ONLY);
  const RANGE = { from: RECORD_DATE, to: RECORD_DATE };

  /** The one reading of "ready" this door states: nothing required is missing or stale. */
  function isReady(
    required: readonly ArtifactRequirement[],
    available: readonly AvailableArtifact[],
  ) {
    const report = checkReadiness(required, available, RANGE);
    return {
      ready: report.missing.length === 0 && report.stale.length === 0,
      report,
    };
  }

  it('is ready only when every pinned table is present and current', () => {
    const { ready, report } = isReady(
      [priceRequirement, serverRequirement],
      [priceHeld, serverHeld],
    );
    expect(ready).toBe(true);
    expect(report.available).toEqual([priceRequirement, serverRequirement]);
    expect(report.missing).toEqual([]);
    expect(report.stale).toEqual([]);
  });

  it('names the table the device does not hold, and keeps the rest available', () => {
    const { ready, report } = isReady([priceRequirement, serverRequirement], [priceHeld]);
    expect(ready).toBe(false);
    expect(report.available).toEqual([priceRequirement]);
    expect(report.missing).toEqual([serverRequirement]);
    expect(report.stale).toEqual([]);
  });

  it('treats a copy filed under another digest as missing, not available', () => {
    const { report } = isReady(
      [priceRequirement],
      [{ ...priceHeld, sha256: canonicalHash(REPUBLISHED_PRICE) }],
    );
    expect(report.available).toEqual([]);
    expect(report.missing).toEqual([priceRequirement]);
  });

  it('reports a verified table whose window misses the record date as stale', () => {
    const expired = requirementOf(EXPIRED_PRICE);
    const { ready, report } = isReady([expired], [heldOf(EXPIRED_PRICE)]);
    expect(ready).toBe(false);
    expect(report.available).toEqual([]);
    expect(report.stale).toEqual([expired]);
  });

  it('lets a behavior-bound table cover every date', () => {
    const { ready } = isReady([serverRequirement], [serverHeld]);
    expect(ready).toBe(true);
  });

  it('agrees with admission about the tables a client artifact pins', () => {
    const required = (CLIENT.datasets ?? []).map((ref) => ({
      artifactId: ref.tableId,
      artifactVersion: ref.tableVersion,
      sha256: ref.sha256,
    }));
    const admitted = isReady(required, [heldOf(PRICE)]);
    expect(admitted.ready).toBe(true);
    expect(admit()).toEqual({ kind: 'admitted' });

    const republished = isReady(required, [heldOf(REPUBLISHED_PRICE)]);
    expect(republished.ready).toBe(false);
    expect(republished.report.missing.map((entry) => entry.artifactId)).toEqual(['t_price']);
    expect(admit({ tables: [REPUBLISHED_PRICE] })).toMatchObject({
      kind: 'refused',
      reason: 'table_digest_mismatch',
    });
  });
});

describe('a server-tier rule reports DEFERRED offline, reproducibly', () => {
  it('defers the server check and reproduces the same report bytes on a second run', () => {
    // Nothing is admitted that the device does not hold: the gate is the one the host calls
    // before this evaluation, and each run gets a fresh store from the admitted documents.
    expect(admit()).toEqual({ kind: 'admitted' });
    const run = () =>
      evaluate(CLIENT, RECORD, {
        tier: 'client',
        recordDate: RECORD_DATE,
        lookup: new MemoryLookupStore([PRICE]),
      });

    const first = run();
    const server = first.rules.find((rule) => rule.ruleId === 'r_server');
    expect(server?.status).toBe('DEFERRED');
    expect(first.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'DEFERRED_SERVER_CHECK', ruleId: 'r_server' }),
    );
    // The client rule still decided against the admitted table.
    expect(first.rules.find((rule) => rule.ruleId === 'r_price')?.status).toBe('PASS');

    const second = run();
    expect(second.reportHash).toBe(first.reportHash);
    expect(canonicalizeRestricted(second)).toBe(canonicalizeRestricted(first));
  });
});

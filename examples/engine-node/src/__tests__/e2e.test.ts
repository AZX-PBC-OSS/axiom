import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalHash, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { verifyArtifactHash } from '@azx-pbc/axiom-runtime/cache';
import { axiomInvocations, checkFixtures } from '../build-fixtures.js';
import { checkVectors } from '../build-vectors.js';
import { FIXTURE_NAMES, fixtureDirectory, loadFixtures } from '../artifacts.js';
import { CLOSE_OUT_PARTS } from '../e2e/inspection.js';
import { recordedResolutionDate } from '../e2e/replay.js';
import { designatesBothPrimaries } from '../e2e/report-contract.js';
import { failedClaims } from '../claim.js';
import { formatE2e, formatFailures, runE2e } from '../e2e.js';

/**
 * The business-process harness, end to end.
 *
 * The run is the proof: `runE2e()` loads the four committed fixtures through their pins, proves
 * every claim the harness makes, and prints one line per fixture. These cases hold that run to
 * its evidence — the committed vectors, the hash domains each check reads, the regenerators that
 * must find the committed files current — so a module deleted from the harness fails here rather
 * than shrinking a file unnoticed.
 */

const run = await runE2e();

describe('the four business-process fixtures', () => {
  it('proves every claim every module makes', () => {
    expect(failedClaims(run.claims)).toEqual([]);
    expect(formatFailures(run)).toBe('');
  });

  it('prints one report line per fixture, then the claim count', () => {
    const lines = formatE2e(run).trimEnd().split('\n');
    expect(lines.slice(0, 4)).toEqual(
      run.fixtures.map((entry) => `fixture ${entry.name} reportHash ${entry.proof.reportHash}`),
    );
    expect(lines[4]).toMatch(/^claims \d+\/\d+ hold$/u);
    expect(run.fixtures.map((entry) => entry.name)).toEqual([...FIXTURE_NAMES]);
  });

  it('matches each fixture vector byte for byte, not only by hash', async () => {
    const fixtures = await loadFixtures();
    for (const fixture of fixtures) {
      const proof = run.fixtures.find((entry) => entry.name === fixture.name)?.proof;
      expect(proof?.reportHash).toBe(fixture.vector.expectedReportHash);
      expect(proof?.reportJson).toBe(canonicalizeRestricted(fixture.vector.expectedReport));
    }
  });
});

describe('the replay provenance', () => {
  it('reads the replay date from the committed report, and refuses a report that records none', async () => {
    const fixture = (await loadFixtures()).find((entry) => entry.name === 'scheduling');
    if (fixture === undefined) throw new Error('the corpus holds no scheduling fixture');
    const recorded = recordedResolutionDate(fixture.vector.expectedReport);
    expect(recorded).toBe(fixture.vector.env.recordDate);
    expect(recorded).toMatch(/^\d{4}-\d{2}-\d{2}$/u);

    // A report that resolved no dated table has no clock to replay at; a second date would mean
    // one evaluation was recorded against two clocks, which a single replay cannot reproduce.
    expect(() =>
      recordedResolutionDate({ lookups: [{ tableId: 't_missing', reason: 'missing_table' }] }),
    ).toThrow(/records no resolution date/u);
    expect(() =>
      recordedResolutionDate({
        lookups: [
          { tableId: 't_a', asOfDate: '2026-09-01' },
          { tableId: 't_b', asOfDate: '2026-09-02' },
        ],
      }),
    ).toThrow(/more than one resolution date/u);
  });
});

describe('the report primary designation', () => {
  it('requires one entry in each section, so an absent section cannot pass the claim', () => {
    // The old comparison passed here: an undefined primary equalled an absent section's key.
    expect(designatesBothPrimaries({})).toBe(false);
    expect(designatesBothPrimaries({ primaryGateId: 'r_gate', gates: { r_gate: {} } })).toBe(false);
    expect(
      designatesBothPrimaries({
        primaryGateId: 'r_gate',
        primaryScreenId: 'r_screen',
        gates: { r_gate: {} },
        screens: { r_screen: {} },
      }),
    ).toBe(true);
    expect(
      designatesBothPrimaries({
        primaryGateId: 'r_gate',
        primaryScreenId: 'r_screen',
        gates: { r_gate: {}, r_extra: {} },
        screens: { r_screen: {} },
      }),
    ).toBe(false);
  });
});

describe('the hash domains', () => {
  it('checks the artifact pin against raw bytes and refuses the canonical text of the same document', async () => {
    const fixture = (await loadFixtures()).find((entry) => entry.name === 'signup');
    if (fixture === undefined) throw new Error('the corpus holds no signup fixture');
    const pin = JSON.parse(
      await readFile(path.join(fixtureDirectory('signup'), 'fixture.json'), 'utf8'),
    ) as Readonly<Record<string, unknown>>;
    const expected = String(pin['artifactSha256']);

    expect(verifyArtifactHash({ bytes: fixture.artifactBytes }, expected)).toBe(true);
    // The same document, canonicalised and re-encoded: the raw-byte digest no longer matches,
    // which is why a table's `tableSha256` is never compared with `verifyArtifactHash`.
    const canonicalText = new TextEncoder().encode(canonicalizeRestricted(fixture.artifact));
    expect(verifyArtifactHash({ bytes: canonicalText }, expected)).toBe(false);
  });

  it('checks a table hash against the document’s canonical text, which its raw bytes do not produce', async () => {
    const fixture = (await loadFixtures()).find((entry) => entry.name === 'scheduling');
    if (fixture === undefined) throw new Error('the corpus holds no scheduling fixture');
    const proof = run.scheduling;
    const membership = proof.lookups.find((entry) => entry.tableId === 't_service_catalogue');
    if (membership === undefined || !('tableSha256' in membership)) {
      throw new Error('the scheduling fixture resolved no catalogue table');
    }
    const document = fixture.tables.find((table) => table.tableId === 't_service_catalogue');
    if (document === undefined) throw new Error('the fixture holds no catalogue document');

    expect(canonicalHash(document)).toBe(membership.tableSha256);
    const rawBytes = await readFile(path.join(fixtureDirectory('scheduling'), 'catalogue.v1.json'));
    const rawDigest = createHash('sha256').update(rawBytes).digest('hex');
    expect(rawDigest).not.toBe(membership.tableSha256);
  });
});

describe('the fixtures are current', () => {
  it('recompiles every artifact and dataset through the command line and finds no difference', async () => {
    expect(await checkFixtures()).toEqual([]);
  }, 120_000);

  it('finds every committed vector to be the report its artifact answers', async () => {
    expect(await checkVectors()).toEqual([]);
  });

  it('runs both command-line verbs the fixtures are compiled with', async () => {
    const invocations = await axiomInvocations();
    const verbs = new Set(invocations.map((entry) => entry.argv[0]));
    expect([...verbs].sort()).toEqual(['compile', 'compile-dataset']);
    for (const name of FIXTURE_NAMES) {
      expect(
        invocations.some((entry) => entry.fixture === name && entry.argv[0] === 'compile'),
      ).toBe(true);
    }
    // A fixture with datasets cannot be regenerated by a run that lost the dataset verb.
    for (const name of ['scheduling', 'home-inspection']) {
      expect(
        invocations.some((entry) => entry.fixture === name && entry.argv[0] === 'compile-dataset'),
      ).toBe(true);
    }
  });

  it('keeps the regenerator free of the compiler: it spawns the published command line instead', async () => {
    const source = await readFile(
      path.join(import.meta.dirname, '..', 'build-fixtures.ts'),
      'utf8',
    );
    expect(source).not.toContain('axiom-compiler');
    expect(source).toContain("'compile-dataset'");
    expect(source).toContain("'compile'");
  });
});

describe('the close-out gate and the agent loop', () => {
  it('reports exactly the seven close-out parts, each of them proved', () => {
    expect(CLOSE_OUT_PARTS).toHaveLength(7);
    expect(run.inspection.parts.map((part) => part.id)).toEqual([...CLOSE_OUT_PARTS]);
    expect(run.inspection.parts.every((part) => part.claim.holds)).toBe(true);
  });

  it('converges inside the field count and hands off exactly what it could not finish', async () => {
    const fixture = (await loadFixtures()).find((entry) => entry.name === 'request-info');
    if (fixture === undefined) throw new Error('the corpus holds no request-info fixture');
    expect(run.agent.ready).toBe(true);
    expect(run.agent.iterations).toBeLessThan(fixture.artifact.fields.length);
    expect(run.agent.handoff).toEqual({
      deferredRules: ['r_gate_signoff', 'r_server_crosscheck'],
      unfillableRequired: ['f_signature'],
    });
  });
});

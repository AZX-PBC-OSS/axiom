import { describe, expect, it } from 'vitest';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import {
  admitFixture,
  evaluateAdmitted,
  readArtifact,
  readTables,
} from '@azx-pbc/example-shared/fixtures';
import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';

/**
 * The offline gate, and the report it guards.
 *
 * Admission is the production path: the application calls `admitFixture` with the committed
 * files and paints the form only when it answers `ready`. Each refusal below is produced by
 * changing one fact a stale or tampered installation could hold: the record date outside the
 * pinned table's window, a table republished under the same version, an empty cache, a mutated
 * pin. A stale window is built by moving the *record date*, not the table, because the table's
 * bytes are pinned — editing its bounds changes its digest and is refused as a republished
 * document before the window is ever consulted.
 */

function admitted(name: string): AdmittedFixture {
  const source = FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`no ${name} fixture`);
  const admission = admitFixture(source);
  if (admission.kind !== 'ready')
    throw new Error(`${name} was refused: ${admission.refusal.reason}`);
  return admission;
}

describe('offline admission', () => {
  it('admits every committed fixture', () => {
    for (const fixture of FIXTURES) expect(admitFixture(fixture).kind).toBe('ready');
  });

  it('refuses an artifact whose canonical digest is not the pinned one', () => {
    const source = FIXTURES.find((fixture) => fixture.name === 'signup');
    if (source === undefined) throw new Error('no signup fixture');
    const refusal = admitFixture({ ...source, pin: { artifactCanonicalSha256: '0'.repeat(64) } });
    expect(refusal.kind).toBe('refused');
    if (refusal.kind !== 'refused') return;
    expect(refusal.refusal.reason).toBe('artifact_hash');
    if (refusal.refusal.reason !== 'artifact_hash') return;
    expect(refusal.refusal.expected).toBe('0'.repeat(64));
    expect(refusal.refusal.actual).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses an artifact that changed after it was pinned', () => {
    const source = FIXTURES.find((fixture) => fixture.name === 'signup');
    if (source === undefined) throw new Error('no signup fixture');
    const artifact = { ...(source.artifact as Record<string, unknown>), titleKey: 'tampered' };
    const refusal = admitFixture({ ...source, artifact });
    expect(refusal.kind).toBe('refused');
    if (refusal.kind !== 'refused') return;
    expect(refusal.refusal.reason).toBe('artifact_hash');
  });

  it('refuses when a table the artifact pins is missing from the device', () => {
    const source = FIXTURES.find((fixture) => fixture.name === 'scheduling');
    if (source === undefined) throw new Error('no scheduling fixture');
    const refusal = admitFixture({ ...source, tables: { tables: [] } });
    expect(refusal.kind).toBe('refused');
    if (refusal.kind !== 'refused') return;
    expect(refusal.refusal.reason).toBe('table_missing');
    if (refusal.refusal.reason !== 'table_missing') return;
    expect(refusal.refusal.missing.map((entry) => entry.artifactId).sort()).toEqual([
      't_service_catalogue',
      't_service_floor',
    ]);
  });

  it('refuses a table whose effective window does not cover the record date', () => {
    // The table's bytes stay exactly as committed: only the record date moves outside the
    // pinned window. That is the one construction that reaches the window check, because the
    // digest check runs first and any edit to the table's bounds would be a republished copy.
    const source = FIXTURES.find((fixture) => fixture.name === 'scheduling');
    if (source === undefined) throw new Error('no scheduling fixture');
    const vector = {
      ...(source.vector as { env: Record<string, unknown> }),
      env: {
        ...(source.vector as { env: Record<string, unknown> }).env,
        recordDate: '2025-09-01',
      },
    };
    const refusal = admitFixture({ ...source, vector });
    expect(refusal.kind).toBe('refused');
    if (refusal.kind !== 'refused') return;
    expect(refusal.refusal.reason).toBe('table_stale');
    if (refusal.refusal.reason !== 'table_stale') return;
    expect(refusal.refusal.stale.map((entry) => entry.artifactId)).toEqual(['t_service_catalogue']);

    // The stale entry still carries the digest the artifact pinned, which is the digest of the
    // committed table document: the bytes were not touched to produce this refusal.
    const artifact = readArtifact(source.artifact, 'scheduling/artifact.json');
    const pinned = artifact.datasets?.find((ref) => ref.tableId === 't_service_catalogue');
    if (pinned?.sha256 === undefined) throw new Error('no catalogue pin');
    expect(refusal.refusal.stale.map((entry) => entry.sha256)).toEqual([pinned.sha256]);
  });

  it('refuses a table republished under the pinned version, naming both digests', () => {
    // The bytes did change here, and only the digest can see it: the version is still 1, so
    // the window would match and the version check would pass. This is the case the table
    // digest exists for, and the answer is `table_digest_mismatch`, never `table_stale`.
    const source = FIXTURES.find((fixture) => fixture.name === 'scheduling');
    if (source === undefined) throw new Error('no scheduling fixture');
    const tables = (source.tables as { tables: Record<string, unknown>[] }).tables.map((table) =>
      table['tableId'] === 't_service_catalogue' ? { ...table, values: ['repair'] } : table,
    );
    const republished = tables.find((table) => table['tableId'] === 't_service_catalogue');
    if (republished === undefined) throw new Error('no catalogue table');

    const refusal = admitFixture({ ...source, tables: { tables } });
    expect(refusal.kind).toBe('refused');
    if (refusal.kind !== 'refused') return;
    expect(refusal.refusal.reason).toBe('table_digest_mismatch');
    if (refusal.refusal.reason !== 'table_digest_mismatch') return;

    const artifact = readArtifact(source.artifact, 'scheduling/artifact.json');
    const pinned = artifact.datasets?.find((ref) => ref.tableId === 't_service_catalogue');
    if (pinned?.sha256 === undefined) throw new Error('no catalogue pin');
    expect(refusal.refusal.tables).toEqual([
      {
        tableId: 't_service_catalogue',
        tableVersion: 1,
        expected: pinned.sha256,
        actual: canonicalHash(republished),
      },
    ]);
    expect(refusal.refusal.tables[0]?.expected).not.toBe(refusal.refusal.tables[0]?.actual);

    // `readTables` is the boundary the fixture uses, so the bytes compared here are the ones
    // the device would actually hold.
    expect(readTables({ tables }, 'readiness/tables.json')).toHaveLength(tables.length);
  });

  it('refuses a table fixture with no record date to check the window against', () => {
    const source = FIXTURES.find((fixture) => fixture.name === 'scheduling');
    if (source === undefined) throw new Error('no scheduling fixture');
    const vector = {
      ...(source.vector as Record<string, unknown>),
      env: {
        ...((source.vector as { env: Record<string, unknown> }).env ?? {}),
        recordDate: undefined,
      },
    };
    const refusal = admitFixture({ ...source, vector });
    expect(refusal.kind).toBe('refused');
    if (refusal.kind !== 'refused') return;
    expect(refusal.refusal.reason).toBe('no_record_date');
  });
});

describe('the report each fixture answers', () => {
  it('reports the same bytes from the record the form starts with', () => {
    const fixture = admitted('signup');
    const first = evaluateAdmitted(fixture, fixture.vector.input.values);
    const second = evaluateAdmitted(fixture, { ...fixture.vector.input.values });
    expect(second).toBe(first);
  });
});

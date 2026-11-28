import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { canonicalHash, canonicalizeRestricted, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact, checkReadiness } from '@azx-pbc/axiom-runtime/cache';
import {
  RECORD_DATE,
  TABLE_ID,
  TABLE_VERSION,
  asCompiledSchema,
  asLookupTable,
  asPin,
} from './runtime-fixture.js';
import { authorFlow, compileFor, removeScratch, scratchDirectory } from './fixture.js';

const directories: string[] = [];

afterAll(async () => {
  await removeScratch(directories);
});

describe('table pin to offline admission', () => {
  it('admits the persisted artifact and its pinned table, and refuses a republished version or a missing table', async () => {
    const directory = await scratchDirectory('admission');
    directories.push(directory);

    const flow = authorFlow();
    expect(flow.document.datasets).toEqual([{ tableId: TABLE_ID, tableVersion: TABLE_VERSION }]);
    const artifact = compileFor(flow, 'server');

    await writeFile(
      path.join(directory, 'artifact.canonical.json'),
      canonicalizeRestricted(artifact),
      'utf8',
    );
    await writeFile(
      path.join(directory, 'table.canonical.json'),
      canonicalizeRestricted(flow.table),
      'utf8',
    );
    await writeFile(
      path.join(directory, 'pin.json'),
      `${JSON.stringify(
        {
          artifactSha256: canonicalHash(artifact),
          tableSha256: canonicalHash(flow.table),
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    // Read the deployment back as a device would, through the restricted-JSON door.
    const pin = asPin(
      parseRestrictedJson(await readFile(path.join(directory, 'pin.json'), 'utf8')),
      'pin.json',
    );
    const loadedArtifact = asCompiledSchema(
      parseRestrictedJson(await readFile(path.join(directory, 'artifact.canonical.json'), 'utf8')),
      'artifact.canonical.json',
    );
    const loadedTable = asLookupTable(
      parseRestrictedJson(await readFile(path.join(directory, 'table.canonical.json'), 'utf8')),
      'table.canonical.json',
    );
    expect(canonicalizeRestricted(loadedArtifact)).toBe(canonicalizeRestricted(artifact));
    expect(canonicalizeRestricted(loadedTable)).toBe(canonicalizeRestricted(flow.table));
    expect(pin.tableSha256).toBe(flow.tableDeclaration.sha256);

    const admitted = admitOfflineArtifact({
      artifact: loadedArtifact,
      expectedSha256: pin.artifactSha256,
      tables: [loadedTable],
      // The table is behavior-bound and declares no window (`DATA-2.1.2`), so admission needs no
      // record date: nothing about its coverage reads one. Supplying a date here would model a
      // fact the device may not have.
      recordDate: undefined,
    });
    expect(admitted).toEqual({ kind: 'admitted' });

    // The readiness fold states the same pair as available, with nothing missing or stale.
    const readiness = checkReadiness(
      [{ artifactId: TABLE_ID, artifactVersion: TABLE_VERSION, sha256: pin.tableSha256 }],
      [
        {
          artifactId: TABLE_ID,
          artifactVersion: TABLE_VERSION,
          sha256: pin.tableSha256,
          binding: 'behavior',
        },
      ],
      { from: RECORD_DATE, to: RECORD_DATE },
    );
    expect(readiness).toEqual({
      available: [
        { artifactId: TABLE_ID, artifactVersion: TABLE_VERSION, sha256: pin.tableSha256 },
      ],
      missing: [],
      stale: [],
    });

    // A table republished under the same version is a different document at the same name. The
    // gate recomputes the canonical digest and refuses it with both digests.
    const republished: LookupTableDocument = {
      ...flow.table,
      rows: [{ rowId: 'row_high', key: ['30'], outcome: 'PASS', output: { band: 'PLATINUM' } }],
    };
    expect(canonicalHash(republished)).not.toBe(pin.tableSha256);
    await writeFile(
      path.join(directory, 'table.republished.canonical.json'),
      canonicalizeRestricted(republished),
      'utf8',
    );
    const loadedRepublished = asLookupTable(
      parseRestrictedJson(
        await readFile(path.join(directory, 'table.republished.canonical.json'), 'utf8'),
      ),
      'table.republished.canonical.json',
    );
    const mismatch = admitOfflineArtifact({
      artifact: loadedArtifact,
      expectedSha256: pin.artifactSha256,
      tables: [loadedRepublished],
      recordDate: RECORD_DATE,
    });
    expect(mismatch).toMatchObject({ kind: 'refused', reason: 'table_digest_mismatch' });
    if (mismatch.kind !== 'refused' || mismatch.reason !== 'table_digest_mismatch') return;
    expect(mismatch.tables).toEqual([
      {
        tableId: TABLE_ID,
        tableVersion: TABLE_VERSION,
        expected: pin.tableSha256,
        actual: canonicalHash(loadedRepublished),
      },
    ]);

    // No held copy at all is a missing table, named with the version the artifact pins.
    const missing = admitOfflineArtifact({
      artifact: loadedArtifact,
      expectedSha256: pin.artifactSha256,
      tables: [],
      recordDate: RECORD_DATE,
    });
    expect(missing).toMatchObject({ kind: 'refused', reason: 'table_missing' });
    if (missing.kind !== 'refused' || missing.reason !== 'table_missing') return;
    expect(missing.missing).toEqual([
      { artifactId: TABLE_ID, artifactVersion: TABLE_VERSION, sha256: pin.tableSha256 },
    ]);

    // An artifact whose bytes are not the ones filed is refused before any table is read.
    const wrongArtifact = admitOfflineArtifact({
      artifact: loadedArtifact,
      expectedSha256: '0'.repeat(64),
      tables: [loadedTable],
      recordDate: RECORD_DATE,
    });
    expect(wrongArtifact).toEqual({
      kind: 'refused',
      reason: 'artifact_hash',
      expected: '0'.repeat(64),
      actual: pin.artifactSha256,
    });
  });
});

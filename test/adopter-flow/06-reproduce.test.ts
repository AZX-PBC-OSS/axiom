import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { EXCLUDED_SENTINEL, WITHHELD_SENTINEL } from './runtime-fixture.js';
import { removeScratch, scratchDirectory } from './fixture.js';
import { persistClientDeployment } from './persist.js';
import { reproduceCanonicalReport } from './reproduce.js';

const directories: string[] = [];

afterAll(async () => {
  await removeScratch(directories);
});

describe('reproduce from the persisted deployment', () => {
  it('reproduces the identical canonical report bytes from the artifact, its table and the exported record', async () => {
    const directory = await scratchDirectory('reproduce');
    directories.push(directory);

    // The authoring half writes the deployment: the compiled client artifact, the table it
    // pins, the exported record, the expected report bytes and the digests.
    const expected = await persistClientDeployment(directory);

    const files = (await readdir(directory)).sort();
    expect(files).toEqual([
      'artifact.canonical.json',
      'pin.json',
      'record.canonical.json',
      'report.canonical.json',
      'table.canonical.json',
    ]);

    // The exported record is the projection: neither withheld value is in the bytes the
    // reproduction reads, so the report below is reproduced without them.
    const exportedRecord = await readFile(path.join(directory, 'record.canonical.json'), 'utf8');
    expect(exportedRecord).not.toContain(WITHHELD_SENTINEL);
    expect(exportedRecord).not.toContain(EXCLUDED_SENTINEL);

    // The reproduction module imports the runtime and the filesystem only. It never sees the
    // store, the authored document, the compile call or any in-memory artifact.
    const reproduced = await reproduceCanonicalReport(directory);

    expect(reproduced.artifactSha256).toBe(expected.artifactSha256);
    expect(reproduced.tableSha256).toBe(expected.tableSha256);
    expect(reproduced.reportHash).toBe(expected.reportHash);
    expect(reproduced.canonicalReport).toBe(expected.canonicalReport);
    expect(reproduced.canonicalReport).toBe(
      await readFile(path.join(directory, 'report.canonical.json'), 'utf8'),
    );
  });
});

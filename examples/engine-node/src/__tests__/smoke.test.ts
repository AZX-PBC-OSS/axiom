import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { CORPUS_PATHS, formatRun, readVector, runWalkingSkeleton } from '../index.js';

describe('walking-skeleton harness', () => {
  it('reproduces the independently computed golden report and hash', async () => {
    const vector = readVector(await readFile(CORPUS_PATHS.vector, 'utf8'));
    const run = await runWalkingSkeleton();

    expect(run.report.reportHash).toBe(vector.expectedReportHash);
    // The whole report, not only the hash: a hash could agree while a section drifted.
    expect(run.reportJson).toBe(canonicalizeRestricted(vector.expectedReport));
  });

  it('prints the canonical report, its reportHash and the form readiness', async () => {
    const run = await runWalkingSkeleton();
    const output = formatRun(run);

    expect(output).toBe(
      `${run.reportJson}\nreportHash ${run.report.reportHash}\nready ${String(run.form.ready)}\ndeferred ${String(run.form.hasDeferredChecks)}\n`,
    );
    expect(output.split('\n')[1]).toContain(run.report.reportHash);
    expect(output.split('\n')[2]).toContain('ready');
  });

  it('refuses a vector whose ingestion contract is broken', () => {
    expect(() => readVector('{"input":{"values":{}},"input":{"values":{}}}')).toThrow(/duplicate/);
  });
});

import { spawnSync } from 'node:child_process';
import { readFile, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A hang guard for the engine-node entry child, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 60_000 });

const repoRoot = path.resolve(import.meta.dirname, '..');
const entry = path.join(repoRoot, 'examples/engine-node/src/index.ts');

let linkDirectory: string;

beforeAll(async () => {
  linkDirectory = await mkdtemp(path.join(tmpdir(), 'axiom-engine-node-'));
});

afterAll(async () => {
  await rm(linkDirectory, { recursive: true, force: true });
});

interface EntryRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs `file` on the Node this repository targets, from outside the checkout. */
function runEntry(file: string): EntryRun {
  const result = spawnSync(process.execPath, [file], {
    cwd: linkDirectory,
    encoding: 'utf8',
  });
  if (result.error !== undefined) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** The golden hash the corpus declares, so a run that printed nothing cannot pass. */
async function goldenHash(): Promise<string> {
  const text = await readFile(
    path.join(repoRoot, 'spec/corpus/walking-skeleton/basic.vector.json'),
    'utf8',
  );
  const vector: unknown = JSON.parse(text);
  if (typeof vector !== 'object' || vector === null) throw new Error('the vector is not an object');
  const report = (vector as Readonly<Record<string, unknown>>)['expectedReport'];
  if (typeof report !== 'object' || report === null) {
    throw new Error('$.expectedReport is not an object');
  }
  const hash = (report as Readonly<Record<string, unknown>>)['reportHash'];
  if (typeof hash !== 'string') throw new Error('$.expectedReport.reportHash is not a string');
  return hash;
}

describe('the engine-node harness entry point', () => {
  it('runs main() when the file is invoked directly', async () => {
    const result = runEntry(entry);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`reportHash ${await goldenHash()}`);
  });

  it('runs main() when a launcher invokes a symlink to the file', async () => {
    // The shape a `bin` link or a wrapper script produces: argv[1] is the link,
    // import.meta.url is the file it resolves to, and both name the same module.
    const link = path.join(linkDirectory, 'linked-entry.ts');
    await symlink(entry, link);

    const result = runEntry(link);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`reportHash ${await goldenHash()}`);
  });
});

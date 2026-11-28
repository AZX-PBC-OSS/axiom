import { execFileSync, spawn } from 'node:child_process';
import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emitJson } from '../cli/render.js';
import { cliPath, removeScratchDirs, runAxiom, scratchDir } from './cli-harness.js';

/**
 * A hang guard for the emitted CLI child, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 120_000 });

afterEach(async () => {
  vi.restoreAllMocks();
  await removeScratchDirs();
});

/**
 * Where `--out` is allowed to write.
 *
 * The write path has three invariants a shared build directory can break: an output naming a
 * document the run just read is refused (compared by physical identity, so a symlink cannot
 * hide it); a path whose identity the comparison cannot establish — a symlink loop, a directory
 * the run may not search — is refused rather than treated as no conflict; and the file it stages
 * is created exclusively under a name nobody can predict, then renamed over the destination, so
 * a planted symlink at the destination is replaced rather than written through.
 *
 * The replacement and refusal outcomes are exercised through the emitted binary, because the
 * defect is in the write path a packed install ships. The identity refusals are also driven
 * straight through `emitJson`, which is how a hostile path reaches the emitter with the exact
 * `(dev, inode)` failure the guard has to answer, without a race over when a child sees it.
 */

/** One authored schema with a rule and its two vectors, so `test` runs and can write a report. */
function schemaDocument(): Record<string, unknown> {
  return {
    schemaId: 'demo_out',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_age', primitive: 'integer', control: 'integer' }],
    messages: { 'validate.age': { en: 'An adult is required.' } },
    rules: [
      {
        ruleId: 'r_age',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_age',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.age',
        expr: 'f_age >= 18',
        testCases: [
          { caseId: 'fires', values: { f_age: 10 }, expected: 'FAIL' },
          { caseId: 'quiet', values: { f_age: 30 }, expected: 'PASS' },
        ],
      },
    ],
  };
}

/** One scratch directory holding the schema and a victim, so both live beside the output. */
async function scratchSchema(): Promise<{ directory: string; schema: string; victim: string }> {
  const directory = await scratchDir();
  const schema = path.join(directory, 'schema.json');
  await writeFile(schema, JSON.stringify(schemaDocument(), null, 2), 'utf8');
  const victim = path.join(directory, 'victim.txt');
  await writeFile(victim, 'PRIVATE CONTENT THAT MUST SURVIVE\n', 'utf8');
  return { directory, schema, victim };
}

describe('an output cannot replace a document the run read', () => {
  it('refuses a destination that reaches the schema through a symlinked directory', async () => {
    const { directory, schema } = await scratchSchema();
    const before = await readFile(schema, 'utf8');
    await symlink('.', path.join(directory, 'link'));

    const run = runAxiom(['test', 'schema.json', '--out', 'link/schema.json'], { cwd: directory });

    expect(run.status).toBe(2);
    expect(run.stderr).toContain('would replace an input document');
    expect(await readFile(schema, 'utf8')).toBe(before);
  });

  it('refuses a destination that is a hard link to the schema', async () => {
    const { directory, schema } = await scratchSchema();
    const before = await readFile(schema, 'utf8');
    execFileSync('ln', [schema, path.join(directory, 'report.json')]);

    const run = runAxiom(['test', 'schema.json', '--out', 'report.json'], { cwd: directory });

    expect(run.status).toBe(2);
    expect(run.stderr).toContain('would replace an input document');
    expect(await readFile(schema, 'utf8')).toBe(before);
  });
});

describe('a destination symlink is replaced, never followed', () => {
  it('replaces a planted destination symlink on `test --out` and leaves the victim untouched', async () => {
    const { directory, victim } = await scratchSchema();
    const original = await readFile(victim, 'utf8');
    const reportPath = path.join(directory, 'report.json');
    await symlink(victim, reportPath);

    const run = runAxiom(['test', 'schema.json', '--out', 'report.json'], { cwd: directory });

    expect(run.status).toBe(0);
    expect(await readFile(victim, 'utf8')).toBe(original);
    const linkInfo = await lstat(reportPath);
    expect(linkInfo.isSymbolicLink()).toBe(false);
    expect(linkInfo.isFile()).toBe(true);
    const parsed: unknown = JSON.parse(await readFile(reportPath, 'utf8'));
    expect(typeof parsed === 'object' && parsed !== null && Reflect.get(parsed, 'ready')).toBe(
      true,
    );
    const leftovers = (await readdir(directory)).filter((name) => name.startsWith('.axiom-out-'));
    expect(leftovers).toEqual([]);
  });
});

/** Captures stderr while an async emitter runs. */
async function captureStderr(run: () => Promise<number>): Promise<{
  readonly status: number;
  readonly stderr: string;
}> {
  const chunks: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    chunks.push(String(chunk));
    return true;
  });
  const status = await run();
  return { status, stderr: chunks.join('') };
}

describe('input identity check fails closed on non-ENOENT stat errors', () => {
  it('refuses to overwrite an existing destination when an input path loops with ELOOP', async () => {
    const { directory } = await scratchSchema();
    const out = path.join(directory, 'existing.json');
    await writeFile(out, 'ORIGINAL OUTPUT\n', 'utf8');
    const loopA = path.join(directory, 'loop-a');
    const loopB = path.join(directory, 'loop-b');
    await symlink(loopB, loopA);
    await symlink(loopA, loopB);

    const result = await captureStderr(() => emitJson(out, { replaced: true }, [loopA]));

    expect(result.status).toBe(2);
    expect(result.stderr).toContain(loopA);
    expect(result.stderr).toMatch(/ELOOP/u);
    expect(await readFile(out, 'utf8')).toBe('ORIGINAL OUTPUT\n');
  });

  it('refuses an input replaced by a symlink loop after the emitted CLI read it', async () => {
    const directory = await scratchDir();
    const first = path.join(directory, 'first.json');
    const second = path.join(directory, 'second.json');
    execFileSync('mkfifo', [first, second]);
    const out = path.join(directory, 'existing.json');
    await writeFile(out, 'ORIGINAL OUTPUT\n', 'utf8');
    const child = spawn(
      process.execPath,
      [cliPath, 'compile-dataset', 'first.json', 'second.json', '--out', 'existing.json'],
      { cwd: directory, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const completed = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });

    try {
      const table = (tableId: string): string =>
        JSON.stringify({
          tableId,
          tableVersion: 1,
          binding: 'behavior',
          kind: 'set',
          values: ['A'],
        });
      const firstWriter = await open(first, 'w');
      try {
        await firstWriter.writeFile(table('t_first'), 'utf8');
      } finally {
        await firstWriter.close();
      }

      // Opening the second writer completes only when the child has finished the first FIFO and
      // opened the second. The first input can then be replaced deterministically, not by a sleep.
      const secondWriter = await open(second, 'w');
      try {
        const consumed = path.join(directory, 'consumed-first.json');
        const loopB = path.join(directory, 'loop-b.json');
        await rename(first, consumed);
        await symlink(loopB, first);
        await symlink(first, loopB);
        await secondWriter.writeFile(table('t_second'), 'utf8');
      } finally {
        await secondWriter.close();
      }

      expect(await completed).toBe(2);
      expect(stdout).toBe('');
      expect(stderr).toContain(
        'cannot verify whether --out existing.json would replace input first.json',
      );
      expect(stderr).toMatch(/ELOOP/u);
      expect(await readFile(out, 'utf8')).toBe('ORIGINAL OUTPUT\n');
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
  });

  // Root reads a `0o000` directory, so the refusal this case pins cannot be provoked under it;
  // skipping says so in the report instead of passing a case that never ran. The ELOOP sibling
  // covers the same fail-closed path whatever the uid.
  it.skipIf(process.getuid?.() === 0)(
    'refuses to overwrite an existing destination when an input path fails stat with EACCES',
    async () => {
      const { directory } = await scratchSchema();
      const out = path.join(directory, 'existing.json');
      await writeFile(out, 'ORIGINAL OUTPUT\n', 'utf8');
      const locked = path.join(directory, 'locked');
      await mkdir(locked);
      const hiddenInput = path.join(locked, 'schema.json');
      await writeFile(hiddenInput, '{}\n', 'utf8');
      await chmod(locked, 0o000);
      try {
        const result = await captureStderr(() => emitJson(out, { replaced: true }, [hiddenInput]));

        expect(result.status).toBe(2);
        expect(result.stderr).toContain(hiddenInput);
        expect(result.stderr).toMatch(/EACCES/u);
        expect(await readFile(out, 'utf8')).toBe('ORIGINAL OUTPUT\n');
      } finally {
        await chmod(locked, 0o700);
      }
    },
  );

  it('escapes hostile control characters in an input path that fails stat', async () => {
    const { directory } = await scratchSchema();
    const out = path.join(directory, 'existing.json');
    await writeFile(out, 'ORIGINAL OUTPUT\n', 'utf8');
    const loopA = path.join(directory, 'loop\u202ea');
    const loopB = path.join(directory, 'loop-b');
    await symlink(loopB, loopA);
    await symlink(loopA, loopB);

    const result = await captureStderr(() => emitJson(out, { replaced: true }, [loopA]));

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('<202e>');
    expect(result.stderr).not.toContain('\u202e');
    expect(await readFile(out, 'utf8')).toBe('ORIGINAL OUTPUT\n');
  });

  it('still writes when an input path is absent with ENOENT', async () => {
    const { directory } = await scratchSchema();
    const out = path.join(directory, 'existing.json');
    await writeFile(out, 'ORIGINAL OUTPUT\n', 'utf8');
    const missingInput = path.join(directory, 'gone.json');

    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const status = await emitJson(out, { replaced: true }, [missingInput]);

    expect(status).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ replaced: true });
  });

  it('refuses a destination symlink loop with ELOOP through the emitted CLI', async () => {
    const { directory } = await scratchSchema();
    const loopA = path.join(directory, 'loop-a.json');
    const loopB = path.join(directory, 'loop-b.json');
    await symlink(loopB, loopA);
    await symlink(loopA, loopB);

    const run = runAxiom(['compile', 'schema.json', '--out', 'loop-a.json'], { cwd: directory });

    expect(run.status).toBe(2);
    expect(run.stderr).toContain('cannot write loop-a.json');
    expect(run.stderr).toMatch(/ELOOP/u);
    const leftovers = (await readdir(directory)).filter((name) => name.startsWith('.axiom-out-'));
    expect(leftovers).toEqual([]);
  });
});

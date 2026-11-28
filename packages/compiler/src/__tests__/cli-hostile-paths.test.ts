import { describe, expect, it } from 'vitest';
import { chmod, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach } from 'vitest';
import { removeScratchDirs, runAxiom, scratchDir } from './cli-harness.js';

afterEach(removeScratchDirs);

/**
 * Where `--out` may write, and what a failed run leaves behind.
 *
 * `--out` is the operator's own path, not a value an untrusted document supplies, so `../` and an
 * absolute path are legitimate destinations rather than a traversal boundary to enforce. What the
 * write path must guarantee, and what these cases pin, is the other half: a destination is never
 * written partially, a failed run never replaces the artifact that was already there, a planted
 * symlink cannot redirect the bytes onto a victim, and a failure leaves no staging directory.
 *
 * The staging design is the reason all of this holds: the bytes are written into a fresh
 * `mkdtemp` directory beside the destination, flushed, and renamed into place, and the directory
 * is removed in a `finally`. Each case therefore checks the destination's bytes *and* that the
 * parent directory holds no `.axiom-out-` remnant.
 */

/** One valid schema document with a rule and its two vectors. */
function schemaDocument(): Record<string, unknown> {
  return {
    schemaId: 'demo_hostile_out',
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

/** A scratch directory holding `schema.json`, and the directory itself. */
async function scratchSchema(): Promise<{ directory: string; schema: string }> {
  const directory = await scratchDir();
  const schema = path.join(directory, 'schema.json');
  await writeFile(schema, `${JSON.stringify(schemaDocument(), null, 2)}\n`, 'utf8');
  return { directory, schema };
}

/** The entries of one directory that name a staging directory the write path forgot. */
async function stagingLeftovers(directory: string): Promise<readonly string[]> {
  return (await readdir(directory)).filter((entry) => entry.startsWith('.axiom-out-'));
}

describe('a destination the operator names', () => {
  it('writes a path that traverses to the parent directory', async () => {
    const { directory } = await scratchSchema();
    const nested = path.join(directory, 'nested');
    await mkdir(nested);
    const run = runAxiom(['compile', '../schema.json', '--out', '../parent-artifact.json'], {
      cwd: nested,
    });
    expect(run.status).toBe(0);
    const written = JSON.parse(
      await readFile(path.join(directory, 'parent-artifact.json'), 'utf8'),
    );
    expect(written['schemaId']).toBe('demo_hostile_out');
    expect(await stagingLeftovers(directory)).toEqual([]);
    expect(await stagingLeftovers(nested)).toEqual([]);
  });

  it('writes an absolute path', async () => {
    const { directory } = await scratchSchema();
    const out = path.join(directory, 'absolute-artifact.json');
    const run = runAxiom(['compile', path.join(directory, 'schema.json'), '--out', out]);
    expect(run.status).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))['schemaId']).toBe('demo_hostile_out');
    expect(await stagingLeftovers(directory)).toEqual([]);
  });

  it('refuses a destination whose directory does not exist, and creates nothing', async () => {
    const { directory } = await scratchSchema();
    const before = (await readdir(directory)).sort();
    const run = runAxiom(['compile', 'schema.json', '--out', 'missing/deep/artifact.json'], {
      cwd: directory,
    });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('cannot write missing/deep/artifact.json');
    expect(run.stderr).toMatch(/ENOENT/);
    // Nothing was created: not the directory, not the file, not a staging name.
    expect((await readdir(directory)).sort()).toEqual(before);
  });

  it('refuses a destination that is a directory', async () => {
    const { directory } = await scratchSchema();
    await mkdir(path.join(directory, 'artifact.json'));
    const run = runAxiom(['compile', 'schema.json', '--out', 'artifact.json'], { cwd: directory });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('cannot write artifact.json');
    expect(await stagingLeftovers(directory)).toEqual([]);
  });

  it('refuses a destination its directory does not permit, and leaves no staging name', async () => {
    const { directory } = await scratchSchema();
    const locked = path.join(directory, 'locked');
    await mkdir(locked);
    await chmod(locked, 0o500);
    try {
      const run = runAxiom(['compile', 'schema.json', '--out', 'locked/artifact.json'], {
        cwd: directory,
      });
      expect(run.status).toBe(2);
      expect(run.stderr).toContain('cannot write locked/artifact.json');
      expect(run.stderr).toMatch(/EACCES/);
      expect(await stagingLeftovers(locked)).toEqual([]);
    } finally {
      await chmod(locked, 0o700);
    }
  });

  it('replaces a symlink at the destination itself rather than writing through it', async () => {
    // The attack this refuses: `--out report.json` where `report.json` is a symlink to a file the
    // caller cannot write. `rename` replaces the link, so the victim keeps its bytes.
    const { directory } = await scratchSchema();
    const victim = path.join(directory, 'victim.txt');
    await writeFile(victim, 'PRIVATE CONTENT THAT MUST SURVIVE\n', 'utf8');
    await symlink(victim, path.join(directory, 'report.json'));

    const run = runAxiom(['compile', 'schema.json', '--out', 'report.json'], { cwd: directory });
    expect(run.status).toBe(0);
    expect(await readFile(victim, 'utf8')).toBe('PRIVATE CONTENT THAT MUST SURVIVE\n');
    expect(
      JSON.parse(await readFile(path.join(directory, 'report.json'), 'utf8'))['schemaId'],
    ).toBe('demo_hostile_out');
    expect(await stagingLeftovers(directory)).toEqual([]);
  });
});

describe('a run that fails before it writes', () => {
  it('leaves the artifact that was already there byte for byte', async () => {
    const directory = await scratchDir();
    const schema = path.join(directory, 'schema.json');
    // A document the compile refuses: the gate names a rule that does not exist.
    const broken = schemaDocument();
    (broken['rules'] as Record<string, unknown>[])[0]!['expr'] = 'f_missing >= 18';
    await writeFile(schema, `${JSON.stringify(broken, null, 2)}\n`, 'utf8');
    const out = path.join(directory, 'artifact.json');
    await writeFile(out, 'PREVIOUS ARTIFACT\n', 'utf8');

    const run = runAxiom(['compile', 'schema.json', '--out', 'artifact.json'], { cwd: directory });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(await readFile(out, 'utf8')).toBe('PREVIOUS ARTIFACT\n');
    expect(await stagingLeftovers(directory)).toEqual([]);
  });

  it('writes no artifact at all when the destination is new and the compile fails', async () => {
    const directory = await scratchDir();
    const schema = path.join(directory, 'schema.json');
    await writeFile(schema, '{"schemaId":"broken"}\n', 'utf8');
    const run = runAxiom(['compile', 'schema.json', '--out', 'artifact.json'], { cwd: directory });
    expect(run.status).toBe(1);
    expect((await readdir(directory)).sort()).toEqual(['schema.json']);
  });
});

describe('a diagnostic about a hostile line', () => {
  it('quotes a bounded window instead of the whole line', async () => {
    // A document is one line if its author made it one. The offset is near the end, so a
    // whole-line excerpt would write the line twice over — once as the quote and once as the
    // caret padding. The report is clamped to a window either side of the caret.
    const directory = await scratchDir();
    const padding = 'x'.repeat(2_000_000);
    await writeFile(
      path.join(directory, 'big.json'),
      `{"schemaId":"s","junk":"${padding}","n":1.5}\n`,
      'utf8',
    );
    const run = runAxiom(['check', 'big.json'], { cwd: directory });
    expect(run.status).toBe(1);
    // The offending member is named, the position is exact, and the quote is a window.
    expect(run.stderr).toContain('$.n: JSON_INGEST_ERROR');
    expect(run.stderr).toMatch(/line 1, column 20000\d\d/);
    expect(run.stderr).toContain('^');
    expect(run.stderr.length).toBeLessThan(4_000);
    // ...and the caret is under the window, so the quote is not the whole document.
    expect(run.stderr).toContain('…');
  });

  it('still prints a short line whole, with its caret under the offset', async () => {
    const directory = await scratchDir();
    await writeFile(
      path.join(directory, 'short.json'),
      ['{', '  "schemaId": "demo_short"', '  "schemaVersion": 1', '}', ''].join('\n'),
      'utf8',
    );
    const run = runAxiom(['check', 'short.json'], { cwd: directory });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('"schemaVersion": 1');
    expect(run.stderr).toMatch(/line 3, column \d+/);
    expect(run.stderr).toContain('^');
    expect(run.stderr).not.toContain('…');
  });
});

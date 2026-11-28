import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * The committed Mantine artifact is the one the published command line emits today.
 *
 * `src/fixtures/mantine.schema.json` is the authored document and `mantine.artifact.json` is what
 * `axiom-cli compile` wrote from it, exactly as `README.md`'s "The committed artifact" section
 * states. Nothing else in the tree compares the two, so a compiler change that moves emitted
 * bytes would leave this page painting an artifact the current compiler no longer produces, and
 * the level-3 proof would quietly stop being a proof of the shipped compiler.
 *
 * The compiler is reached the way the README documents it — the published command line, in a
 * child process — rather than imported, so this case also holds the flags the regeneration
 * sentence states.
 */

const REPOSITORY_ROOT = (() => {
  let current = path.resolve(import.meta.dirname);
  for (;;) {
    if (existsSync(path.join(current, 'pnpm-workspace.yaml'))) return current;
    const parent = path.dirname(current);
    if (parent === current) throw new Error('no pnpm-workspace.yaml above this test');
    current = parent;
  }
})();

const EXAMPLE_DIRECTORY = path.join(REPOSITORY_ROOT, 'examples/mantine');
const SCHEMA = path.join(EXAMPLE_DIRECTORY, 'src/fixtures/mantine.schema.json');
const COMMITTED = path.join(EXAMPLE_DIRECTORY, 'src/fixtures/mantine.artifact.json');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The `axiom-cli` entry point, read from the compiler package's own `bin` statement. */
function compilerEntry(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(REPOSITORY_ROOT, 'packages/compiler/package.json'), 'utf8'),
  );
  if (!isRecord(manifest)) throw new Error('the compiler package manifest is not an object');
  const bin = manifest['bin'];
  if (!isRecord(bin)) throw new Error('the compiler package declares no `bin`');
  const entry = bin['axiom-cli'];
  if (typeof entry !== 'string') throw new Error('the compiler declares no `axiom-cli` bin');
  return path.join(REPOSITORY_ROOT, 'packages/compiler', entry);
}

const scratch = mkdtempSync(path.join(tmpdir(), 'axiom-mantine-artifact-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe('the committed Mantine artifact', () => {
  it('is the bytes the documented compile command emits from the schema beside it', () => {
    const out = path.join(scratch, 'mantine.artifact.json');
    const run = spawnSync(
      process.execPath,
      [
        compilerEntry(),
        'compile',
        SCHEMA,
        '--target',
        'client',
        '--producer-version',
        'none',
        '--out',
        out,
      ],
      { cwd: EXAMPLE_DIRECTORY, encoding: 'utf8' },
    );
    expect(run.stderr, 'the compile command reported a problem').toBe('');
    expect(run.status).toBe(0);
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(COMMITTED, 'utf8'));
  }, 120_000);
});

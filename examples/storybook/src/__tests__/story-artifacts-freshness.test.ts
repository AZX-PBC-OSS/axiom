import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * The committed Storybook layout and scale artifacts match what `axiom-cli` emits today.
 *
 * Keeping layout and scale fixtures precompiled removes the schema compiler and closed metaschema
 * from the Storybook browser bundle; this gate ensures those committed artifacts cannot silently
 * drift from their `.schema.json` sources when the compiler changes. Artifacts are Biome-formatted
 * to match the repository formatter, so comparison is over the parsed JSON value.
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

const STORYBOOK_DIRECTORY = path.join(REPOSITORY_ROOT, 'examples/storybook');
const FIXTURE_DIRECTORIES = [
  path.join(STORYBOOK_DIRECTORY, 'src/fixtures/layouts'),
  path.join(STORYBOOK_DIRECTORY, 'src/fixtures/scale'),
] as const;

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

/** Every `.schema.json` / `.artifact.json` pair under the committed Storybook fixture folders. */
function fixturePairs(): readonly {
  readonly label: string;
  readonly schema: string;
  readonly artifact: string;
}[] {
  const pairs: { readonly label: string; readonly schema: string; readonly artifact: string }[] =
    [];
  for (const directory of FIXTURE_DIRECTORIES) {
    const files = readdirSync(directory)
      .filter((name) => name.endsWith('.schema.json'))
      .sort((a, b) => a.localeCompare(b));
    for (const file of files) {
      const schema = path.join(directory, file);
      const artifact = path.join(directory, file.replace(/\.schema\.json$/u, '.artifact.json'));
      pairs.push({
        label: path.relative(STORYBOOK_DIRECTORY, schema),
        schema,
        artifact,
      });
    }
  }
  return pairs;
}

const scratch = mkdtempSync(path.join(tmpdir(), 'axiom-storybook-artifacts-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe('the committed Storybook artifacts', () => {
  const pairs = fixturePairs();

  it('finds committed layout and scale fixture pairs to verify', () => {
    expect(pairs.length).toBeGreaterThanOrEqual(13);
  });

  it('match the bytes axiom-cli compiles from each schema beside them', () => {
    const cli = compilerEntry();
    for (const pair of pairs) {
      const out = path.join(scratch, `${path.basename(pair.artifact)}`);
      const run = spawnSync(
        process.execPath,
        [
          cli,
          'compile',
          pair.schema,
          '--target',
          'client',
          '--producer-version',
          'none',
          '--out',
          out,
        ],
        { cwd: STORYBOOK_DIRECTORY, encoding: 'utf8' },
      );
      expect(run.stderr, `${pair.label}: compile reported a problem`).toBe('');
      expect(run.status, `${pair.label}: compile exited non-zero`).toBe(0);
      const compiled: unknown = JSON.parse(readFileSync(out, 'utf8'));
      const committed: unknown = JSON.parse(readFileSync(pair.artifact, 'utf8'));
      expect(compiled, `${pair.label}: committed artifact is stale`).toEqual(committed);
    }
  }, 120_000);
});

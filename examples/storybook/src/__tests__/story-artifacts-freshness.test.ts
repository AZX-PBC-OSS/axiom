import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * The committed Storybook layout and scale artifacts match what `axiom-cli` emits today, and
 * `examples/storybook/README.md` accurately lists every story group in the built index.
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

/** Parses the story-group table under `## What is here` in `examples/storybook/README.md`. */
function readmeGroupCounts(markdown: string): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  const heading = markdown.indexOf('## What is here');
  if (heading === -1)
    throw new Error('examples/storybook/README.md has no "## What is here" section');
  const section = markdown.slice(heading);
  for (const line of section.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) {
      if (counts.size > 0) break;
      continue;
    }
    const cells = trimmed
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length < 2) continue;
    const [group, countText] = cells;
    if (group === undefined || countText === undefined) continue;
    if (group === 'Group' || /^-+$/u.test(group)) continue;
    const count = Number.parseInt(countText, 10);
    if (!Number.isSafeInteger(count)) {
      throw new Error(`README table row for "${group}" has non-integer count "${countText}"`);
    }
    counts.set(group, count);
  }
  return counts;
}

/** Counts stories by group title from the built `storybook-static/index.json`. */
function builtIndexGroupCounts(indexPath: string): ReadonlyMap<string, number> {
  const parsed: unknown = JSON.parse(readFileSync(indexPath, 'utf8'));
  if (!isRecord(parsed) || !isRecord(parsed['entries'])) {
    throw new Error('storybook-static/index.json has no entries object');
  }
  const counts = new Map<string, number>();
  for (const entry of Object.values(parsed['entries'])) {
    if (!isRecord(entry) || entry['type'] !== 'story') continue;
    const title = entry['title'];
    if (typeof title !== 'string') continue;
    counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  return counts;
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

describe('the Storybook README story table', () => {
  it('lists every story group and count emitted into storybook-static/index.json', () => {
    const indexPath = path.join(STORYBOOK_DIRECTORY, 'storybook-static/index.json');
    const built = existsSync(indexPath);
    if (process.env['AXIOM_REQUIRE_STORYBOOK_ASSETS'] === '1') {
      expect(
        built,
        'storybook-static/index.json must exist when AXIOM_REQUIRE_STORYBOOK_ASSETS=1',
      ).toBe(true);
    }
    if (!built) return;

    const readme = readFileSync(path.join(STORYBOOK_DIRECTORY, 'README.md'), 'utf8');
    const documented = Object.fromEntries(
      [...readmeGroupCounts(readme).entries()].sort(([a], [b]) => a.localeCompare(b)),
    );
    const actual = Object.fromEntries(
      [...builtIndexGroupCounts(indexPath).entries()].sort(([a], [b]) => a.localeCompare(b)),
    );
    expect(documented).toEqual(actual);
  });
});

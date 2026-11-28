import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  disallowedSources,
  forbiddenEntries,
  forbiddenSources,
  missingEvidence,
  missingMaps,
  readBundle,
  sourceMapsOf,
} from '../tools/verify-client-bundle.js';
import type { BundleFile } from '../tools/verify-client-bundle.js';

/**
 * A hang guard for the client-bundle verifier children, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 120_000 });

const repoRoot = path.resolve(import.meta.dirname, '..');
const tsxEntry = path.join(repoRoot, 'node_modules/.bin/tsx');
const toolEntry = path.join(repoRoot, 'tools/verify-client-bundle.ts');

const scratchDirectories: string[] = [];

afterEach(async () => {
  while (scratchDirectories.length > 0) {
    const directory = scratchDirectories.pop();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
});

async function scratchBundle(files: Readonly<Record<string, string>>): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'axiom-bundle-'));
  scratchDirectories.push(directory);
  for (const [relative, text] of Object.entries(files)) {
    const target = path.join(directory, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text, 'utf8');
  }
  return directory;
}

function bundleFile(filePath: string, text: string): BundleFile {
  return { path: filePath, text };
}

/**
 * One source map's text. `file` is the bundle basename a JavaScript map records; Hermes
 * external maps omit it, so a test leaves it out to model that format.
 */
const MAP = (
  sources: readonly string[],
  options: { readonly file?: string; readonly mappings?: string } = {},
): string =>
  JSON.stringify({
    version: 3,
    ...(options.file === undefined ? {} : { file: options.file }),
    mappings: options.mappings ?? 'AAAA',
    sources,
  });

/** A throwaway directory holding one symlink to `target`, cleaned up with the rest. */
async function scratchLink(target: string, name: string): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'axiom-bundle-link-'));
  scratchDirectories.push(directory);
  const link = path.join(directory, name);
  await symlink(target, link);
  return link;
}

describe('client bundle verification', () => {
  it('reads every emitted file, including a binary bundle', async () => {
    const directory = await scratchBundle({
      'assets/app.js': 'console.log("example_web_form")',
      'assets/app.js.map': '{"sources":["../src/main.tsx"]}',
      '_expo/static/js/ios/entry.hbc': '\u0000binary\u0000example_mobile_form',
    });

    const files = await readBundle(directory);

    expect(files.map((file) => file.path)).toEqual([
      '_expo/static/js/ios/entry.hbc',
      'assets/app.js',
      'assets/app.js.map',
    ]);
    expect(files.some((file) => file.text.includes('example_mobile_form'))).toBe(true);
  });

  it('names the marker and the file when the compiler leaked into the emitted code', () => {
    const files = [
      bundleFile('assets/app.js', 'const schemaId = "example_web_form";'),
      bundleFile('assets/app.js.map', MAP(['../../../packages/compiler/dist/compile.js'])),
    ];

    // The map records the leak by name; its own text is the record, not code, so the marker is
    // reported against the source that carried the package.
    expect(forbiddenEntries(files)).toEqual([]);
    expect(forbiddenSources(sourceMapsOf(files))).toEqual([
      {
        marker: 'packages/compiler/dist/',
        file: 'assets/app.js.map :: ../../../packages/compiler/dist/compile.js',
      },
    ]);
  });

  it('names the marker and the file when the authoring store leaked into the emitted code', () => {
    const files = [
      bundleFile('assets/app.js', 'const palette = FIELD_PALETTE;'),
      bundleFile('assets/app.js.map', MAP(['../../../packages/builder/dist/index.js'])),
    ];

    expect(forbiddenSources(sourceMapsOf(files))).toEqual([
      {
        marker: 'packages/builder/dist/',
        file: 'assets/app.js.map :: ../../../packages/builder/dist/index.js',
      },
    ]);
  });

  it('does not mistake the runtime for the compiler', () => {
    const files = [
      bundleFile('assets/app.js', 'const schemaId = "example_web_form";'),
      bundleFile('assets/app.js.map', MAP(['../packages/runtime/dist/index.js'])),
    ];

    expect(forbiddenEntries(files)).toEqual([]);
    expect(forbiddenSources(sourceMapsOf(files))).toEqual([]);
  });

  it('does not read a doc comment inside a source map as a leaked package', () => {
    // A map embeds the original text of every module, comments included. The bindings' own door
    // states that its typed door takes the authoring store's document, so a scan of that text
    // would report a package whose code never went into the bundle.
    const files = [
      bundleFile('_expo/static/js/ios/entry.hbc', '\u0000binary\u0000example_mobile_form'),
      bundleFile(
        '_expo/static/js/ios/entry.hbc.map',
        JSON.stringify({
          version: 3,
          mappings: 'AAAA',
          sources: [
            '/node_modules/.pnpm/@azx-pbc+axiom-react@0.0.1/node_modules/@azx-pbc/axiom-react/dist/index.js',
          ],
          sourcesContent: [
            '/**\n * The typed door takes the artifact `@azx-pbc/axiom-builder` returns.\n */\nexport {};',
          ],
        }),
      ),
    ];

    expect(forbiddenEntries(files)).toEqual([]);
    expect(forbiddenSources(sourceMapsOf(files))).toEqual([]);
  });

  it('passes a bundle that carries the required evidence and no compiler marker', () => {
    const files = [
      bundleFile('assets/app.js', 'const schemaId = "example_web_form";'),
      bundleFile('assets/app.js.map', '{"sources":["../src/main.tsx"]}'),
    ];

    expect(forbiddenEntries(files)).toEqual([]);
    expect(missingEvidence(files, ['example_web_form'], [])).toEqual([]);
  });

  it('fails when the required marker or bundle kind is absent', () => {
    const files = [bundleFile('_expo/static/js/android/entry.hbc', 'example_mobile_form')];

    expect(missingEvidence(files, ['example_mobile_form', 'other_schema'], [])).toEqual([
      'no file carries the required marker "other_schema"',
    ]);
    expect(missingEvidence(files, [], ['ios', 'android'])).toEqual([
      'no emitted file is part of the required "ios" bundle',
    ]);

    // Embedded source text is the map's record, not emitted evidence of the application.
    const mapOnly = [
      bundleFile('assets/app.js', 'console.log(1)'),
      bundleFile(
        'assets/app.js.map',
        JSON.stringify({
          sources: ['../src/main.tsx'],
          sourcesContent: ['const schemaId = "example_web_form";'],
        }),
      ),
    ];
    expect(missingEvidence(mapOnly, ['example_web_form'], [])).toEqual([
      'no file carries the required marker "example_web_form"',
    ]);
    expect(missingEvidence([bundleFile('assets/app.js.map', '{}')], [], ['assets/'])).toEqual([
      'no emitted file is part of the required "assets/" bundle',
    ]);
  });

  it('exits non-zero through the CLI when the compiler leaked', async () => {
    const directory = await scratchBundle({
      'assets/app.js': 'const schemaId = "example_web_form";',
      'assets/app.js.map': MAP(['../src/main.tsx', '../../../packages/compiler/dist/compile.js']),
    });

    const run = spawnSync(tsxEntry, [toolEntry, directory, 'example_web_form'], {
      encoding: 'utf8',
    });

    // A present map is evidence even when the caller did not require one. Without this check the
    // optional-map spelling of the command exits zero on a compiler the map names.
    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain('names the forbidden marker "packages/compiler/dist/"');
  });

  it('exits zero through the CLI on a clean bundle', async () => {
    const directory = await scratchBundle({
      'assets/app.js': 'const schemaId = "example_web_form";',
    });

    const run = spawnSync(tsxEntry, [toolEntry, directory, 'example_web_form'], {
      encoding: 'utf8',
    });

    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain('no forbidden marker');
  });

  // The command is a gate, so it has to fail on a tainted bundle however the caller reached
  // it. `tsx` resolves the entry module to its real path while `process.argv[1]` keeps the
  // path the caller typed, so a symlinked invocation — a package `bin`, a checkout behind a
  // link — makes a resolved-path comparison false, and a false guard exits 0 having read no
  // file at all: a green gate that inspected nothing.
  it('exits non-zero through a symlinked path instead of passing unrun', async () => {
    const directory = await scratchBundle({
      'assets/app.js': 'const marker = "EXPR_SOURCE_NOT_COMPILED";',
    });
    const link = await scratchLink(toolEntry, 'verify-client-bundle.ts');

    const run = spawnSync(tsxEntry, [link, directory, 'example_web_form'], { encoding: 'utf8' });

    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain('carries the forbidden marker "EXPR_SOURCE_NOT_COMPILED"');
  });

  it('refuses an empty output directory instead of passing vacuously', async () => {
    const directory = await scratchBundle({});

    const run = spawnSync(tsxEntry, [toolEntry, directory, 'example_web_form'], {
      encoding: 'utf8',
    });

    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain('build the bundle before verifying it');
  });
});

describe('the map requirement', () => {
  it('parses every emitted map into its source list', () => {
    const files = [
      bundleFile('assets/app.js', 'console.log(1)'),
      bundleFile(
        'assets/app.js.map',
        MAP(['../src/main.tsx', '../packages/runtime/dist/index.js'], { file: 'app.js' }),
      ),
    ];
    expect(sourceMapsOf(files)).toEqual([
      {
        path: 'assets/app.js.map',
        sources: ['../src/main.tsx', '../packages/runtime/dist/index.js'],
        file: 'app.js',
        mappings: 'AAAA',
      },
    ]);
  });

  it('refuses a map that is not a map', () => {
    expect(() => sourceMapsOf([bundleFile('assets/app.js.map', '{}')])).toThrow(
      /no string `sources` list/,
    );
    expect(() => sourceMapsOf([bundleFile('assets/app.js.map', 'not json')])).toThrow(/not JSON/);
  });

  it('refuses a map that records no sources at all', () => {
    // An empty list is a parsed map that proves nothing about assembly, so it must not stand
    // in for the evidence a map is required for.
    expect(() => sourceMapsOf([bundleFile('assets/app.js.map', MAP([]))])).toThrow(
      /empty `sources` list/,
    );
  });

  it('requires a map adjacent to each expected bundle', () => {
    const files = [
      bundleFile('_expo/static/js/ios/entry.hbc', 'example_mobile_form'),
      bundleFile('_expo/static/js/ios/entry.hbc.map', MAP(['../src/main.tsx'])),
    ];
    expect(missingMaps(files, ['ios', 'android'])).toEqual([
      'the "android" bundle carries no adjacent source map, so its assembly is unknown',
    ]);
    expect(missingMaps([], [])).toEqual([
      'the bundle carries no source map, so its assembly is unknown',
    ]);
    expect(missingMaps(files, ['ios'])).toEqual([]);
  });

  it('does not accept a map that belongs to another bundle', () => {
    const files = [
      bundleFile('assets/app.js', 'console.log(1)'),
      bundleFile('assets/other.js.map', MAP(['../src/main.tsx'])),
    ];
    expect(missingMaps(files, ['assets/'])).toEqual([
      'the "assets/" bundle carries no adjacent source map, so its assembly is unknown',
    ]);
  });

  it('requires a JavaScript map to name its own bundle in `file`', () => {
    const files = [
      bundleFile('assets/app.js', 'console.log(1)'),
      bundleFile('assets/app.js.map', MAP(['../src/main.tsx'], { file: 'other.js' })),
    ];
    expect(missingMaps(files, ['assets/'])).toEqual([
      'the "assets/" bundle\'s source map names "other.js" in `file`, not "app.js"',
    ]);
  });

  it('requires a map to record mappings', () => {
    const files = [
      bundleFile('assets/app.js', 'console.log(1)'),
      bundleFile('assets/app.js.map', MAP(['../src/main.tsx'], { file: 'app.js', mappings: '' })),
    ];
    expect(missingMaps(files, ['assets/'])).toEqual([
      'the "assets/" bundle\'s source map records no `mappings`',
    ]);
  });

  it('refuses a same-name map that records no source of this application', () => {
    const files = [
      bundleFile('assets/app.js', 'console.log(1)'),
      bundleFile(
        'assets/app.js.map',
        MAP(['../../node_modules/.pnpm/react@19.3.1/node_modules/react/index.js'], {
          file: 'app.js',
        }),
      ),
    ];
    expect(missingMaps(files, ['assets/'])).toEqual([
      'the "assets/" bundle\'s source map names no source of this application',
    ]);
  });

  it('accepts a Hermes external map that omits `file` but records the application', () => {
    // Expo writes `.hbc` maps without `file`; the application source is the association record.
    const files = [
      bundleFile('_expo/static/js/ios/entry.hbc', 'example_mobile_form'),
      bundleFile('_expo/static/js/ios/entry.hbc.map', MAP(['/examples/mobile-rn-expo/index.js'])),
    ];
    expect(missingMaps(files, ['ios'])).toEqual([]);
  });

  it('names the compiler module a source list records', () => {
    const maps = sourceMapsOf([
      bundleFile(
        '_expo/static/js/android/entry.hbc.map',
        MAP(['../src/main.tsx', '../../../packages/compiler/dist/compile.js']),
      ),
      bundleFile(
        'assets/app.js.map',
        JSON.stringify({
          version: 3,
          file: 'app.js',
          mappings: 'AAAA',
          sourceRoot: '../../../packages/compiler/dist/',
          sources: ['compile.js'],
        }),
      ),
    ]);
    expect(forbiddenSources(maps)).toEqual([
      {
        marker: 'packages/compiler/dist/',
        file: '_expo/static/js/android/entry.hbc.map :: ../../../packages/compiler/dist/compile.js',
      },
      {
        marker: 'packages/compiler/dist/',
        file: 'assets/app.js.map :: ../../../packages/compiler/dist/compile.js',
      },
    ]);
  });

  it('exits non-zero when a bundle that imports the compiler carries a clean map', async () => {
    // The negative bundle: bytecode spells no module path, so only the map can show the import.
    const directory = await scratchBundle({
      '_expo/static/js/android/entry.hbc': '\u0000binary\u0000example_mobile_form',
      '_expo/static/js/android/entry.hbc.map': MAP([
        '../src/main.tsx',
        '../../../packages/compiler/src/index.ts',
      ]),
    });

    const run = spawnSync(
      tsxEntry,
      [toolEntry, directory, 'example_mobile_form', '--expect', 'android', '--require-map'],
      { encoding: 'utf8' },
    );

    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain('names the forbidden marker "packages/compiler/src/"');
  });

  it('exits non-zero without a map once a map is required', async () => {
    const directory = await scratchBundle({
      'assets/app.js': 'const schemaId = "example_web_form";',
    });

    const run = spawnSync(tsxEntry, [toolEntry, directory, 'example_web_form', '--require-map'], {
      encoding: 'utf8',
    });

    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain('carries no source map');
  });

  it('exits non-zero when a map records no sources', async () => {
    const directory = await scratchBundle({
      'assets/app.js': 'const schemaId = "example_web_form";',
      'assets/app.js.map': MAP([]),
    });

    const run = spawnSync(
      tsxEntry,
      [toolEntry, directory, 'example_web_form', '--expect', 'assets/', '--require-map'],
      { encoding: 'utf8' },
    );

    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain('empty `sources` list');
  });

  it('exits non-zero when a map sits beside a different bundle', async () => {
    // A map whose path merely contains the expected substring is not the assembly record of
    // the bundle it was meant to vouch for.
    const directory = await scratchBundle({
      'assets/app.js': 'const schemaId = "example_web_form";',
      'assets/other.js.map': MAP(['../src/main.tsx']),
    });

    const run = spawnSync(
      tsxEntry,
      [toolEntry, directory, 'example_web_form', '--expect', 'assets/', '--require-map'],
      { encoding: 'utf8' },
    );

    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain('carries no adjacent source map');
  });

  it('exits zero with one map per platform and no compiler source', async () => {
    const directory = await scratchBundle({
      '_expo/static/js/ios/entry.hbc': 'example_mobile_form',
      '_expo/static/js/ios/entry.hbc.map': MAP(['../src/main.tsx']),
      '_expo/static/js/android/entry.hbc': 'example_mobile_form',
      '_expo/static/js/android/entry.hbc.map': MAP(['../src/main.tsx']),
    });

    const run = spawnSync(
      tsxEntry,
      [
        toolEntry,
        directory,
        'example_mobile_form',
        '--expect',
        'ios',
        '--expect',
        'android',
        '--require-map',
      ],
      { encoding: 'utf8' },
    );

    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain('source maps checked');
  });
});

describe('the dependency allowlist', () => {
  it('names a Node built-in a map records', () => {
    const maps = sourceMapsOf([
      bundleFile('assets/app.js.map', MAP(['node:fs', '../src/main.tsx'], { file: 'app.js' })),
    ]);

    expect(disallowedSources(maps)).toEqual([
      { marker: 'node:fs', file: 'assets/app.js.map :: node:fs' },
    ]);
  });

  it('names a package outside the allowlist', () => {
    const maps = sourceMapsOf([
      bundleFile(
        'assets/app.js.map',
        MAP(
          [
            '../../node_modules/.pnpm/react@19.3.1/node_modules/react/index.js',
            '../../node_modules/.pnpm/lodash@4.17.21/node_modules/lodash/index.js',
          ],
          { file: 'app.js' },
        ),
      ),
    ]);

    expect(disallowedSources(maps)).toEqual([
      {
        marker: 'lodash',
        file: 'assets/app.js.map :: ../../node_modules/.pnpm/lodash@4.17.21/node_modules/lodash/index.js',
      },
    ]);
  });

  it('permits the runtime, the bindings and their declared dependencies', () => {
    const maps = sourceMapsOf([
      bundleFile(
        'assets/app.js.map',
        MAP(
          [
            '../../packages/runtime/dist/index.js',
            '@azx-pbc/axiom-react',
            '../../src/main.tsx',
            '../../node_modules/.pnpm/react@19.3.1/node_modules/react/index.js',
            '../../node_modules/.pnpm/react-dom@19.3.1_react@19.3.1/node_modules/react-dom/index.js',
            '../../node_modules/.pnpm/scheduler@0.28.0/node_modules/scheduler/index.js',
            '../../node_modules/.pnpm/decimal.js@10.6.0/node_modules/decimal.js/decimal.mjs',
            '../../node_modules/.pnpm/@noble+hashes@2.4.0/node_modules/@noble/hashes/sha2.js',
            '../../node_modules/.pnpm/make-plural@8.2.0/node_modules/make-plural/cardinals.js',
          ],
          { file: 'app.js' },
        ),
      ),
    ]);

    expect(disallowedSources(maps)).toEqual([]);
  });

  it('exits non-zero when a map names a built-in or an unlisted package', async () => {
    const directory = await scratchBundle({
      'assets/app.js': 'const schemaId = "example_web_form";',
      'assets/app.js.map': MAP(
        [
          'node:fs',
          '../../node_modules/.pnpm/lodash@4.17.21/node_modules/lodash/index.js',
          '../src/main.tsx',
        ],
        { file: 'app.js' },
      ),
    });

    const run = spawnSync(
      tsxEntry,
      [toolEntry, directory, 'example_web_form', '--expect', 'assets/', '--require-map'],
      { encoding: 'utf8' },
    );

    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain('node:fs');
    expect(run.stderr).toContain('lodash');
  });
});

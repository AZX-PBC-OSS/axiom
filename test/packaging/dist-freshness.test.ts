import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../../vitest.config.js';
import mobileConfig from '../../examples/mobile-rn-expo/vitest.config.mjs';
import {
  checkDistFreshness,
  discoverBuildSurfaces,
  formatStaleBuilds,
} from '../../tools/dist-freshness.js';

/**
 * The freshness gate, held to its own failure.
 *
 * The suite resolves workspace packages through their exports map, which is the right contract:
 * it exercises the bytes a consumer receives. The cost is that a stale `dist` can fail for a
 * reason that is not in `src`, or pass while `src` is broken. `tools/dist-freshness.ts` compares
 * each emitted module's recorded `sourcesContent` with the file on disk; these cases prove it
 * notices a changed source, a source that was never emitted, and a missing build — and that it
 * does not fail on test files, on a source touched without a content change, or on a package
 * that exports source rather than `dist`.
 *
 * The last block holds the real repository to the gate it ships, and verifies that the Vitest
 * configurations do not wire a global setup abort. A gate that can drift silently is prose.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const WORKSPACE = 'packages:\n  - packages/*\n  - examples/*\n';

function write(absolute: string, text: string): void {
  mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, text, 'utf8');
}

/** A package whose manifest points its default export at `./dist/index.js`. */
function writeBuiltPackage(
  root: string,
  directory: string,
  name: string,
  sourceText: string,
): void {
  write(
    path.join(root, directory, 'package.json'),
    `${JSON.stringify({
      name,
      exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
    })}\n`,
  );
  write(path.join(root, directory, 'src', 'index.ts'), sourceText);
}

/** The map `tsc` would emit for one source, carrying the text it was built from. */
function emitMap(
  root: string,
  directory: string,
  sourceRelative: string,
  emittedText: string,
): void {
  const mapFile = path.join(
    root,
    directory,
    'dist',
    sourceRelative.replace(/\.(?:ts|tsx)$/, '.js.map'),
  );
  const recorded = path
    .relative(path.dirname(mapFile), path.join(root, directory, 'src', sourceRelative))
    .split(path.sep)
    .join('/');
  write(
    mapFile,
    JSON.stringify({ version: 3, sources: [recorded], sourcesContent: [emittedText] }),
  );
}

function withWorkspace(test: (root: string) => void): void {
  const root = mkdtempSync(path.join(os.tmpdir(), 'axiom-dist-freshness-'));
  try {
    write(path.join(root, 'pnpm-workspace.yaml'), WORKSPACE);
    test(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('a built package must have been emitted from the source on disk', () => {
  it('names the package and the source whose emitted text is older', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', 'export const value = 2;\n');
      emitMap(root, 'packages/alpha', 'index.ts', 'export const value = 1;\n');

      const problems = checkDistFreshness(root);

      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatchObject({
        packageName: '@azx-pbc/alpha',
        packageDirectory: 'packages/alpha',
        sourcePath: 'packages/alpha/src/index.ts',
        kind: 'changed-source',
      });
      expect(formatStaleBuilds(problems)).toContain('@azx-pbc/alpha (packages/alpha)');
      expect(formatStaleBuilds(problems)).toContain('packages/alpha/src/index.ts');
    });
  });

  it('catches the historical shape: a dist that still imports the library src replaced', () => {
    withWorkspace((root) => {
      writeBuiltPackage(
        root,
        'packages/alpha',
        '@azx-pbc/alpha',
        "export { canonicalizeRestricted } from './jcs.js';\n",
      );
      emitMap(
        root,
        'packages/alpha',
        'index.ts',
        "import { canonicalize } from 'canonicalize';\nexport const canonicalizeRestricted = canonicalize;\n",
      );

      expect(checkDistFreshness(root).map((entry) => entry.kind)).toEqual(['changed-source']);
    });
  });

  it('passes identical text even when the source file is newer on disk', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', 'export const value = 1;\n');
      emitMap(root, 'packages/alpha', 'index.ts', 'export const value = 1;\n');
      // A touch with no content change: mtime is newer, but the build still describes the file.
      const future = new Date(Date.now() + 60_000);
      utimesSync(path.join(root, 'packages/alpha/src/index.ts'), future, future);

      expect(checkDistFreshness(root)).toEqual([]);
    });
  });

  it('reports a source the build never emitted, rather than nothing to compare', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', 'export const value = 1;\n');
      emitMap(root, 'packages/alpha', 'index.ts', 'export const value = 1;\n');
      write(path.join(root, 'packages/alpha/src/added.ts'), 'export const added = true;\n');

      expect(checkDistFreshness(root).map((entry) => entry.kind)).toEqual(['unemitted-source']);
    });
  });

  it('reports a package whose build output is missing', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', 'export const value = 1;\n');

      expect(checkDistFreshness(root).map((entry) => entry.kind)).toEqual(['missing-output']);
    });
  });

  it('ignores test files and ambient declarations, which never reach dist', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', 'export const value = 1;\n');
      emitMap(root, 'packages/alpha', 'index.ts', 'export const value = 1;\n');
      write(
        path.join(root, 'packages/alpha/src/__tests__/index.test.ts'),
        "import '../index.js';\n",
      );
      write(path.join(root, 'packages/alpha/src/nested/other.test.ts'), 'export {};\n');
      write(
        path.join(root, 'packages/alpha/src/globals.d.ts'),
        'declare const ambientFlag: true;\n',
      );

      expect(checkDistFreshness(root)).toEqual([]);
    });
  });

  it('refuses a map that carries no inline source, instead of assuming it matches', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', 'export const value = 1;\n');
      write(
        path.join(root, 'packages/alpha/dist/index.js.map'),
        JSON.stringify({ version: 3, sources: ['../src/index.ts'] }),
      );

      expect(checkDistFreshness(root).map((entry) => entry.kind)).toEqual(['unreadable-map']);
    });
  });

  it('refuses a map that is not readable JSON, rather than assuming it matches', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', 'export const value = 1;\n');
      write(path.join(root, 'packages/alpha/dist/index.js.map'), 'not json\n');

      expect(checkDistFreshness(root).map((entry) => entry.kind)).toEqual(['unreadable-map']);
    });
  });

  it('reports a package that exports a build but has no source to compare', () => {
    withWorkspace((root) => {
      write(
        path.join(root, 'packages/alpha/package.json'),
        `${JSON.stringify({ name: '@azx-pbc/alpha', exports: './dist/index.js' })}\n`,
      );

      expect(checkDistFreshness(root).map((entry) => entry.kind)).toEqual(['missing-source']);
    });
  });

  it('refuses a code source whose emitted path it cannot derive, rather than skipping it', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', 'export const value = 1;\n');
      emitMap(root, 'packages/alpha', 'index.ts', 'export const value = 1;\n');
      write(path.join(root, 'packages/alpha/src/extra.mts'), 'export const extra = true;\n');

      expect(checkDistFreshness(root).map((entry) => entry.kind)).toEqual(['unchecked-source']);
    });
  });
});

describe('the surfaces are the manifests that point at a build', () => {
  it('covers dist exports, including conditional ones, and ignores a source export', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', 'export const value = 1;\n');
      write(
        path.join(root, 'examples/shared/package.json'),
        `${JSON.stringify({ name: '@azx-pbc/example-shared', exports: './src/index.ts' })}\n`,
      );
      write(path.join(root, 'examples/shared/src/index.ts'), 'export {};\n');
      // A declaration-only target is typechecked by `tsc -b`; no test imports it as a module.
      write(
        path.join(root, 'packages/types-only/package.json'),
        `${JSON.stringify({
          name: '@azx-pbc/types-only',
          exports: { '.': { types: './dist/index.d.ts' } },
        })}\n`,
      );
      write(path.join(root, 'packages/types-only/src/index.ts'), 'export type Only = true;\n');

      expect(discoverBuildSurfaces(root).map((surface) => surface.packageDirectory)).toEqual([
        'packages/alpha',
      ]);
    });
  });
});

describe('the repository and its configurations carry the gate', () => {
  it('discovers every published package and finds their builds current', () => {
    expect(discoverBuildSurfaces(ROOT).map((surface) => surface.packageName)).toEqual([
      '@azx-pbc/axiom',
      '@azx-pbc/axiom-builder',
      '@azx-pbc/axiom-compiler',
      '@azx-pbc/axiom-form-builder',
      '@azx-pbc/axiom-native',
      '@azx-pbc/axiom-react',
      '@azx-pbc/axiom-runtime',
      '@azx-pbc/axiom-web',
    ]);
    // `pretest` builds before `pnpm test`, and a direct `vitest` run verifies freshness here (or
    // via `pnpm dist:check`) rather than aborting unrelated suites in a global setup.
    expect(checkDistFreshness(ROOT)).toEqual([]);
  });

  it('is a check, not a global abort, in the root and device configurations', () => {
    // A global setup that throws stops every case in the run, so one unbuilt package hides the
    // state of the other thirteen thousand. The invariant lives here instead: the run reports
    // one failure that names the package and the file, and `pretest` is what keeps the tree
    // fresh on the ordinary path.
    const entriesOf = (value: string | readonly string[] | undefined): readonly string[] =>
      value === undefined ? [] : typeof value === 'string' ? [value] : value;

    for (const setup of [config.test?.globalSetup, mobileConfig.test?.globalSetup]) {
      expect(entriesOf(setup).some((entry) => entry.includes('dist-freshness.setup'))).toBe(false);
    }
    expect(checkDistFreshness(ROOT)).toEqual([]);
  });
});

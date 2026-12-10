import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildWorkspaceOverrides,
  layerPattern,
  packageNameByRung,
  relativePackagesPattern,
} from '../../tools/layer-lint.js';
import { parseLayerPolicy } from '../../tools/layer-policy.js';
import type { WorkspaceEntry } from '../../tools/layer-policy.js';
import { ROOT } from './support.js';

/**
 * The Oxlint layer derivation and its real CLI composition.
 *
 * Pure derivation cases verify the patterns `tools/layer-lint.ts` generates for allowed siblings,
 * subpaths, relative-package traversals, local-parent imports, and fail-closed registration. The
 * CLI case runs the real `oxlint` binary against `oxlint.config.ts` in a temporary directory so
 * config auto-discovery and override application stay proven end to end without modifying tracked
 * repository files.
 */

const POLICY = parseLayerPolicy({
  packages: {
    runtime: { level: 0, label: 'the runtime', allows: [] },
    compiler: { level: 1, label: 'the compiler', allows: ['runtime'] },
    web: { level: 2, label: 'the rendered web form', allows: ['runtime'] },
    native: { level: 2, label: 'the rendered native form', allows: ['runtime'] },
  },
  examples: {
    studio: { level: 3, label: 'the studio demo', allows: ['runtime', 'compiler', 'web'] },
  },
  optionalPeers: {},
  forbiddenDependencies: [],
  sideEffects: { withoutStylesheets: false, withStylesheets: ['*.css'] },
});

const ENTRIES: readonly WorkspaceEntry[] = [
  { kind: 'package', directory: 'packages/runtime', manifest: { name: '@azx-pbc/axiom-runtime' } },
  {
    kind: 'package',
    directory: 'packages/compiler',
    manifest: { name: '@azx-pbc/axiom-compiler' },
  },
  { kind: 'package', directory: 'packages/web', manifest: { name: '@azx-pbc/axiom-web' } },
  { kind: 'package', directory: 'packages/native', manifest: { name: '@azx-pbc/axiom-native' } },
  { kind: 'example', directory: 'examples/studio', manifest: { name: '@azx-pbc/example-studio' } },
];

describe('the derived layer import patterns', () => {
  it('bans all workspace specifiers and re-allows only declared siblings and their subpaths', () => {
    const runtimeRule = POLICY.packages.get('runtime');
    const webRule = POLICY.packages.get('web');
    if (runtimeRule === undefined || webRule === undefined) {
      throw new Error('fixture policy missing runtime or web');
    }

    const runtimePattern = layerPattern(runtimeRule, []);
    expect(runtimePattern.group).toEqual(['@azx-pbc/**']);
    expect(runtimePattern.message).toContain('no workspace package');

    const webPattern = layerPattern(webRule, ['@azx-pbc/axiom-runtime', '@azx-pbc/axiom-react']);
    expect(webPattern.group).toEqual([
      '@azx-pbc/**',
      '!@azx-pbc/axiom-runtime',
      '!@azx-pbc/axiom-runtime/**',
      '!@azx-pbc/axiom-react',
      '!@azx-pbc/axiom-react/**',
    ]);
    expect(webPattern.message).toContain('@azx-pbc/axiom-runtime, @azx-pbc/axiom-react');
  });

  it('matches relative traversals into sibling packages while permitting local parent imports', () => {
    const pattern = relativePackagesPattern(ENTRIES, 'no relative package imports');
    const regex = new RegExp(pattern.regex ?? '');

    for (const forbidden of [
      '../packages/runtime/src/index.ts',
      '../../packages/compiler/dist/index.js',
      '../../compiler/src/index.ts',
      '../../../runtime/dist/evaluate.js',
    ]) {
      expect(regex.test(forbidden), forbidden).toBe(true);
    }

    for (const allowed of [
      './runtime/helper.js',
      '../runtime/helper.js',
      '../compiler.js',
      '../../shared/runtime.js',
      '../../utils/src/index.ts',
    ]) {
      expect(regex.test(allowed), allowed).toBe(false);
    }
  });

  it('derives workspace overrides with browser-safe, native, and Studio test boundaries', () => {
    const overrides = buildWorkspaceOverrides(POLICY, ENTRIES, {
      browserSafePackages: new Set(['runtime', 'compiler']),
      browserGlobals: [{ name: 'setTimeout', message: 'no timers' }],
      nativeGlobals: [{ name: 'window', message: 'no DOM' }],
      clockProperties: [{ object: 'Date', property: 'now', message: 'no clock' }],
      extraSourceGlobs: { 'examples/studio': ['examples/studio/server.ts'] },
      testFiles: ['**/*.test.ts'],
      nodeBuiltinNames: ['fs'],
      withHtmlSinks: (additional = []) => ({
        'react/no-danger': 'error',
        'no-restricted-properties': ['error', ...additional],
      }),
    });

    const byFirstFile = new Map(overrides.map((override) => [override.files[0], override]));
    const runtime = byFirstFile.get('packages/runtime/src/**/*.{ts,tsx,mts,cts,mjs,cjs,js,jsx}');
    const native = byFirstFile.get('packages/native/src/**/*.{ts,tsx,mts,cts,mjs,cjs,js,jsx}');
    const studio = byFirstFile.get('examples/studio/src/**/*.{ts,tsx,mts,cts,mjs,cjs,js,jsx}');

    expect(runtime?.excludeFiles).toEqual(['**/*.test.ts']);
    expect(runtime?.rules?.['no-restricted-globals']).toEqual([
      'error',
      { name: 'setTimeout', message: 'no timers' },
    ]);
    expect(native?.rules?.['no-restricted-globals']).toEqual([
      'error',
      { name: 'window', message: 'no DOM' },
    ]);
    expect(studio?.files).toContain('examples/studio/server.ts');
    expect(studio?.excludeFiles).toEqual([]);
  });

  it('fails closed when a workspace has no policy rule or a policy rung has no manifest name', () => {
    const unregistered: readonly WorkspaceEntry[] = [
      ...ENTRIES,
      { kind: 'package', directory: 'packages/extra', manifest: { name: '@azx-pbc/axiom-extra' } },
    ];
    expect(() =>
      buildWorkspaceOverrides(POLICY, unregistered, {
        browserSafePackages: new Set(),
        browserGlobals: [],
        nativeGlobals: [],
        clockProperties: [],
        extraSourceGlobs: {},
        testFiles: [],
        nodeBuiltinNames: [],
        withHtmlSinks: () => ({}),
      }),
    ).toThrow(/packages\/extra has no layer rule/);

    expect(() => packageNameByRung(POLICY, ENTRIES.slice(0, 2))).toThrow(
      /tools\/layer-policy\.json: web has no package name/,
    );
  });
});

interface LintRun {
  readonly exitCode: number;
  readonly output: string;
}

function runOxlint(cwd: string, file: string): LintRun {
  const binary = path.join(ROOT, 'node_modules', '.bin', 'oxlint');
  try {
    const stdout = execFileSync(binary, ['--deny-warnings', file], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { exitCode: 0, output: stdout };
  } catch (error) {
    const failed = error as { status?: number | null; stdout?: string; stderr?: string };
    return {
      exitCode: failed.status ?? 1,
      output: `${failed.stdout ?? ''}\n${failed.stderr ?? ''}`,
    };
  }
}

describe('the real oxlint CLI entry point with oxlint.config.ts', () => {
  // Six sequential oxlint CLI invocations can exceed Vitest's 5 s default under parallel worker load.
  it('auto-discovers oxlint.config.ts and enforces allowed vs forbidden layer and CLI rules', {
    timeout: 30_000,
  }, () => {
    const scratch = mkdtempSync(path.join(os.tmpdir(), 'axiom-layer-lint-'));
    try {
      symlinkSync(path.join(ROOT, 'node_modules'), path.join(scratch, 'node_modules'));
      symlinkSync(path.join(ROOT, 'oxlint.config.ts'), path.join(scratch, 'oxlint.config.ts'));
      mkdirSync(path.join(scratch, 'packages/web/src/nested'), { recursive: true });
      mkdirSync(path.join(scratch, 'packages/web/src/runtime'), { recursive: true });
      mkdirSync(path.join(scratch, 'packages/compiler/src/cli'), { recursive: true });

      writeFileSync(
        path.join(scratch, 'packages/web/src/runtime/helper.ts'),
        'export const helper = 1;\n',
      );
      writeFileSync(
        path.join(scratch, 'packages/web/src/allowed.ts'),
        [
          "import type { WireValue } from '@azx-pbc/axiom-runtime';",
          "import { evaluate } from '@azx-pbc/axiom-runtime/evaluate';",
          'export type AllowedValue = WireValue;',
          'export const runner = evaluate;',
          '',
        ].join('\n'),
      );
      writeFileSync(
        path.join(scratch, 'packages/web/src/nested/local-parent.ts'),
        "import { helper } from '../runtime/helper.ts';\nexport const localValue = helper;\n",
      );
      writeFileSync(
        path.join(scratch, 'packages/web/src/forbidden-sibling.ts'),
        "import { compile } from '@azx-pbc/axiom-compiler';\nexport const fn = compile;\n",
      );
      writeFileSync(
        path.join(scratch, 'packages/web/src/forbidden-umbrella.ts'),
        "import { evaluate } from '@azx-pbc/axiom';\nexport const fn = evaluate;\n",
      );
      writeFileSync(
        path.join(scratch, 'packages/web/src/forbidden-relative.ts'),
        "import { compile } from '../../compiler/src/index.ts';\nexport const fn = compile;\n",
      );
      writeFileSync(
        path.join(scratch, 'packages/compiler/src/cli/timer-leak.ts'),
        'export const started = performance.now();\n',
      );

      expect(runOxlint(scratch, 'packages/web/src/allowed.ts').exitCode).toBe(0);
      expect(runOxlint(scratch, 'packages/web/src/nested/local-parent.ts').exitCode).toBe(0);

      const forbiddenSibling = runOxlint(scratch, 'packages/web/src/forbidden-sibling.ts');
      expect(forbiddenSibling.exitCode).not.toBe(0);
      expect(forbiddenSibling.output).toContain('no-restricted-imports');
      expect(forbiddenSibling.output).toContain('@azx-pbc/axiom-compiler');

      const forbiddenUmbrella = runOxlint(scratch, 'packages/web/src/forbidden-umbrella.ts');
      expect(forbiddenUmbrella.exitCode).not.toBe(0);
      expect(forbiddenUmbrella.output).toContain('no-restricted-imports');
      expect(forbiddenUmbrella.output).toContain('@azx-pbc/axiom');

      const forbiddenRelative = runOxlint(scratch, 'packages/web/src/forbidden-relative.ts');
      expect(forbiddenRelative.exitCode).not.toBe(0);
      expect(forbiddenRelative.output).toContain('no-restricted-imports');
      expect(forbiddenRelative.output).toContain('../../compiler/src/index.ts');

      // Confirms the CLI override keeps every non-`process` banned global restricted.
      const cliTimer = runOxlint(scratch, 'packages/compiler/src/cli/timer-leak.ts');
      expect(cliTimer.exitCode).not.toBe(0);
      expect(cliTimer.output).toContain('no-restricted-globals');
      expect(cliTimer.output).toContain('performance');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

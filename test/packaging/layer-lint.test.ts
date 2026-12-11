import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OxlintOverride } from 'oxlint';
import {
  buildWorkspaceOverrides,
  layerPattern,
  packageNameByRung,
  relativePackagesPattern,
} from '../../tools/layer-lint.js';
import type { RestrictedProperty, Rules } from '../../tools/layer-lint.js';
import { parseLayerPolicy } from '../../tools/layer-policy.js';
import type { WorkspaceEntry } from '../../tools/layer-policy.js';
import { ROOT } from './support.js';

/**
 * The Oxlint platform floor and the layer derivation that composes it.
 *
 * Pure derivation cases verify the rules `tools/layer-lint.ts` produces: the published-package
 * Node built-in ban, the one portable global and clock floor shared by the engine's sources, the
 * native renderer, the CLI and the Hermes tools, and the HTML sinks composed into it. The CLI
 * cases run the real `oxlint` binary against `oxlint.config.ts` in a temporary directory, so
 * config auto-discovery and override precedence stay proven end to end without touching tracked
 * repository files.
 */

const POLICY = parseLayerPolicy({
  packages: {
    runtime: { level: 0, label: 'the runtime', allows: [] },
    compiler: { level: 1, label: 'the compiler', allows: ['runtime'] },
    react: { level: 2, label: 'the headless React bindings', allows: ['runtime'] },
    builder: { level: 2, label: 'the headless authoring store', allows: ['runtime', 'compiler'] },
    web: { level: 3, label: 'the rendered web form', allows: ['runtime', 'react'] },
    native: { level: 3, label: 'the rendered native form', allows: ['runtime', 'react'] },
    'form-builder': {
      level: 4,
      label: 'the rendered authoring UI',
      allows: ['runtime', 'compiler', 'web'],
    },
    axiom: { level: 5, label: 'the batteries-included composition', allows: ['runtime', 'web'] },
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
  { kind: 'package', directory: 'packages/react', manifest: { name: '@azx-pbc/axiom-react' } },
  {
    kind: 'package',
    directory: 'packages/builder',
    manifest: { name: '@azx-pbc/axiom-builder' },
  },
  {
    kind: 'package',
    directory: 'packages/form-builder',
    manifest: { name: '@azx-pbc/axiom-form-builder' },
  },
  { kind: 'package', directory: 'packages/axiom', manifest: { name: '@azx-pbc/axiom' } },
  { kind: 'example', directory: 'examples/studio', manifest: { name: '@azx-pbc/example-studio' } },
];

const PORTABLE_GLOBALS = [
  { name: 'Intl', message: 'the host locale database is not consulted' },
  { name: 'Date', message: 'pass instants in' },
] as const;

const CLOCK_PROPERTY: RestrictedProperty = {
  object: 'performance',
  property: 'now',
  message: 'do not read a clock',
};
const HTML_SINK: RestrictedProperty = { property: 'innerHTML', message: 'a record value is text' };

/** The real `withHtmlSinks` shape: sink entries first, the caller's list can only add. */
function withHtmlSinks(additional: readonly RestrictedProperty[] = []): Rules {
  return {
    'react/no-danger': 'error',
    'no-restricted-properties': ['error', HTML_SINK, ...additional],
  };
}

function overrides(): OxlintOverride[] {
  return buildWorkspaceOverrides(POLICY, ENTRIES, {
    browserSafePackages: new Set(['runtime', 'compiler', 'react', 'builder']),
    portableGlobals: PORTABLE_GLOBALS,
    clockProperties: [CLOCK_PROPERTY],
    extraSourceGlobs: { 'examples/studio': ['examples/studio/server.ts'] },
    testFiles: ['**/*.test.ts'],
    withHtmlSinks,
  });
}

/** The derived override whose first source glob names one workspace directory, or a refusal. */
function overrideFor(derived: readonly OxlintOverride[], directory: string): OxlintOverride {
  const found = derived.find((override) => override.files[0]?.startsWith(`${directory}/src/`));
  if (found === undefined) throw new Error(`no derived override for ${directory}`);
  return found;
}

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
});

describe('the derived workspace overrides', () => {
  it('bans Node built-ins in every published package and leaves examples outside the ban', () => {
    const derived = overrides();

    for (const directory of [
      'packages/runtime',
      'packages/compiler',
      'packages/react',
      'packages/builder',
      'packages/web',
      'packages/native',
      'packages/form-builder',
      'packages/axiom',
    ]) {
      expect(overrideFor(derived, directory).rules?.['import/no-nodejs-modules'], directory).toBe(
        'error',
      );
    }
    expect(
      overrideFor(derived, 'examples/studio').rules?.['import/no-nodejs-modules'],
    ).toBeUndefined();
  });

  it('gives the engine, the native renderer and the portable packages one shared global and clock floor', () => {
    const derived = overrides();
    const runtime = overrideFor(derived, 'packages/runtime');

    for (const directory of [
      'packages/compiler',
      'packages/react',
      'packages/builder',
      'packages/native',
    ]) {
      const portable = overrideFor(derived, directory);
      expect(portable.rules?.['no-restricted-globals'], directory).toEqual(
        runtime.rules?.['no-restricted-globals'],
      );
      expect(portable.rules?.['no-restricted-globals'], directory).toEqual([
        'error',
        ...PORTABLE_GLOBALS,
      ]);
      // Clock properties compose with the HTML sinks rather than replacing them.
      expect(portable.rules?.['no-restricted-properties'], directory).toEqual(
        runtime.rules?.['no-restricted-properties'],
      );
      expect(portable.rules?.['no-restricted-properties'], directory).toEqual([
        'error',
        HTML_SINK,
        CLOCK_PROPERTY,
      ]);
      expect(portable.rules?.['react/no-danger'], directory).toBe('error');
    }
  });

  it('keeps the rendered packages outside the global floor while preserving their HTML sinks', () => {
    const derived = overrides();

    for (const directory of ['packages/web', 'packages/axiom', 'examples/studio']) {
      const override = overrideFor(derived, directory);
      expect(override.rules?.['no-restricted-globals'], directory).toBeUndefined();
      expect(override.rules?.['react/no-danger'], directory).toBe('error');
      expect(override.rules?.['no-restricted-properties'], directory).toEqual(['error', HTML_SINK]);
    }
  });

  it('keeps the Studio test boundary and the extra source globs', () => {
    const derived = overrides();
    const studio = overrideFor(derived, 'examples/studio');
    const runtime = overrideFor(derived, 'packages/runtime');

    expect(studio.files).toContain('examples/studio/server.ts');
    expect(studio.excludeFiles).toEqual([]);
    expect(runtime.excludeFiles).toEqual(['**/*.test.ts']);
  });

  it('fails closed when a workspace has no policy rule or a policy rung has no manifest name', () => {
    const unregistered: readonly WorkspaceEntry[] = [
      ...ENTRIES,
      { kind: 'package', directory: 'packages/extra', manifest: { name: '@azx-pbc/axiom-extra' } },
    ];
    expect(() =>
      buildWorkspaceOverrides(POLICY, unregistered, {
        browserSafePackages: new Set(),
        portableGlobals: [],
        clockProperties: [],
        extraSourceGlobs: {},
        testFiles: [],
        withHtmlSinks: () => ({}),
      }),
    ).toThrow(/packages\/extra has no layer rule/);

    expect(() => packageNameByRung(POLICY, ENTRIES.slice(0, 2))).toThrow(
      /tools\/layer-policy\.json: react has no package name/,
    );
  });
});

interface LintRun {
  readonly exitCode: number;
  readonly output: string;
}

/** Runs the repository's own `oxlint` binary against one scratch checkout. */
function runOxlint(cwd: string, files: readonly string[], format?: 'json'): LintRun {
  const binary = path.join(ROOT, 'node_modules', '.bin', 'oxlint');
  const formatArguments = format === undefined ? [] : [`--format=${format}`];
  try {
    const stdout = execFileSync(binary, ['--deny-warnings', ...formatArguments, ...files], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      // Vitest cannot interrupt a synchronous child, so bound the wait here as well.
      timeout: 30_000,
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

/**
 * A scratch checkout that discovers the repository's real config.
 *
 * `oxlint.config.ts` resolves the workspace from its own directory, and Node resolves a symlinked
 * module through to its real path, so the config reads the repository manifests while oxlint walks
 * the scratch tree. Each fixture is written under the workspace path whose override it exercises,
 * and a minimal strict TypeScript project gives the type-aware rules a resolved program, as the
 * repository's project references do for real package sources.
 */
function withScratch<T>(fixtures: Readonly<Record<string, string>>, run: (cwd: string) => T): T {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'axiom-layer-lint-'));
  try {
    symlinkSync(path.join(ROOT, 'node_modules'), path.join(scratch, 'node_modules'));
    symlinkSync(path.join(ROOT, 'oxlint.config.ts'), path.join(scratch, 'oxlint.config.ts'));
    writeFileSync(
      path.join(scratch, 'tsconfig.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            target: 'es2022',
            module: 'nodenext',
            moduleResolution: 'nodenext',
            types: ['node'],
            skipLibCheck: true,
          },
          include: [
            'packages/**/*.ts',
            'packages/**/*.tsx',
            'tools/**/*.ts',
            'examples/mobile-rn-expo/e2e/**/*.ts',
          ],
        },
        null,
        2,
      )}\n`,
    );
    for (const [relative, contents] of Object.entries(fixtures)) {
      const absolute = path.join(scratch, relative);
      mkdirSync(path.dirname(absolute), { recursive: true });
      writeFileSync(absolute, contents);
    }
    return run(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const NODE_READER =
  "import { readFileSync } from 'node:fs';\nexport const reader = readFileSync;\n";
const CLI_READER =
  "import { readFileSync } from 'node:fs';\nimport process from 'node:process';\nexport const home = process.env['HOME'];\nexport const reader = readFileSync;\n";

/** Every published package and every Hermes override path, with the CLI as the only exception. */
const NODE_BUILTIN_FIXTURES = [
  'packages/runtime/src/node-builtin.ts',
  'packages/compiler/src/node-builtin.ts',
  'packages/react/src/node-builtin.ts',
  'packages/builder/src/node-builtin.ts',
  'packages/web/src/node-builtin.ts',
  'packages/native/src/node-builtin.ts',
  'packages/form-builder/src/node-builtin.ts',
  'packages/axiom/src/node-builtin.ts',
  'tools/hermes-corpus.ts',
  'tools/doc-examples.ts',
  'tools/schema-expectation.ts',
  'examples/mobile-rn-expo/e2e/replay.ts',
] as const;

const PORTABLE_GLOBAL_NAMES = [
  'Intl',
  'Date',
  'window',
  'document',
  'process',
  'Buffer',
  'crypto',
  'localStorage',
  'navigator',
  'globalThis',
  'global',
  'Function',
  'structuredClone',
  'queueMicrotask',
  'setTimeout',
  'setInterval',
  'requestAnimationFrame',
  'WeakRef',
  'FinalizationRegistry',
  'performance',
] as const;

type ExpectedRuleCode =
  | 'eslint(no-restricted-globals)'
  | 'eslint(no-restricted-properties)'
  | 'import(no-nodejs-modules)';

/** Asserts that each fixture produced the requested rule, independently of other diagnostics. */
function expectRuleForEachFile(
  result: LintRun,
  files: readonly string[],
  code: ExpectedRuleCode,
): void {
  expect(result.exitCode).not.toBe(0);
  const diagnostics: unknown = JSON.parse(result.output);
  expect(diagnostics).toEqual(
    expect.objectContaining({
      diagnostics: expect.arrayContaining(
        files.map((filename) =>
          expect.objectContaining({
            code,
            filename: expect.stringContaining(filename),
          }),
        ),
      ),
    }),
  );
}

describe('the real oxlint CLI entry point with oxlint.config.ts', () => {
  // Several sequential oxlint CLI invocations can exceed Vitest's 5 s default under worker load.
  it('rejects Node built-ins in every published package and the Hermes tools, allowing only the CLI', {
    timeout: 30_000,
  }, () => {
    withScratch(
      {
        'packages/compiler/src/cli.ts': CLI_READER,
        'packages/compiler/src/cli/read-files.ts': CLI_READER,
        ...Object.fromEntries(NODE_BUILTIN_FIXTURES.map((fixture) => [fixture, NODE_READER])),
      },
      (cwd) => {
        for (const cliEntry of [
          'packages/compiler/src/cli.ts',
          'packages/compiler/src/cli/read-files.ts',
        ]) {
          expect(runOxlint(cwd, [cliEntry]).exitCode).toBe(0);
        }

        expectRuleForEachFile(
          runOxlint(cwd, NODE_BUILTIN_FIXTURES, 'json'),
          NODE_BUILTIN_FIXTURES,
          'import(no-nodejs-modules)',
        );
      },
    );
  });

  it('enforces allowed and forbidden workspace imports through the composed config', {
    timeout: 30_000,
  }, () => {
    withScratch(
      {
        'packages/web/src/runtime/helper.ts': 'export const helper = 1;\n',
        'packages/web/src/allowed.ts':
          "import type { WireValue } from '@azx-pbc/axiom-runtime';\nimport { evaluate } from '@azx-pbc/axiom-runtime/evaluate';\nexport type AllowedValue = WireValue;\nexport const runner = evaluate;\n",
        'packages/web/src/nested/local-parent.ts':
          "import { helper } from '../runtime/helper.ts';\nexport const localValue = helper;\n",
        'packages/web/src/forbidden-sibling.ts':
          "import { compile } from '@azx-pbc/axiom-compiler';\nexport const fn = compile;\n",
        'packages/web/src/forbidden-umbrella.ts':
          "import { evaluate } from '@azx-pbc/axiom';\nexport const fn = evaluate;\n",
        'packages/web/src/forbidden-relative.ts':
          "import { compile } from '../../compiler/src/index.ts';\nexport const fn = compile;\n",
      },
      (cwd) => {
        for (const allowed of [
          'packages/web/src/allowed.ts',
          'packages/web/src/nested/local-parent.ts',
        ]) {
          expect(runOxlint(cwd, [allowed]).exitCode).toBe(0);
        }

        for (const [forbidden, specifier] of [
          ['packages/web/src/forbidden-sibling.ts', '@azx-pbc/axiom-compiler'],
          ['packages/web/src/forbidden-umbrella.ts', '@azx-pbc/axiom'],
          ['packages/web/src/forbidden-relative.ts', '../../compiler/src/index.ts'],
        ] as const) {
          const rejected = runOxlint(cwd, [forbidden]);
          expect(rejected.exitCode).not.toBe(0);
          expect(rejected.output).toContain('no-restricted-imports');
          expect(rejected.output).toContain(specifier);
        }
      },
    );
  });

  it('rejects current Node builtins and their subpaths in portable package sources', {
    timeout: 30_000,
  }, () => {
    const fixtures = {
      'packages/runtime/src/node-ffi.ts': "export const ffi = import('node:ffi');\n",
      'packages/runtime/src/node-sea.ts': "export { getAsset } from 'node:sea';\n",
      'packages/runtime/src/node-test.ts': "export const test = import('node:test/reporters');\n",
      'packages/runtime/src/fs-promises.ts': "export const read = import('fs/promises');\n",
      'packages/runtime/src/require.ts': "export const path = require('node:path');\n",
      'packages/runtime/src/type-only.ts':
        "import type { PlatformPath } from 'node:path';\nexport type Path = PlatformPath;\n",
    } as const;

    withScratch(fixtures, (cwd) => {
      for (const fixture of Object.keys(fixtures)) {
        const rejected = runOxlint(cwd, [fixture]);
        expect(rejected.exitCode, fixture).not.toBe(0);
        expect(rejected.output, fixture).toContain('import(no-nodejs-modules)');
      }
    });
  });

  it('applies every portable global to native and the CLI while permitting local declarations', {
    timeout: 30_000,
  }, () => {
    const fixtures = Object.fromEntries(
      ['packages/native/src', 'packages/compiler/src/cli'].flatMap((directory) =>
        PORTABLE_GLOBAL_NAMES.map((name, index) => [
          `${directory}/global-${index}.ts`,
          `export const value = ${name};\n`,
        ]),
      ),
    );
    fixtures['tools/hermes-corpus.ts'] = 'export const value = WeakRef;\n';
    fixtures['tools/schema-expectation.ts'] = 'export const value = WeakRef;\n';
    fixtures['packages/native/src/defer.ts'] =
      'declare function setTimeout(callback: () => void, delayMs: number): unknown;\nexport function defer(callback: () => void): unknown {\n  return setTimeout(callback, 0);\n}\n';
    const rejectedFiles = Object.keys(fixtures).filter(
      (fixture) => fixture !== 'packages/native/src/defer.ts',
    );

    withScratch(fixtures, (cwd) => {
      expect(runOxlint(cwd, ['packages/native/src/defer.ts']).exitCode).toBe(0);
      expectRuleForEachFile(
        runOxlint(cwd, rejectedFiles, 'json'),
        rejectedFiles,
        'eslint(no-restricted-globals)',
      );
    });
  });

  it('applies every clock property to native, the CLI and the Hermes tools without relying on global bans', {
    timeout: 30_000,
  }, () => {
    const sources = [
      'declare const Date: { now(): number };\nexport const value = Date.now();\n',
      'export const value = Math.random();\n',
      'declare const crypto: { randomUUID(): string };\nexport const value = crypto.randomUUID();\n',
      'declare const performance: { now(): number };\nexport const value = performance.now();\n',
    ] as const;
    const fixtures = Object.fromEntries(
      ['packages/native/src', 'packages/compiler/src/cli'].flatMap((directory) =>
        sources.map((source, index) => [`${directory}/clock-${index}.ts`, source]),
      ),
    );
    fixtures['tools/hermes-corpus.ts'] = sources[3];
    fixtures['tools/schema-expectation.ts'] = sources[3];
    const rejectedFiles = Object.keys(fixtures);

    withScratch(fixtures, (cwd) => {
      const rejected = runOxlint(cwd, rejectedFiles, 'json');
      expect(rejected.exitCode).not.toBe(0);
      expectRuleForEachFile(rejected, rejectedFiles, 'eslint(no-restricted-properties)');
    });
  });

  it('preserves both HTML sink rules when composing the native portable floor', {
    timeout: 30_000,
  }, () => {
    withScratch(
      {
        'packages/native/src/markup.ts':
          "export function paint(element: { innerHTML: string }): void {\n  element.innerHTML = '<b>x</b>';\n}\n",
        'packages/native/src/markup.tsx':
          "export function Markup() {\n  return <div dangerouslySetInnerHTML={{ __html: '<b>x</b>' }} />;\n}\n",
      },
      (cwd) => {
        const propertySink = runOxlint(cwd, ['packages/native/src/markup.ts']);
        expect(propertySink.exitCode).not.toBe(0);
        expect(propertySink.output).toContain('no-restricted-properties');
        expect(propertySink.output).toContain('innerHTML');

        const jsxSink = runOxlint(cwd, ['packages/native/src/markup.tsx']);
        expect(jsxSink.exitCode).not.toBe(0);
        expect(jsxSink.output).toContain('react(no-danger)');
      },
    );
  });
});

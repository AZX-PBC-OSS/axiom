import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  disallowedSources,
  forbiddenEntries,
  forbiddenSources,
} from '../../tools/verify-client-bundle.js';
import type { BundleSourceMap } from '../../tools/verify-client-bundle.js';
import { ROOT, manifestAt } from './support.js';
import { jobNamed, readWorkflow } from './workflow.js';
import { moduleEdges } from '../../tools/ts-ast.js';

/**
 * The two client examples must ship neither the compiler nor the authoring store.
 *
 * `tools/verify-client-bundle.ts` is the gate: it refuses a bundle that carries either package's
 * specifier as bytes, and — in `--require-map` mode — refuses one whose source map records either
 * package's module path. Both halves are exercised here against planted inputs, because the
 * examples' own bundles are only built in their CI lanes; the absence claim is proven by the gate
 * refusing the two packages, not by the gate's prose.
 */

const CLIENTS = ['web', 'mobile-rn-expo'] as const;

function sourceMap(sources: readonly string[]): BundleSourceMap {
  return { path: 'assets/app.js.map', sources, file: 'app.js', mappings: 'AAAA' };
}

/** Every file under the client's hand-written source, never its build output or install. */
function sourcesUnder(relative: string): readonly string[] {
  const absolute = path.join(ROOT, relative);
  if (!existsSync(absolute)) return [];
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) found.push(path.relative(ROOT, file));
    }
  };
  walk(absolute);
  return found;
}

describe('the client examples', () => {
  it('declare neither the compiler nor the authoring store', () => {
    for (const client of CLIENTS) {
      const manifest = manifestAt(`examples/${client}/package.json`);
      const dependencies = Object.keys(manifest.dependencies ?? {});

      expect(dependencies).not.toContain('@azx-pbc/axiom-compiler');
      expect(dependencies).not.toContain('@azx-pbc/axiom-builder');
      expect(dependencies).toContain('@azx-pbc/axiom-runtime');
      expect(dependencies).toContain('@azx-pbc/axiom-react');
    }
  });

  it('import neither package in their own sources', () => {
    const executable = /\.(?:tsx?|jsx?|mjs|cjs)$/u;
    const forbidden = ['@azx-pbc/axiom-compiler', '@azx-pbc/axiom-builder'];
    let edges = 0;
    for (const client of CLIENTS) {
      const sources = [
        ...sourcesUnder(`examples/${client}/src`),
        ...['App.tsx', 'index.js']
          .map((name) => `examples/${client}/${name}`)
          .filter((relative) => existsSync(path.join(ROOT, relative))),
      ];
      expect(sources.length).toBeGreaterThan(0);
      for (const file of sources) {
        if (!executable.test(file)) continue;
        for (const edge of moduleEdges(readFileSync(path.join(ROOT, file), 'utf8'))) {
          edges += 1;
          for (const door of forbidden) {
            // The package or any of its subpaths: `@azx-pbc/axiom-compiler/messages` is the same
            // dependency as the root, and a prefix check without the separator would also catch
            // a future `axiom-compiler-tools`.
            expect(
              edge.specifier === door || edge.specifier.startsWith(`${door}/`),
              `${file} imports ${edge.specifier}`,
            ).toBe(false);
          }
        }
      }
    }
    // A parse that read no module would satisfy the loop above without reading a line.
    expect(edges).toBeGreaterThan(10);

    // A comment that names an import is not an import; a dynamic import is.
    expect(
      moduleEdges(
        [
          "// import { compile } from '@azx-pbc/axiom-compiler';",
          "const store = await import('@azx-pbc/axiom-builder');",
          "import { evaluate } from '@azx-pbc/axiom-runtime';",
        ].join('\n'),
      ).map((edge) => edge.specifier),
    ).toEqual(['@azx-pbc/axiom-builder', '@azx-pbc/axiom-runtime']);
  });

  it('run the bundle gate against source maps, with every journey marker required', () => {
    for (const client of CLIENTS) {
      const command =
        manifestAt(`examples/${client}/package.json`).scripts?.['verify-bundle'] ?? '';

      for (const marker of [
        's_signup',
        's_scheduling',
        's_home_inspection',
        's_request_info',
        's_laptop_configurator',
        's_car_configurator',
        's_home_upgrade',
        's_access_handover',
      ]) {
        expect(command, `${client} does not require ${marker}`).toContain(marker);
      }
      // Without the map the gate would search a Hermes bundle's bytes, which spell no module path.
      expect(command).toContain('--require-map');
      expect(command).toContain('--expect');
    }
  });
});

describe('the bundle gate refuses both build-time packages', () => {
  it('finds the compiler and the authoring store in emitted bytes', () => {
    const findings = forbiddenEntries([
      { path: 'assets/app.js', text: "import { compile } from '@azx-pbc/axiom-compiler';" },
      {
        path: 'assets/app.js',
        text: "import { createAuthoringStore } from '@azx-pbc/axiom-builder';",
      },
    ]);

    expect(findings).toEqual([
      { marker: '@azx-pbc/axiom-compiler', file: 'assets/app.js' },
      { marker: '@azx-pbc/axiom-builder', file: 'assets/app.js' },
    ]);
  });

  it('finds both packages in a source map, under their source and dist paths', () => {
    const findings = forbiddenSources([
      sourceMap([
        '../packages/compiler/dist/compile.js',
        '../packages/builder/dist/index.js',
        '../packages/compiler/src/compile/index.ts',
        '../packages/builder/src/store/store.ts',
      ]),
    ]);

    expect(findings).toEqual([
      {
        marker: 'packages/compiler/dist/',
        file: 'assets/app.js.map :: ../packages/compiler/dist/compile.js',
      },
      {
        marker: 'packages/builder/dist/',
        file: 'assets/app.js.map :: ../packages/builder/dist/index.js',
      },
      {
        marker: 'packages/compiler/src/',
        file: 'assets/app.js.map :: ../packages/compiler/src/compile/index.ts',
      },
      {
        marker: 'packages/builder/src/',
        file: 'assets/app.js.map :: ../packages/builder/src/store/store.ts',
      },
    ]);
  });

  it('does not admit either package through the dependency allowlist', () => {
    expect(
      disallowedSources([sourceMap(['node_modules/@azx-pbc/axiom-builder/dist/index.js'])]),
    ).toEqual([
      {
        marker: '@azx-pbc/axiom-builder',
        file: 'assets/app.js.map :: node_modules/@azx-pbc/axiom-builder/dist/index.js',
      },
    ]);
    expect(
      disallowedSources([sourceMap(['node_modules/@azx-pbc/axiom-compiler/dist/index.js'])]),
    ).toEqual([
      {
        marker: '@azx-pbc/axiom-compiler',
        file: 'assets/app.js.map :: node_modules/@azx-pbc/axiom-compiler/dist/index.js',
      },
    ]);

    // The positive control: the two packages a client may ship are admitted.
    expect(
      disallowedSources([
        sourceMap([
          'node_modules/@azx-pbc/axiom-runtime/dist/index.js',
          'node_modules/@azx-pbc/axiom-react/dist/index.js',
        ]),
      ]),
    ).toEqual([]);
  });
});

const STORYBOOK_ASSETS = path.join(ROOT, 'examples/storybook/storybook-static/assets');

/** Markers emitted only when the full schema compiler and closed metaschema are bundled. */
const STORYBOOK_COMPILER_MARKERS = [
  '@azx-pbc/axiom-compiler',
  'UNRESOLVED_MESSAGE_KEY',
  'JSON_INGEST_ERROR',
  'defineDocument',
  'Instance type "',
] as const;

describe('the storybook review surface', () => {
  it('declares no dependency on the schema compiler', () => {
    const manifest = manifestAt('examples/storybook/package.json');
    const declared = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ];
    expect(declared).not.toContain('@azx-pbc/axiom-compiler');
  });

  it('imports neither the compiler nor the builder in any story module', () => {
    const storyFile = /\.stories\.(?:tsx?|jsx?|mjs|cjs)$/u;
    const forbidden = ['@azx-pbc/axiom-compiler', '@azx-pbc/axiom-builder'];
    const stories = sourcesUnder('examples/storybook/src').filter((file) => storyFile.test(file));
    expect(stories.length).toBeGreaterThan(0);

    let edges = 0;
    for (const file of stories) {
      for (const edge of moduleEdges(readFileSync(path.join(ROOT, file), 'utf8'))) {
        edges += 1;
        for (const door of forbidden) {
          expect(
            edge.specifier === door || edge.specifier.startsWith(`${door}/`),
            `${file} imports ${edge.specifier}`,
          ).toBe(false);
        }
      }
    }
    expect(edges).toBeGreaterThan(10);
  });

  it('ships no schema-compiler or metaschema chunk in its built assets', () => {
    const built = existsSync(STORYBOOK_ASSETS);
    if (process.env['AXIOM_REQUIRE_STORYBOOK_ASSETS'] === '1') {
      expect(
        built,
        'storybook-static/assets must exist when AXIOM_REQUIRE_STORYBOOK_ASSETS=1',
      ).toBe(true);
    }
    if (!built) return;

    const jsFiles = readdirSync(STORYBOOK_ASSETS).filter((name) => name.endsWith('.js'));
    expect(jsFiles.length).toBeGreaterThan(0);

    const hits: string[] = [];
    for (const file of jsFiles) {
      const text = readFileSync(path.join(STORYBOOK_ASSETS, file), 'utf8');
      for (const marker of STORYBOOK_COMPILER_MARKERS) {
        if (text.includes(marker)) hits.push(`${file} contains ${marker}`);
      }
    }
    expect(hits, 'compiler or metaschema markers in storybook-static/assets').toEqual([]);
  });

  it('hard-enforces the storybook asset check in browser-storybook right after storybook:build', () => {
    const ci = readWorkflow('.github/workflows/ci.yml');
    const browserStorybook = jobNamed(ci, 'browser-storybook');
    const checkBrowser = jobNamed(ci, 'check-browser');
    const buildStep = browserStorybook.steps.find((step) => step.run === 'pnpm storybook:build');
    const checkStep = browserStorybook.steps.find(
      (step) =>
        step.run ===
        'AXIOM_REQUIRE_STORYBOOK_ASSETS=1 pnpm exec vitest run test/packaging/client-exclusion.test.ts',
    );
    expect(buildStep, 'browser-storybook must build storybook').toBeDefined();
    expect(checkStep, 'browser-storybook must enforce storybook asset exclusion').toBeDefined();
    expect(checkStep?.index).toBe((buildStep?.index ?? -1) + 1);
    expect(checkBrowser.needs).toContain('browser-storybook');
  });
});

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  disallowedSources,
  forbiddenEntries,
  forbiddenSources,
} from '../../tools/verify-client-bundle.js';
import type { BundleSourceMap } from '../../tools/verify-client-bundle.js';
import { ROOT } from './support.js';

/**
 * The client bundle gate refuses the build-time packages.
 *
 * A client ships the compiled artifact, never the compiler or the authoring store. The gate in
 * `tools/verify-client-bundle.ts` is what the examples' `verify-bundle` scripts run against their
 * built bundles; these cases prove the gate itself answers both ways against planted inputs,
 * because the examples' own bundles are only built in their CI lanes. The import boundary that
 * keeps those packages out of the sources is `oxlint.config.ts`, and the manifest edge is
 * `tools/check-layer-manifests.ts`; neither is re-implemented here.
 */

function sourceMap(sources: readonly string[]): BundleSourceMap {
  return { path: 'assets/app.js.map', sources, file: 'app.js', mappings: 'AAAA' };
}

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
});

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig } from 'vitest/config';
import { workspacePackagePattern } from '../../tools/workspace-packages.js';

const require = createRequire(import.meta.url);
const reactNativeWeb = require.resolve('react-native-web');

/**
 * The device lane's test configuration.
 *
 * `react-native` is aliased to `react-native-web`, which is the platform's own implementation of
 * the same API: `tree.tsx`, `fields.tsx` and `App.tsx` are mounted for real, with real `View`,
 * `TextInput`, `Pressable` and `Switch` behaviour, in jsdom. Nothing here stands in for a
 * component this repository owns, and the alias is the only substitution — the platform boundary
 * a jsdom lane cannot otherwise cross.
 *
 * The main workspace suite keeps its own config and does not see this alias, so the pure tests
 * (the projector, report parity, the readiness gate) still import the app without a renderer.
 */

/**
 * The packages this example declares as workspace dependencies, read from its own manifest.
 *
 * The lane inlines every one it can import, for the same reason the root config does: a package
 * reached through this example's `node_modules` symlink and the root's would execute its `dist`
 * twice. A dependency added to the manifest is inlined without an edit here; the root
 * harness-integrity test holds this file to the manifest.
 */
function workspaceDependencyNames(manifestText: string): readonly string[] {
  const parsed: unknown = JSON.parse(manifestText);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('examples/mobile-rn-expo/package.json is not a JSON object');
  }
  const dependencies = (parsed as { readonly dependencies?: unknown }).dependencies;
  if (typeof dependencies !== 'object' || dependencies === null || Array.isArray(dependencies)) {
    throw new Error('examples/mobile-rn-expo/package.json declares no dependencies');
  }
  return Object.entries(dependencies).flatMap(([name, range]) =>
    typeof range === 'string' && range.startsWith('workspace:') ? [name] : [],
  );
}

const workspaceDependencies = workspaceDependencyNames(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
);
const inline = [workspacePackagePattern(workspaceDependencies)];

export default defineConfig({
  resolve: {
    alias: { 'react-native': reactNativeWeb },
  },
  test: {
    environment: 'jsdom',
    // The device lane runs mounted tests in a shared worker: module state, globals and order are
    // the same for every file, so a leak fails here instead of hiding behind isolation.
    isolate: false,
    fileParallelism: false,
    restoreMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
    sequence: {
      shuffle: { files: true, tests: true },
    },
    setupFiles: ['../../test/support/hermetic.setup.ts'],
    // The lane imports the same built package entries the root suite does, and `pnpm test:native`
    // `pretest` builds before this lane runs. A direct run on an unbuilt tree is caught by
    // `test/packaging/dist-freshness.test.ts`, which names the package and the file.
    include: ['native/**/*.test.tsx', 'src/__tests__/*.mount.tsx'],
    // The scale screen mounts 500 scalar controls and 20 painted rows in jsdom: a correctness
    // assertion about what is painted, not a latency budget. Five seconds is too tight when the
    // workspace suite and a build run beside it.
    testTimeout: 30_000,
    server: {
      deps: { inline },
    },
    coverage: {
      provider: 'v8',
      reporter: ['text-summary'],
      reportsDirectory: '../../coverage-native',
      allowExternal: true,
      // Measures the nine React Native UI modules of `@azx-pbc/axiom-native` that import
      // `react-native` or mount inside `LayoutTree` and therefore require this lane's
      // `react-native-web` alias. Pure modules (`copy.ts`, `render/native.ts`) stay measured in
      // the root `vitest.config.ts` lane.
      include: [
        '**/packages/native/dist/{configurator,controls,fields,host,input-chain,theme,render/layout,render/tree,render/viewport}.js',
      ],
      // Floors sit 1.5 points under the live measured baseline on commit c4fcd2c (2026-11-27):
      // 80.02 lines / 89.20 functions / 67.65 branches / 79.33 statements.
      thresholds: {
        lines: 78.5,
        functions: 87.7,
        branches: 66.1,
        statements: 77.8,
      },
    },
  },
});

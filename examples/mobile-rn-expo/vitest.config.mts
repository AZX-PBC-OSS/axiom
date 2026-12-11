import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { assertNativeCoverageModules, deviceNativeIncludes } from '../../tools/native-coverage.js';
import { workspacePackagePattern } from '../../tools/workspace-packages.js';

const require = createRequire(import.meta.url);
const reactNativeWeb = require.resolve('react-native-web');
const safeAreaContext = require.resolve('react-native-safe-area-context/lib/module/index.js');

/**
 * The device lane's test configuration.
 *
 * `react-native` is aliased to `react-native-web`, which is the platform's own implementation of
 * the same API: `tree.tsx`, `fields.tsx` and `App.tsx` are mounted for real, with real `View`,
 * `TextInput`, `Pressable` and `Switch` behaviour, in jsdom. Nothing here stands in for a
 * component this repository owns: the aliases and the extension order below select each
 * package's web build, which is the platform boundary a jsdom lane cannot otherwise cross.
 *
 * `react-native-safe-area-context` ships the browser implementation of each module as a
 * `*.web.js` sibling (the layout Metro picks for the `web` platform) beside a CommonJS build that
 * requires the native module. The lane therefore resolves the package's ESM entry and the `.web`
 * extensions, which is Metro's platform resolution rather than a stand-in for it: the provider,
 * the view and the inset measurement the app mounts are the package's own web code.
 *
 * The main workspace suite keeps its own config and does not see this alias, so the pure tests
 * (the projector, report parity, the readiness gate) still import the app without a renderer.
 */

/**
 * The packages this example declares as workspace dependencies, read from its own manifest.
 *
 * The lane inlines every one it can import, for the same reason the root config does: a package
 * reached through this example's `node_modules` symlink and the root's would execute its `dist`
 * twice. A dependency added to the manifest is inlined without an edit here.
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

const isCoverage = process.argv.some(
  (arg) => arg === '--coverage' || arg.startsWith('--coverage.'),
);
if (isCoverage) {
  assertNativeCoverageModules(path.resolve(import.meta.dirname, '../..'));
}

export default defineConfig({
  resolve: {
    alias: {
      'react-native': reactNativeWeb,
      'react-native-safe-area-context': safeAreaContext,
    },
    // Metro's platform resolution: a module with a `.web.js` sibling is that platform's build of
    // the same file. The plain extensions follow it so every other request resolves as before.
    extensions: [
      '.web.mjs',
      '.web.js',
      '.web.mts',
      '.web.ts',
      '.web.jsx',
      '.web.tsx',
      '.mjs',
      '.js',
      '.mts',
      '.ts',
      '.jsx',
      '.tsx',
      '.json',
    ],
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
      // Measures the eighteen `@azx-pbc/axiom-native` modules executed in the mounted device lane:
      // the React Native UI modules that require this lane's `react-native-web` alias, plus their
      // mounted-only internal helpers (`capture.js`, `display.js`). Pure modules (`copy.ts`,
      // `timeslot.ts`, `render/native.ts`) stay measured in the root `vitest.config.ts` lane.
      // The module set is `tools/native-coverage.ts`, which the root lane's exclusion list reads
      // too, so the two lanes cannot drift apart.
      include: [...deviceNativeIncludes()],
      // Floors sit 1.5 points under the live measured baseline on this tree (built from 10fe327,
      // measured 2026-12-07): 93.70 lines / 95.88 functions / 85.14 branches / 92.50 statements.
      thresholds: {
        lines: 92.2,
        functions: 94.4,
        branches: 83.6,
        statements: 91.0,
      },
    },
  },
});

import { defineConfig } from 'vitest/config';
import { workspacePackages, workspacePackagePattern } from './tools/workspace-packages.js';

// The packages under `packages/*`, read from the workspace manifest rather than restated here.
// A package added there is covered without an edit to this file, so a package cannot be
// double-instrumented or left un-instrumented by a hand list that missed one.
const workspace = workspacePackages(import.meta.dirname);
const publishedPackages = workspace.filter((entry) => entry.directory.startsWith('packages/'));
if (publishedPackages.length === 0) {
  throw new Error('the workspace manifest names no package under packages/*');
}

/**
 * One regex that matches every workspace package name as a module id segment.
 *
 * Examples are workspace packages too: the root suite imports `@azx-pbc/example-shared` through
 * the same symlinks, so they are inlined by the same rule. An entry that matches no import is
 * inert, so the wider list cannot change how an unimported package is processed.
 */
const inline = [workspacePackagePattern(workspace.map((entry) => entry.name))];

/** The emitted modules V8 instruments, one glob per package source directory. */
const coverageInclude = publishedPackages.map((entry) => `${entry.directory}/dist/**/*.js`);

// Sharded coverage runs write partial Vitest blobs combined later by `--merge-reports`.
// Coverage floors apply to complete runs (unsharded or merged), never to an individual shard.
const isSharded = process.argv.some((arg) => arg === '--shard' || arg.startsWith('--shard='));

// Workspace packages resolve through their package.json `exports` against the
// build output that `pretest` refreshes, so tests import the same entry points
// a consumer does. There are no source aliases to drift from package manifests.
export default defineConfig({
  test: {
    // Worker threads share the Node process instead of spawning one OS child process per test file
    // (`forks`), cutting suite import/startup overhead by ~40% while preserving full realm identity
    // (unlike `vmThreads`, where cross-realm `Object.prototype` breaks strict prototype checks).
    pool: 'threads',
    environment: 'node',
    restoreMocks: true,
    // A hang guard, not a latency claim. Several suites here render a whole app, spawn a Node
    // child, or fold tens of thousands of rows; on a shared runner those are seconds of real
    // work, and the five-second default would fail the gate for the runner's sake rather than the
    // code's. Performance claims live in `test/performance/**` under their own serial lane and in
    // the explicit CPU-time guards beside the code they measure; a case that hangs still fails.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // `restoreMocks` only covers spies. A `vi.stubGlobal` or `vi.stubEnv` a case forgets is a
    // leak the next case inherits; these two undo both after every case, so the leak fails
    // loudly in the case that caused it instead of travelling into a later file.
    unstubGlobals: true,
    unstubEnvs: true,
    // Order is not a fixture. Cases run in a random order and the reporter prints the seed, so a
    // case that depends on what ran before it is reproducible and fixable. Files keep their
    // order here because Vitest starts long files first only when they are not shuffled, and the
    // no-isolation lane is where file order is tested.
    sequence: {
      shuffle: { files: false, tests: true },
    },
    // `pretest` builds, so the ordinary path never tests a stale `dist`. A direct `vitest` on a
    // tree that was not built is caught by `test/packaging/dist-freshness.test.ts`, which names
    // the package and the file. It is a check, not a global abort: one unbuilt package must not
    // stop thirteen thousand unrelated cases from reporting.
    // The device components are mounted against React Native's own web implementation, which
    // needs a module alias and a jsdom environment; that lane owns its configuration
    // (`examples/mobile-rn-expo/vitest.config.mts`) and `pnpm test` runs it after this one.
    exclude: [
      '**/node_modules/**',
      // A scratch tree is never a suite. The packed-consumer and integration-guide proofs install
      // one under the Web example per run and remove it in `afterAll`; a killed run leaves a whole
      // dependency tree behind, and discovery must not walk into it. Coverage, mutation and
      // browser-run output are the same case, and `dist` is named because this list replaces
      // Vitest's defaults rather than extending them.
      '**/dist/**',
      '**/coverage/**',
      '**/coverage-*/**',
      '**/.harness-*/**',
      '**/.ladder-*/**',
      '**/.optional-peers-*/**',
      '**/reports/**',
      '**/test-results/**',
      '**/playwright-report/**',
      '**/.packed-consumer-*/**',
      '**/.integration-docs-*/**',
      '**/.adopter-*/**',
      'examples/mobile-rn-expo/native/**/*.test.tsx',
      // The browser journeys are Playwright's; the root suite must not try to run them. Vitest
      // collects every `*.spec.ts` by default, and a Playwright spec imported under it fails
      // with "Playwright Test did not expect test() to be called here" before any case runs. The
      // packed lane's spec is driven by `pnpm e2e:packed` against an installed consumer.
      'examples/*/e2e/**/*.spec.ts',
      'test/packed-e2e/**/*.spec.ts',
      // The persona acceptance lane is its own Playwright configuration and its own
      // `pnpm personas` command: it starts two servers over built `dist`, which the unit lane
      // must never do.
      'test/personas/**/*.spec.ts',
      // Performance smoke suites run serially in `vitest.performance.config.ts` rather than beside
      // parallel workers: `cliff.smoke.test.ts` asserts CPU/wall-clock timings and process-wide
      // `maxRSS` ceilings, `memory.smoke.test.ts` asserts process-wide `maxRSS` ceilings, and
      // `offline.smoke.test.ts`, `keystroke.smoke.test.ts`, and `compile-share.smoke.test.ts`
      // assert timing/share ceilings. `pnpm perf` runs `cliff.smoke.test.ts` and `pnpm perf:all`
      // runs all five. Discovery must not collect them here, where core and memory contention
      // would skew timings and process RSS readings.
      'test/performance/**/*.smoke.test.ts',
    ],
    // The workspace resolves one package through several symlinks (`node_modules/@azx-pbc/…`
    // and `packages/react/node_modules/@azx-pbc/…`). Node keeps the link path it was handed, so
    // the same `dist` module is executed under two URLs; remapped coverage then reports every
    // function twice, once as a zero-hit duplicate. Inlining the packages makes Vite resolve
    // each to its real path, so one module is one script. The entry points and files executed
    // are still the packed ones. The list above is derived from the workspace manifest, so a new
    // package is inlined before it can double-instrument.
    server: {
      deps: {
        inline,
      },
    },
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'lcov'],
      reportsDirectory: 'coverage',
      // The suite exercises the built `dist` entry points a consumer imports, not the
      // sources. V8 therefore records the emitted JavaScript, and the build's source maps
      // remap it back to `packages/*/src`; the report is over hand-written sources, so no
      // `dist` file ever appears in it. `include` must name the executed files or the
      // provider drops them before the remap and reports every source as uncovered. It is
      // derived above from the same workspace package list as the inline list, so every
      // `packages/*/src` tree the suite can execute is remapped into the report.
      include: coverageInclude,
      exclude: [
        '**/node_modules/**',
        'packages/*/dist/**/*.d.ts',
        'packages/*/dist/**/*.map',
        // Generated tables are emitted from the metaschema by `pnpm metaschema:gen`;
        // they are data with no hand-written behaviour to regress.
        'packages/*/dist/**/*.generated.js',
        // Native UI modules and their internal helpers execute in the mounted device lane owned
        // by `examples/mobile-rn-expo/vitest.config.mts`, where `react-native` resolves through
        // `react-native-web`. `pnpm coverage` runs that native pass right after this one with
        // dedicated thresholds over these eleven modules, while the pure native modules
        // (`copy.js`, `timeslot.js`, `render/native.js`) remain measured here. `capture.js` and
        // `display.js` are internal helpers reached only through mounted components, so they are
        // measured in the device lane rather than this one.
        'packages/native/dist/capture.js',
        'packages/native/dist/configurator.js',
        'packages/native/dist/controls.js',
        'packages/native/dist/display.js',
        'packages/native/dist/fields.js',
        'packages/native/dist/host.js',
        'packages/native/dist/input-chain.js',
        'packages/native/dist/theme.js',
        'packages/native/dist/render/layout.js',
        'packages/native/dist/render/tree.js',
        'packages/native/dist/render/viewport.js',
      ],
      // Floors sit at least 1.5 points under the baseline measured on the 0.0.1 release tree
      // (2026-11-27), never lowered where an earlier floor was already tighter:
      //   global:   90.00 lines / 94.31 functions / 80.85 branches / 87.27 statements
      //   runtime:  93.63 lines / 98.08 functions / 85.15 branches (prior tighter floor retained)
      //   compiler: 85.25 lines / 89.36 functions / 76.30 branches
      //   builder:  93.33 lines / 96.71 functions / 84.61 branches
      ...(isSharded
        ? {}
        : {
            thresholds: {
              lines: 88.5,
              functions: 92.8,
              branches: 80.3,
              statements: 85.8,
              'packages/runtime/src/**': {
                lines: 93,
                functions: 97,
                branches: 84,
              },
              'packages/compiler/src/**': {
                lines: 83.7,
                functions: 87.8,
                branches: 74.8,
              },
              'packages/builder/src/**': {
                lines: 91.8,
                functions: 95.2,
                branches: 83.1,
              },
            },
          }),
    },
  },
});

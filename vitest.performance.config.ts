import { defineConfig } from 'vitest/config';
import { workspacePackages, workspacePackagePattern } from './tools/workspace-packages.js';

/**
 * The scale-cliff lane: one worker, one file at a time, no instrumentation.
 *
 * `*.smoke.test.ts` asserts the order-of-magnitude ceilings and the keystroke distribution, and
 * every one of them is a wall clock. Running them in the default suite would put them beside a
 * parallel worker's build, where the measurement says more about the runner than about the code.
 * Here there is no file concurrency, which is the only condition under which a cliff can be told
 * apart from a runner that got slower. `pnpm perf` runs `cliff.smoke.test.ts` as a manual serial
 * cliff lane under this configuration, and `pnpm perf:all` runs all five `*.smoke.test.ts` files
 * under this configuration; the default suite excludes the same glob.
 *
 * The workspace inlining is the same rule `vitest.config.ts` applies, so a package that resolves
 * through two symlinks is still one module and not two instrumented copies.
 */
const workspace = workspacePackages(import.meta.dirname);
const inline = [workspacePackagePattern(workspace.map((entry) => entry.name))];

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/performance/**/*.smoke.test.ts'],
    // One file at a time in one worker: a cliff measured beside another lane's build is a
    // measurement of the runner. `fileParallelism: false` also pins `maxWorkers` to 1; the
    // explicit value keeps the intent legible if either option moves.
    fileParallelism: false,
    maxWorkers: 1,
    sequence: { concurrent: false },
    // No instrumentation. The v8 provider wraps every inner loop a cliff times, which is the
    // difference between `pnpm perf` and the 1,064 ms coverage reading this lane exists to stop
    // reporting. `--coverage` is not passed by `pnpm perf`; this keeps a stray invocation honest.
    coverage: { enabled: false },
    // Compiling 500/300, evaluating 100,000 rows and building 500,001 hostile rows are each
    // seconds under a loaded runner. The timeout is a hang guard, not a performance claim.
    testTimeout: 300_000,
    hookTimeout: 300_000,
    server: {
      deps: {
        inline,
      },
    },
  },
});

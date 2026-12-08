import { defineConfig } from 'vitest/config';
import { workspacePackages, workspacePackagePattern } from './tools/workspace-packages.js';

/**
 * The performance smoke lane: one worker, one file at a time, no instrumentation.
 *
 * `cliff.smoke.test.ts` asserts CPU/wall-clock timings and process-wide `maxRSS` ceilings,
 * `memory.smoke.test.ts` asserts process-wide `maxRSS` ceilings, and `offline.smoke.test.ts`,
 * `keystroke.smoke.test.ts`, and `compile-share.smoke.test.ts` assert timing/share ceilings.
 * Running them in the default suite would put them beside parallel workers, where core and memory
 * contention skew timings and process RSS readings. Here there is no file concurrency, so each
 * measurement reflects the code rather than the runner. `pnpm perf` runs `cliff.smoke.test.ts`
 * and `pnpm perf:all` runs all five `*.smoke.test.ts` files under this configuration; the default
 * suite excludes the same glob.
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

import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.js';

/**
 * The hermeticity proof, not a speed knob.
 *
 * The ordinary suite runs each file in its own isolated environment, which is the safe default
 * but also hides a test that leaks module state, a prototype edit, an environment variable, a
 * listener or a cache. This lane runs the same files without isolation and in a random order,
 * over a bounded worker pool. Every worker shares module state across the files it runs, so a
 * leak is visible there; separate workers cannot share state at all.
 *
 * The reporter prints the shuffle seed, and `--sequence.seed` replays it. A single-worker soak
 * is available when a complete one-process pass is wanted: add `--no-file-parallelism` on the
 * command line. The default pool keeps the lane fast enough to run on every change.
 *
 * This config is deliberately not the default. Isolation stays on the everyday path until this
 * lane is green on a quiet tree; only then can the suite claim to be hermetic.
 */
export default mergeConfig(
  base,
  defineConfig({
    test: {
      isolate: false,
      maxWorkers: '75%',
      // Files as well as cases, because a shared worker makes file order observable.
      sequence: {
        shuffle: { files: true, tests: true },
      },
      setupFiles: ['./test/support/hermetic.setup.ts'],
    },
  }),
);

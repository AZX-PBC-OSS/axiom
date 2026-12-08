import { afterEach, vi } from 'vitest';

/**
 * The no-isolation lane's shared-worker contract.
 *
 * With `isolate: false`, each worker shares one module registry across the files it runs so a
 * module-state leak, a stale cache, a prototype edit, an environment variable or a stray listener
 * fails here rather than hiding behind per-file isolation. Calling `vi.resetModules()` between
 * files would erase that shared registry and hide cross-file module leaks, so this setup file
 * deliberately leaves the module registry intact.
 *
 * Files that register module mocks (`vi.mock`) must remove them explicitly in `afterAll` with
 * `vi.doUnmock`.
 */

// Vitest's `unstubGlobals` and `unstubEnvs` run in `beforeEach` of the next test, not after the
// final test of a file. In a shared worker (`isolate: false`), a stub left by the final case in
// one file stays active while Vitest collects the next file (for example, `AbortController`
// stubbed to `undefined` breaks `it(...)` registration). Restoring both in `afterEach` ensures
// every case leaves globals and env clean before the next file is collected.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

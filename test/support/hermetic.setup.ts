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
 * `vi.doUnmock`, enforced by `test/packaging/harness-integrity.test.ts`.
 */
export {};

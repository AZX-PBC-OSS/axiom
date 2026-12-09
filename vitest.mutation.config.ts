import path from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * The suite mutation testing runs, deliberately forked from `vitest.config.ts`.
 *
 * The ordinary suite imports the built package entries a consumer does, and its config comment
 * says why. Mutation instruments source, so this config must resolve the package names to
 * `src`: without that fork the tests execute `dist` and every mutant survives untouched. The
 * fork is mutation-only on purpose; `pnpm test` keeps the packed-entry contract.
 *
 * Coverage-based test selection runs only the tests that reached a mutated statement, so a
 * broad include is affordable per mutant but expensive once in the dry run. The suites below
 * are the unit-level ones that exercise `packages/runtime/src/{eval,expr}`; process-boundary
 * lanes (CLI, packed tarballs, Hermes, browser bundles, the scale run) are excluded because
 * their cost per mutant is seconds and their reach into these pure modules is nil.
 */

const root = import.meta.dirname;

const runtime = (entry: string): string => path.join(root, 'packages/runtime/src', entry);
const compiler = (entry: string): string => path.join(root, 'packages/compiler/src', entry);

export default defineConfig({
  resolve: {
    alias: [
      // A handful of suites import `../../dist/...` directly, to read measurement hooks or to
      // freeze a built artifact. Under source resolution that is a *second* module instance:
      // the runtime calls `src`, the test reads `dist`, and every counter reads zero. Rewriting
      // the relative form to the sibling `src` file keeps one instance, so those suites remain
      // meaningful instead of being excluded. Anchored to relative specifiers so a dependency's
      // own `dist` is never rewritten.
      {
        find: /^(\.\.?\/.*?)\/dist\/(.+)\.js$/,
        replacement: '$1/src/$2.ts',
      },
      // The public subpaths in `packages/runtime/package.json`. A missing alias would silently
      // run `dist` for that subtree; `test/packaging/mutation-alias.test.ts` fails when a new
      // export has no alias here, so the list cannot drift.
      {
        find: /^@azx-pbc\/axiom-runtime\/messages\/categories$/,
        replacement: runtime('expr/plural-categories.ts'),
      },
      { find: /^@azx-pbc\/axiom-runtime\/messages$/, replacement: runtime('expr/messages.ts') },
      { find: /^@azx-pbc\/axiom-runtime\/docs$/, replacement: runtime('expr/builtin-docs.ts') },
      { find: /^@azx-pbc\/axiom-runtime\/evaluate$/, replacement: runtime('evaluate.ts') },
      { find: /^@azx-pbc\/axiom-runtime\/describe$/, replacement: runtime('describe/index.ts') },
      { find: /^@azx-pbc\/axiom-runtime\/testing$/, replacement: runtime('testing.ts') },
      { find: /^@azx-pbc\/axiom-runtime\/lookup$/, replacement: runtime('lookup/index.ts') },
      { find: /^@azx-pbc\/axiom-runtime\/cache$/, replacement: runtime('cache/index.ts') },
      { find: /^@azx-pbc\/axiom-runtime$/, replacement: runtime('index.ts') },
      { find: /^@azx-pbc\/axiom-compiler$/, replacement: compiler('index.ts') },
    ],
  },
  test: {
    environment: 'node',
    restoreMocks: true,
    // A dry run starts one Vitest process per Stryker worker; ordinary cases can lose the 5s
    // default to scheduling noise on a loaded machine. The mutation lane is not a latency gate,
    // so a longer ceiling keeps noise from failing the dry run. The two deliberate budget cases
    // are filtered below because instrumentation, not scheduling, makes them expensive.
    testTimeout: 20_000,
    // Cases that exist to prove an operation *budget*: one drives a pathological regex through
    // the bounded matcher, another an aggregate predicate past the cost ceiling, and a third a
    // 100,000-row audit against its decision ceiling. Per-test coverage instrumentation wraps
    // their inner loops, so they take tens of seconds in the dry run instead of milliseconds —
    // and would cost that per mutant. They assert a bound, not an operator, so the mutation lane
    // runs every other case and leaves these to `pnpm test`. A renamed case stops matching and
    // fails the dry run loudly rather than weakening the lane.
    testNamePattern:
      /^(?!.*(?:refuses a legal pattern whose work exceeds the matcher budget|refuses an evaluation whose predicate costs more than the rows allow|admits the measured 100,000-row, two-rule audit and reports its decision count))/u,
    // Vitest 5 caches transformed modules on disk and reuses them across processes
    // (`fsModuleCache`, default true). A mutation run starts a runner per mutant in the same
    // sandbox tree, so a cache hit can execute the previous transform. Off is the correct
    // setting; it does not by itself fix the false survivors documented in
    // `docs/architecture/mutation-testing.md`.
    fsModuleCache: false,
    include: [
      'packages/runtime/src/__tests__/**/*.test.ts',
      'test/runtime/**/*.test.ts',
      // `example-expression` is exported by the runtime and its real suite is the documentation
      // corpus: these cases evaluate every published example through the public entry, which is
      // the door a mutant in that module must pass. In-process, no CLI spawn.
      'test/extract-doc-examples.test.ts',
      // The self-check's one case; see `tools/mutation-selfcheck.ts`.
      'test/mutation/sentinel.test.ts',
    ],
    exclude: [
      '**/node_modules/**',
      // A throughput suite: one case derives twelve item rules over thirty thousand rows and
      // sets its own 60s ceiling. Its claims are asymptotic, not operator-level, and running it
      // once per mutant would dominate the lane's cost without judging a mutant in `expr`.
      'packages/runtime/src/__tests__/scale.test.ts',
    ],
    // `vitest run` defaults to watching nothing, but Stryker passes no `--run`; pinning it here
    // keeps a bare `vitest --config vitest.mutation.config.ts` from hanging on a watcher.
    watch: false,
  },
});

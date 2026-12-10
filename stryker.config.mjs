import os from 'node:os';

/**
 * Mutation testing: a line that runs is not a line that is checked.
 *
 * A surviving mutant here is a test that executed and did not notice a changed operator,
 * branch or boundary. The configured set now carries a `thresholds.break`, because the scope
 * below was measured rather than guessed.
 *
 * The scope is bounded on purpose. The full `eval/**` plus `expr/**` set is 24,672 mutants, and
 * its dry run currently stops on a pre-existing suite failure (`canonicalizeRestricted` refuses
 * a report's non-enumerable `readiness` accessor), so a score over that set is not reproducible
 * here and a threshold over it would be fiction. These three hand-written expression modules
 * have dedicated suites, a clean per-test attribution and a measured score of 95.97 (143 killed,
 * 5 survived, 1 no-coverage of 149) measured on the 0.0.1 release tree (2026-11-27):
 *
 *   packages/runtime/src/expr/direction.ts          90.91 total / 95.24 covered
 *   packages/runtime/src/expr/logic.ts              97.14 total / 97.14 covered
 *   packages/runtime/src/expr/decimal-precision.ts  95.45 total / 95.45 covered
 *
 * The survivors are real gaps (an untested precision cache eviction guard, a default-path wording,
 * a list filter) or an equivalent guard in `direction.ts`; the known covered-but-surviving runner
 * defect (stryker-js#6210) was reproduced as the equivalent `script !== undefined &&` mutant,
 * not as a false survivor for a test that kills it. The gate is therefore able to fail: one new
 * survivor is 0.67 points over 149 mutants (142/149 = 95.30) and crosses the 95.9 break.
 *
 * `pnpm mutation` runs this set. Widen it while working with
 * `pnpm exec stryker run --mutate <glob> --testFiles <suites>`; `--dryRunOnly` reports the
 * mutant count without running tests. The wider evaluator scope waits for the suite failure to
 * be repaired and a full dry run to complete.
 */
export default {
  testRunner: 'vitest',
  // pnpm's symlinked layout defeats Stryker's plugin auto-discovery.
  plugins: ['@stryker-mutator/vitest-runner'],
  // Deliberately a path that does not exist. Stryker's tsconfig preprocessor rewrites the
  // referenced config with a TypeScript 5 API that TypeScript 7 removed (stryker-js#6111);
  // a missing file makes the preprocessor a no-op, and the Vitest transform needs no rewrite.
  tsconfigFile: 'stryker-absent-tsconfig.json',
  vitest: { configFile: 'vitest.mutation.config.ts', related: false },
  // Hand-written behaviour only. `*.generated.ts` tables are emitted by
  // `pnpm metaschema:gen`; mutating data proves nothing about a test.
  mutate: [
    'packages/runtime/src/expr/direction.ts',
    'packages/runtime/src/expr/logic.ts',
    'packages/runtime/src/expr/decimal-precision.ts',
  ],
  // The dedicated suite for each mutated module. Narrowing the test files is what lets the dry
  // run finish and per-test coverage attribute a kill to the test that made it; without it the
  // lane drags in a suite that is currently red for an unrelated reason.
  testFiles: [
    'packages/runtime/src/__tests__/direction.test.ts',
    'packages/runtime/src/__tests__/logic.test.ts',
    'packages/runtime/src/__tests__/decimal-working-precision.test.ts',
    'packages/runtime/src/__tests__/decimal-no-echo.test.ts',
  ],
  // The measured score is the floor, not a softened one: 95.9 is the tree's 95.97 rounded down,
  // so a single new survivor (0.67 points over 149 mutants) fails the lane. `high`/`low` are set
  // around the same line so the report's colour does not claim a different contract than the
  // exit code.
  thresholds: { high: 96, low: 96, break: 95.9 },
  reporters: ['clear-text', 'progress', 'json', 'html'],
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  htmlReporter: { fileName: 'reports/mutation/index.html' },
  // The incremental report lets a contributor re-run only what changed. Delete
  // `reports/mutation/stryker-incremental.json` for a clean score.
  incremental: true,
  incrementalFile: 'reports/mutation/stryker-incremental.json',
  tempDirName: 'node_modules/.stryker-tmp',
  // Static mutants are mutations of module-level values (`const MAX_… = 254`, a frozen table).
  // Stryker must reload the module and re-run a whole test file for each, and measured here they
  // are 28% of the mutants but 99% of the running time. This lane reports behaviour reachable
  // through a function call; the constants they touch are asserted by the ordinary suite, and a
  // separate static-only pass is the honest way to spend that cost when it is wanted.
  ignoreStatic: true,
  // A mutant that hangs is a defective mutant, not a slow test. The whole lane's dry run is
  // about 60–70s at eight workers; 30s sits above the lane's own 20s `testTimeout`, so a test
  // that reports its own timeout fails the mutant as a kill rather than being misreported here.
  timeoutMS: 30_000,
  // Eight, not every core: each worker starts its own Vitest process pool, and a wider dry run
  // starves the remaining long cases past their own ceilings on this 16-core machine. Eight keeps
  // the machine responsive while filling the performance cores.
  concurrency: Math.max(1, Math.min(8, os.availableParallelism() - 1)),
  ignorePatterns: [
    'coverage',
    'coverage-*',
    'reports',
    'test-results',
    'playwright-report',
    '.git',
    '.shipwright',
    'references',
    'examples/*/dist',
    'packages/*/dist',
    // Test artefacts written while a run is in flight: Stryker copies the tree before the tests
    // start, and a scratch directory that is being rewritten or removed makes that copy race.
    '.ladder-*',
    '.packed-consumer-*',
    'examples/*/.packed-consumer-*',
    '.optional-peers-*',
    'examples/*/test-results',
    'examples/*/playwright-report',
    '**/test-results',
    '**/playwright-report',
    // See the `tsconfigFile` note above: keeping tsconfigs out of the sandbox keeps the
    // preprocessor inert.
    'tsconfig.json',
    'tsconfig.*.json',
  ],
};

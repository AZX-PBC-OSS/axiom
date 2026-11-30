# Mutation testing

Line coverage shows that a statement ran; mutation testing modifies one operator or branch at a time and checks whether your tests catch the bug. A surviving mutant flags a behavior change that passed the test suite undetected.

The mutation lane enforces a measured `thresholds.break` of **95.9** (measured at 95.97 on the 0.0.1 release tree, 2026-11-27, break 95.9). Because this scope contains 149 mutants, a single new survivor (0.67 points) fails the gate.

```sh
pnpm mutation                                               # sentinel self-check, then configured modules
pnpm mutation:dry                                           # count mutants without running them
pnpm mutation --mutate packages/runtime/src/expr/logic.ts   # mutate one file locally
```

`premutation` always runs `mutation:selfcheck` first against `test/mutation/sentinel.ts`, confirming that a single arithmetic mutant is killed. If the runner cannot detect that known mutation, the score is invalid and the run stops immediately.

## Scope and deferred areas

Currently mutated modules (paired with dedicated `testFiles`):

- `packages/runtime/src/expr/direction.ts` (90.91 total / 95.24 covered)
- `packages/runtime/src/expr/logic.ts` (97.14 / 97.14)
- `packages/runtime/src/expr/decimal-precision.ts` (95.45 / 95.45)

Across these three files: 149 mutants total, 143 killed, 5 survived, and 1 no-coverage (**95.97 total / 96.62 covered**), establishing the enforced `thresholds.break` (95.9). Module-level static mutants are excluded via `ignoreStatic` because they represent 28% of mutants and 99% of runtime (requiring full module reloads per mutant) while already being checked directly by unit tests.

Deferred scopes:

- **Full `packages/runtime/src/expr/**` and `eval/**` (24,672 mutants):** Not yet triaged with a clean dry run and survivor attribution pass, so no threshold is configured over it yet.
- **`packages/compiler/src/compile/**`:** Tests drive compilation across broader fixtures where each mutant costs seconds instead of milliseconds. Planned after expanding runtime coverage.
- **Scale and budget suites (`scale.test.ts` and operation-budget tests):** Coverage instrumentation slows inner loops dramatically, and these tests assert structural bounds rather than branch operators (they continue running under `pnpm test`).
- **Hermes, packed-tarball, browser, and CLI suites:** Slow per-mutant execution with minimal added branch reach into pure runtime modules.

## Separate Vitest configuration

`vitest.mutation.config.ts` intentionally forks `vitest.config.ts`. Standard tests import packages through their built `dist` `exports` maps to match consumer behavior. Because Stryker instruments `src` files directly, the mutation config aliases package specifiers (and internal `.../dist/...js` measurement imports) to `src` and disables `fsModuleCache` so Vitest 5 does not reuse stale transforms across worker processes.

## Triaging surviving mutants

A surviving mutant requires a new test when it represents an observable behavior change through a public entry point (such as a flipped comparison, dropped branch, or shifted boundary). It does not indicate a missing test when:

- **The guard is redundant:** A private helper re-checks an invariant already enforced by its sole caller, or filters elements already excluded earlier.
- **The output is identical:** For example, `0n.toString()` equals `'0'`, an empty list sums to `'0'` through the loop, or a cache hit affects only execution speed.
- **Only non-contract diagnostic wording changed:** Default `path = ''` literals or unasserted error text variations.

Add a `// Stryker disable next-line <Mutator>` comment with a one-line explanation only for genuinely equivalent mutants.

Previously triaged equivalent mutants recorded for reference:

- `monthsBetween` (`if (months !== 0)`): `from` is always earlier than `to`, so within one month `to.day >= from.day` always holds.
- `sum` empty-list early return: the main loop already produces `'0'` for empty numeric lists.
- `sum` final `filter`: earlier loops return immediately on undetermined elements, so nothing remains to filter.
- Plural-rule cache hit: affects latency only, returning the same rule.
- `catalogueLocales` sort and empty-set early return: order is unobservable (single-locale fallback only reads length 1) and empty sets already fall through to `no_catalogue`.
- `moneyAmountText` defensive guards: its sole caller supplies validated `MoneyValue` instances from `toMoneyValue`.
- `assertCivilDate` month guard: `daysInMonth(year, month)` returns `0` for invalid months, so the day guard on the next line rejects the exact same inputs.

## Runner caveats

`@stryker-mutator/vitest-runner` 10.1.1 with Vitest 5.1.1 has known cases where a mutant killed by a test can be misreported as surviving. We verified the bounded scope directly:

```sh
# Reported survivor at direction.ts:82 is `script !== undefined &&` -> `true`.
# Equivalent mutant: an undefined script fails /^[a-z]{4}$/ regardless.
# Replacing the full condition is killed by tests:
#   if (script !== undefined && /^[a-z]{4}$/u.test(script))  ->  if (true)
pnpm exec vitest run --config vitest.mutation.config.ts packages/runtime/src/__tests__/direction.test.ts
# 9 failed | 15 passed
```

In this bounded scope, the `direction.ts` survivor is genuinely equivalent, while survivors in `logic.ts` and `decimal-precision.ts` correspond to real untested branches (cache eviction, an undetermined guard, and a default path). Before widening the mutation scope or raising `thresholds.break`, run a full dry run and spot-check survivor attribution. The sentinel self-check guards against complete runner misattribution (zero kills).

## Dependencies

`@stryker-mutator/core` and `@stryker-mutator/vitest-runner` are pinned root devDependencies (Apache-2.0), providing mutation switching, per-test coverage filtering, and incremental reporting without custom tooling.

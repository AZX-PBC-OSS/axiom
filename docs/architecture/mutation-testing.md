# Mutation testing: does a passing test notice a wrong program?

Line coverage says a statement executed. Mutation testing changes one operator or branch at a
time and asks whether the suite fails. A surviving mutant here is a test that ran and did not
notice. The lane carries a `thresholds.break` measured on the scope below (95.97 measured on the
0.0.1 release tree, 2026-11-27, break 95.9). It is not a coverage gate, and the number is the measured tree
rather than a target: one new survivor over 149 mutants (0.67 points) fails the run.

```sh
pnpm mutation            # self-check, then the configured modules
pnpm mutation:dry        # mutant count and dry run, no mutant execution
pnpm mutation --mutate packages/runtime/src/expr/logic.ts   # one bounded-scope file while working
```

`premutation` runs `mutation:selfcheck` first. It mutates `test/mutation/sentinel.ts`, whose one
arithmetic mutant must be reported killed. A runner that cannot kill that cannot be trusted to
call a survivor in the evaluator a test gap, and its score is fiction.

## Scope, and what is deferred

Mutated, with the dedicated suite named as `testFiles`:

- `packages/runtime/src/expr/direction.ts` (90.91 total / 95.24 covered);
- `packages/runtime/src/expr/logic.ts` (97.14 / 97.14);
- `packages/runtime/src/expr/decimal-precision.ts` (95.45 / 95.45).

That is 149 mutants, 143 killed, 5 survived and 1 no-coverage: **95.97 total / 96.62 covered**,
which is the measured `thresholds.break` (95.9). Static mutants (module-level constants) are
excluded with `ignoreStatic`: measured at 28% of the mutants and 99% of the running time, because
each needs a module reload and a whole test file re-run. Their constants are asserted by the
ordinary suite, and a static-only pass is the honest way to spend that cost when it is wanted.

Deferred, with the reason:

- The wider `packages/runtime/src/expr/**` and `eval/**` scope — 24,672 mutants. Its dry run
  currently stops on a pre-existing suite failure (`canonicalizeRestricted` refuses the
  non-enumerable `readiness` accessor on a sealed report), so a score over it is not reproducible
  here and a threshold over it would be fiction. Repair that failure, complete the dry run, and
  widen the scope together with the measured score.
- `packages/compiler/src/compile/**` — its suites drive the compiler through process boundaries,
  so a mutant costs seconds rather than milliseconds. It is the next area once this one has a
  baseline.
- The throughput suite (`scale.test.ts`) and the two deliberate operation-budget cases — per-test
  coverage instrumentation wraps their inner loops, so they take tens of seconds in a dry run.
  They assert a bound, not an operator, and `pnpm test` still runs them.
- The Hermes, packed-tarball, browser and CLI lanes — their reach into a pure module is nil and
  their cost per mutant is seconds.

## The configuration fork

`vitest.mutation.config.ts` is deliberately a fork of `vitest.config.ts`. The ordinary suite
imports each package through its `exports` map against built `dist`; that is the consumer
contract and `pnpm test` keeps it. Mutation instruments source, so the fork aliases the package
names to `src` — without it the tests execute `dist` and every mutant survives untouched. It also
rewrites relative `…/dist/…js` imports to the sibling `src` file, because a handful of suites read
measurement hooks there and two module instances make every counter read zero. `fsModuleCache` is
off: Vitest 5 otherwise reuses a transform across runner processes.

## What counts as a survivor worth a test

A survivor is a test gap when the mutation is a real behavioural change reachable through a public
door: a flipped comparison, a dropped branch, a moved boundary. It is not a gap when:

- **the guard is dead** — a private formatter re-checks a value its only caller already validated,
  or a filter runs after an early return has removed every element it would reject;
- **the result is the same** — `0n.toString()` is `'0'`, an empty list sums to `'0'` through the
  general fold, or a cache hit only changes how long the same answer takes;
- **the mutation is a message wording** — diagnostic text is a contract where a test asserts it,
  and `StringLiteral` mutations of default `path = ''` arguments only move a path no caller reads.

Record the argument beside the code with a one-line `// Stryker disable next-line <Mutator>` only
when the mutant is genuinely equivalent; a disable without that sentence is a hole.

The first triage found these equivalent, and they are recorded here rather than silenced in code:

- `monthsBetween`'s `if (months !== 0)`: `from` is always the earlier date, so within one month
  `to.day >= from.day` and the guard cannot change the answer. The whole condition is redundant
  with the comparison it guards.
- `sum`'s empty-list early return: the general fold already sums no values to `'0'`.
- `sum`'s final `filter`: the loops above have returned for every undetermined entry, so it
  removes nothing.
- The plural-rule cache hit: it returns the same resolved rule; only the time changes.
- `catalogueLocales`' sort and its empty-set early return: order is not observable (a sole
  locale is the only order-sensitive read, and it has length one), and an empty set reaches
  `no_catalogue` through the fallback too.
- `moneyAmountText`'s guards: its only caller passes a `MoneyValue` that `toMoneyValue` already
  validated, so the private second check cannot fire.
- `assertCivilDate`'s month guard: `daysInMonth(year, month)` is `0` for an invalid month, so the
  day guard on the next line refuses exactly the same inputs; only the wording differs.

## Known blocker in this environment

`@stryker-mutator/vitest-runner` 10.1.1 under Vitest 5.1.1 has been reported to attribute a
survivor to code a test kills. The form observed in this tree was checked against the bounded
scope above:

```sh
# The reported survivor at direction.ts:82 is `script !== undefined &&` -> `true`.
# That mutant is equivalent: an undefined script fails /^[a-z]{4}$/ either way.
# The whole-condition replacement is the one a test kills:
#   if (script !== undefined && /^[a-z]{4}$/u.test(script))  ->  if (true)
pnpm exec vitest run --config vitest.mutation.config.ts packages/runtime/src/__tests__/direction.test.ts
# 9 failed | 15 passed
```

So the bounded survivors are not the covered-but-killed form: `direction.ts`'s is equivalent, and
the survivors in `logic.ts` and `decimal-precision.ts` name real untested branches (the retained
cache eviction, the undetermined guard, a default path). That is why the measured score is the
gate for this scope rather than a number published without attribution. The wider expression run's
663 survivors were never re-checked against this runner version and remain unmeasured. The smoke
test above catches the total form (zero kills); a partial misattribution would need the same hand
application on a widened scope.

The wider dry run also stops before scoring: the working tree is red on the `readiness` accessor
(`canonicalizeRestricted` refuses the non-enumerable getter a sealed report carries), and the HEAD
checkout fails the eval dry run on a `fast-check` counterexample in the `Temporal.PlainDate`
property (`[-13364,-13242]`, seed `-2008572793`). A bounded score is reproducible; the full one is
not until those are repaired.

## Dependency

`@stryker-mutator/core` and `@stryker-mutator/vitest-runner` are pinned root devDependencies,
both Apache-2.0. They replace a hand-rolled mutant runner (mutation switching, per-test coverage
selection, incremental reporting, and the JSON/HTML reports would each be a tool to maintain).

# Release evidence

What this page is: the measurements that justify shipping 0.0.1, each with the command that
produced it. It is written by hand and updated only by re-running the command; a number here
without a command beside it does not belong here.

Measured on macOS (Apple M4 Max), Node 26, `pnpm` workspace, against the tree described under
"Source of truth" below. Where an earlier number in a lane report disagrees with this page, this
page is the later run. Except where a row explicitly says its current run is incomplete, every row
below was run against that tree, in the order the ladder states, and reports the exit code returned.

## Source of truth

The root suite imports every package through its `exports` map, so it runs the built `dist`, not
`src`. `pretest` rebuilds stylesheets and declarations before `pnpm test`,
`test/packaging/dist-freshness.test.ts` verifies inside the suite that every built `dist` matches
the `sourcesContent` it records (reporting a stale package and file as a failing check rather than
aborting unrelated cases globally), and `pnpm dist:check` runs the same gate as a standalone script.
A green run therefore says something about the bytes a host installs.

One package's own suites read the package by its name too (`@azx-pbc/axiom-form-builder`), so
the authoring surfaces are proved against the shipped door rather than against a source tree a
build could have diverged from. That is the rule every other package already followed.

## Gates

| Command                                                | Exit | Result                                                                                                                                                                                  |
| ------------------------------------------------------ | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`                                       | 0    | `tsc -b`, every package and example                                                                                                                                                     |
| `pnpm lint`                                            | 0    | oxlint, `--deny-warnings`, type-aware                                                                                                                                                   |
| `pnpm architecture:check`                              | 0    | 8 packages and 8 examples match `tools/layer-policy.json`                                                                                                                               |
| `pnpm side-effects:check`                              | 0    | 591 emitted modules are import-time silent; only the compiler's manifest-derived `bin` program is exempt                                                                                |
| `pnpm arch:ladder`                                     | 0    | all five adoption-ladder consumer closures                                                                                                                                              |
| `pnpm --dir examples/mantine run verify-bundle`        | 0    | both headless Axiom packages and no Axiom UI in the production module closure                                                                                                           |
| `pnpm format:check`                                    | 0    | biome, whole repository                                                                                                                                                                 |
| `pnpm dist:check`                                      | 0    | 8 built packages match their sources                                                                                                                                                    |
| `pnpm test`                                            | 0    | root Vitest suite plus mounted native lane                                                                                                                                              |
| `pnpm coverage`                                        | 0    | both passes: root 87.99 / 81.63 / 94.86 / 90.72 % and native 92.43 / 85.50 / 95.95 / 93.72 %, every floor met                                                                           |
| `pnpm mutation`                                        | 0    | 149 mutants across 3 expression modules, 143 killed (95.97% total, break 95.9)                                                                                                          |
| `pnpm deadcode:check`                                  | 0    | knip reports nothing                                                                                                                                                                    |
| `pnpm dependencies:check`                              | 0    | 7 pinned dependencies resolve as verified and 1 forbidden name exists nowhere                                                                                                           |
| `pnpm metaschema:check`                                | 0    | generated schema and members modules match the spec byte for byte                                                                                                                       |
| `pnpm docs:check`                                      | 0    | generated pages, 223 expression and 90 schema examples, every embedded page case, 72 snippets, 203 pages of links, every shipped README's links, account, Node range and door inventory |
| `pnpm docs:snippets:check`                             | 0    | 72 documented snippets compiled against 8 packed tarballs; quickstart printed `PASS PASS section`                                                                                       |
| `pnpm expr-lock:check`                                 | 0    | all 267 sealed v1 answers unchanged                                                                                                                                                     |
| `pnpm corpus:answers --check`                          | 0    | 268 artifacts and 267 vectors match this build                                                                                                                                          |
| `pnpm corpus:manifest:check`                           | 0    | every vector registered with its provenance and witness, every vocabulary member witnessed, every fixture complete                                                                      |
| `python3 spec/corpus/tools/compute_golden_hash.py`     | 0    | 196 of 267 manifest vectors reproduced independently                                                                                                                                    |
| `pnpm fuzz`                                            | 0    | 7 expression cases at 100,000 runs, 27 systematic cases at 10,000 runs                                                                                                                  |
| `pnpm size:check`                                      | 0    | all 26 shipped-bytes doors inside their +3% seeds                                                                                                                                       |
| `pnpm packages:check`                                  | 0    | publint and attw green on all eight packages                                                                                                                                            |
| `pnpm --dir examples/studio build`                     | 0    | the Studio bundle builds                                                                                                                                                                |
| `AXIOM_SOURCEMAP=1 pnpm --dir examples/web build`      | 0    | the Web bundle with external maps                                                                                                                                                       |
| `pnpm --dir examples/web run verify-bundle`            | 0    | maps checked, packages allowed, no forbidden marker, eight screens carried                                                                                                              |
| `pnpm --dir examples/web build`                        | 0    | the shipping bundle, map-free (`find dist -name '*.map'` prints nothing)                                                                                                                |
| `pnpm --dir examples/mobile-rn-expo run export`        | 0    | iOS and Android Hermes bundles exported                                                                                                                                                 |
| `pnpm --dir examples/mobile-rn-expo run export:verify` | 0    | the same export with `--source-maps external`                                                                                                                                           |
| `pnpm --dir examples/mobile-rn-expo run verify-bundle` | 0    | maps checked, packages allowed, eight screens carried on both platforms                                                                                                                 |
| `pnpm run storybook:build`                             | 0    | the built storybook                                                                                                                                                                     |
| `pnpm run storybook:a11y`                              | 0    | 2 Playwright cases over every built story                                                                                                                                               |
| `pnpm personas`                                        | 0    | 53 Playwright cases across the two served applications                                                                                                                                  |
| `pnpm e2e`                                             | 0    | 137 Playwright cases over the built Web client and its API                                                                                                                              |
| `pnpm e2e:packed`                                      | 0    | the packed consumer installs all eight tarballs, typechecks, builds, drives one journey                                                                                                 |

The order matters for two of them, and both were run as the workflow runs them. The Web
verification reads source maps, and `examples/web/vite.config.ts` emits them only when
`AXIOM_SOURCEMAP=1` is set, so the mapped build is the one verified and the plain build after it
is what a host serves: the same command without the variable emitted `0` maps. The Expo
verification reads external maps too, and `export` alone emits none, so `verify-bundle` after a
plain `export` fails with "carries no adjacent source map". The lane is therefore `export`, then
`export:verify`, then `verify-bundle`: the order `spec/release/gates.json` states, of which
`.github/workflows/ci.yml` runs the last two. That failure was observed, and it is the gate
working: an unmapped Hermes bundle is an absence claim nobody can check.

The full-suite block from the last complete run, as printed (the file and case counts move as
suites are added or retired; the exit code is the claim):

```
 Test Files  925 passed (925)
      Tests  20495 passed (20495)
```

The native lane runs after it, as `pnpm test` does:

```
 Test Files  20 passed (20)
      Tests  466 passed (466)
```

Exit 0. The suite covers the runtime, compiler, React bindings, web renderer, native renderer,
builder, form-builder, umbrella composition, all eight packages' packaging gates, the corpus, the
security and robustness suites and the example applications.

The coverage measurement of record, printed by `pnpm coverage` on this tree, which
`vitest.config.ts` and `examples/mobile-rn-expo/vitest.config.mts` enforce. Every row is that run:
the root pass measured 925 files / 20,495 cases and the device lane 20 files / 466 cases, both
exited 0, and each row below is that run's own report (the two lanes' summaries as printed, and the
three per-package rows from the root pass's `coverage/lcov.info`). `package.json`'s `coverage`
script invokes Vitest with default worker parallelism (matching CI's coverage lanes; the device
lane runs serially via `fileParallelism: false`). Wall-clock duration still varies with host load
(419.6 s / 55.4 s near idle vs. 971.5 s / 154.3 s under load on the same tree with identical
percentages), and both stay well inside the 1800 s the release gate allows:

| Scope                      | Statements | Branches | Functions | Lines  | Enforced floor (L / F / B / S) |
| -------------------------- | ---------- | -------- | --------- | ------ | ------------------------------ |
| Global (root pass)         | 87.99%     | 81.63%   | 94.86%    | 90.72% | 88.5 / 92.8 / 80.3 / 85.8      |
| Native component lane      | 92.43%     | 85.50%   | 95.95%    | 93.72% | 92.2 / 94.4 / 83.6 / 91.0      |
| `packages/runtime/src/**`  |            | 85.18%   | 98.29%    | 93.77% | 93.0 / 97.0 / 84.0             |
| `packages/compiler/src/**` |            | 75.03%   | 87.95%    | 84.19% | 83.7 / 87.8 / 74.8             |
| `packages/builder/src/**`  |            | 86.43%   | 97.33%    | 94.36% | 91.8 / 95.2 / 83.1             |

`pnpm coverage` runs a second pass immediately after the root pass (`examples/mobile-rn-expo/vitest.config.mts`)
to measure the React Native component modules of `@azx-pbc/axiom-native` (`capture.js`,
`configurator.js`, `controls.js`, `display.js`, `fields.js`, `host.js`, `input-chain.js`,
`theme.js`, `render/layout.js`, `render/tree.js`, and `render/viewport.js`), while pure native
modules (`copy.js`, `timeslot.js`, `render/native.js`) are measured in the root pass. The module
set is `tools/native-coverage.ts`, which both configurations read, so the root lane's exclusions
and the device lane's inclusions cannot drift apart. The counters move by a few units between runs
because the suite shuffles cases and the property tests draw fresh values; every floor sits where
`vitest.config.ts` states it — at least 1.5 points under the 0.0.1 release baseline it was derived
from, never lowered where an earlier floor was tighter — and every row above clears it. The
tightest is the compiler's functions floor, 0.15 points below this run's measurement.

Bounded mutation testing (`pnpm mutation`, `stryker.config.mjs`) measures 149 mutants across
`packages/runtime/src/expr/direction.ts` (90.91% total / 95.24% covered),
`packages/runtime/src/expr/logic.ts` (97.14% / 97.14%), and
`packages/runtime/src/expr/decimal-precision.ts` (95.45% / 95.45%): 143 killed, 5 survived, and 1
no-coverage for 95.97% total / 96.62% covered against `thresholds.break: 95.9`.

## Conformance

- **Sealed answers.** `spec/release/expr-v1-answers.json` holds one expected report per vector.
  It names 267 answers over 267 vectors, with 22 rebaselines and 12 removals, and
  `pnpm expr-lock:check` prints "every sealed v1 answer is unchanged". `test/corpus/` proves every
  sealed answer reproduces from its committed artifact and that no rebaseline names a key the base
  lock does not hold.
- **Independent oracle.** The Python implementation shares no code with the engine. 196 of 267
  vectors are derived from their clauses alone; the other 71 are recorded with another provenance
  and their reason, so the count is a floor rather than a claim about all 267. A vector whose
  report resolves a host table is a `hand` derivation — `pnpm corpus:manifest:check` refuses any
  other provenance for one, because the oracle models no store — and the runtime reproduces all 267
  through each fixture's own `dataset.json`.
- **Determinism.** The same artifact, record and environment produce a byte-identical report and
  `reportHash` in a second process (`test/robustness/evaluation-metamorphic.test.ts`), which is
  what lets a server re-evaluate a body instead of trusting it.

## The trust boundary

`evaluateSubmission` takes an explicit trust stance; a call that states none is `unstated` and
refuses what a client cannot legitimately originate:

| Attack                                                         | Refusal                                                                                                         |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| A body carrying a value for a `read_only` binding              | `ACCESS_DENIED` at `$.values.<field>`, cause `write`, with the access and a repair                              |
| A self-consistent forged signature                             | `ACCESS_DENIED`, cause `signature` (`capture-mismatch`, `schema-version`, `no-declared-covers`, `verification`) |
| A rule reading a table the artifact does not declare           | `TABLE_NOT_DECLARED`, naming the rule and the table                                                             |
| A malformed body (`values: null`, bad access/overlay/redacted) | the `REFUSED` arm with a code and a path, never a `TypeError`                                                   |

`submissionVerdict` and `evaluateSubmission` answer the same body with the same code and path.
`evaluateGate` takes the same `FormStateOptions`, so the gate and the verdict fold one set of
host facts. An approval minted for a gate its own `activeWhen` switched off is refused as
`inactive_gate`.

The served demo states the same boundary at its own edge, and the browser lane asserts it: a
field the principal may not read is absent from `values`, a value the overlay withholds is named
in `withheld` with its reason, a value the server holds under a permitting overlay is named in
`redacted`, and a value the overlay hides is named in neither list. Naming a hidden field would
be the existence oracle `[ACCESS-1.3.3]` refuses.

## Language surface

- 88 built-in operators, each with a reference page, a vector and (for the 196 above) an
  independent derivation. `docs:check` regenerates every reference page and the diagnostics
  catalogue from the registries, re-executes 223 expression and 90 schema documented examples,
  checks that 72 documented snippets are current, and resolves every relative link, image and
  heading anchor across 203 pages; it fails if a page drifts from the registries by one byte.
  `pnpm docs:snippets:check`, in its own CI lane, packs all eight packages and compiles every
  snippet against the packed declarations, then runs the README quickstart and asserts the line it
  prints.
- Budgets, each a refusal rather than an OOM: AST nodes per rule and per pass, comprehension
  elements with a nested ledger, and a decision ceiling of 500,000 measured at 301 B/decision
  (a 100,000-row, 2-rule audit is 200,000 decisions and 60.2 MB and passes; 500,001 rows refuses
  with `COST_BUDGET_EXCEEDED` after emitting one report entry).
- Nesting: JSON and YAML both refuse 10,000 levels as `nesting` with a path; 128 accept, 129
  refuse; no `RangeError` and no "Maximum call stack size exceeded" escapes.

## Bundle sizes

Two tools answer two questions. `pnpm size:check` (`size-limit`, `.size-limit.ts`) is the
shipped-bytes budget: one entry per published browser/device door, bundled and minified by esbuild,
gzipped, held to a ceiling stated in whole kilobytes. A ceiling is set at a re-seed from that door's
own measurement with the rounding headroom a renamed local or a reshaped statement needs and an
accidental import does not; a deliberate change that grows a door re-measures it, moves the ceiling
in `.size-limit.ts`, and names the growth and its cause. `test/packaging/size-budget.test.ts`
re-measures the module graph every door reaches and keeps the architecture checks; its own byte
ceiling is the Node bin alone, because a bundler cannot measure a `node:`-importing CLI.

All 26 published doors (including `@azx-pbc/axiom-native`'s root, `./copy`, and `./projection`
doors) were first seeded on the 0.0.1 release tree (2026-11-28) as `measuredBytes * 1.03` rounded up
to 0.1 kB. That table is that release's record: a later re-seed moves the ceiling in
`.size-limit.ts` and leaves these rows as the 0.0.1 measurement and the seed it produced.

| Door                         | measured  | seed     |
| ---------------------------- | --------- | -------- |
| `runtime-root`               | 142.56 kB | 146.9 kB |
| `runtime-evaluate`           | 112.49 kB | 115.9 kB |
| `runtime-lookup`             | 28.19 kB  | 29.1 kB  |
| `runtime-cache`              | 23.57 kB  | 24.3 kB  |
| `runtime-messages`           | 19.11 kB  | 19.7 kB  |
| `runtime-message-categories` | 2.23 kB   | 2.3 kB   |
| `runtime-docs`               | 46.06 kB  | 47.5 kB  |
| `runtime-testing`            | 91.94 kB  | 94.8 kB  |
| `compiler-root`              | 304.03 kB | 313.2 kB |
| `compiler-testing`           | 21.88 kB  | 22.6 kB  |
| `react-root`                 | 165.45 kB | 170.5 kB |
| `door-form-provider`         | 155.77 kB | 160.5 kB |
| `builder-root`               | 329.74 kB | 339.7 kB |
| `door-create-empty`          | 20.69 kB  | 21.4 kB  |
| `web-root`                   | 171.68 kB | 176.9 kB |
| `web-format`                 | 17.94 kB  | 18.5 kB  |
| `form-builder-root`          | 91.65 kB  | 94.4 kB  |
| `axiom-root`                 | 181.56 kB | 187.1 kB |
| `native-root`                | 81.93 kB  | 84.4 kB  |
| `native-copy`                | 35.29 kB  | 36.4 kB  |
| `native-projection`          | 0.75 kB   | 0.8 kB   |
| `door-compile`               | 164.53 kB | 169.5 kB |
| `door-parse-expr`            | 30.03 kB  | 31.0 kB  |
| `web-styles`                 | 9.93 kB   | 10.3 kB  |
| `web-tokens`                 | 2.46 kB   | 2.6 kB   |
| `form-builder-styles`        | 5.08 kB   | 5.3 kB   |

The module closure graph, measured on the 0.0.1 release tree (`pnpm exec tsx tools/verify-package-size.ts`):

| Door                         | raw       | gzip      |
| ---------------------------- | --------- | --------- |
| `axiom-root`                 | 2.06 MiB  | 527.7 KiB |
| `builder-root`               | 3.68 MiB  | 868.9 KiB |
| `compiler-root`              | 3.14 MiB  | 744.7 KiB |
| `compiler-testing`           | 1.81 MiB  | 460.7 KiB |
| `compiler-cli`               | 3.16 MiB  | 754.2 KiB |
| `form-builder-root`          | 3.32 MiB  | 782.4 KiB |
| `native-root`                | 2.36 MiB  | 590.8 KiB |
| `native-copy`                | 2.21 MiB  | 558.6 KiB |
| `native-projection`          | 5.0 KiB   | 1.6 KiB   |
| `react-root`                 | 2.06 MiB  | 527.4 KiB |
| `runtime-root`               | 1.67 MiB  | 427.3 KiB |
| `runtime-evaluate`           | 1.37 MiB  | 351.9 KiB |
| `runtime-lookup`             | 301.8 KiB | 80.8 KiB  |
| `runtime-cache`              | 468.3 KiB | 122.6 KiB |
| `runtime-messages`           | 97.3 KiB  | 28.4 KiB  |
| `runtime-message-categories` | 6.3 KiB   | 2.5 KiB   |
| `runtime-docs`               | 369.9 KiB | 89.5 KiB  |
| `runtime-testing`            | 1.15 MiB  | 298.9 KiB |
| `web-root`                   | 2.73 MiB  | 686.9 KiB |
| `web-format`                 | 1.69 MiB  | 433.2 KiB |
| `door-compile`               | 2.80 MiB  | 664.5 KiB |
| `door-parse-expr`            | 1.76 MiB  | 450.1 KiB |
| `door-form-provider`         | 1.97 MiB  | 502.2 KiB |
| `door-create-empty`          | 3.15 MiB  | 748.7 KiB |

The five adoption-ladder consumers (`tools/check-ladder-bundles.ts`, which verifies Vite module
isolation across levels while `.size-limit.ts` enforces per-door gzipped byte ceilings) were
measured on the 0.0.1 release tree (2026-11-28); all five levels moved within +3.9% of seed #4:

| Level | seed #4    | measured   | change |
| ----- | ---------- | ---------- | ------ |
| L0    | 356.4 KiB  | 370.3 KiB  | +3.9%  |
| L1    | 666.5 KiB  | 683.7 KiB  | +2.6%  |
| L2    | 660.7 KiB  | 686.4 KiB  | +3.9%  |
| L3    | 1148.9 KiB | 1190.4 KiB | +3.6%  |
| L4    | 660.6 KiB  | 686.3 KiB  | +3.9%  |

The movement is the configurator surface's runtime half and the locale work that landed after the
previous seed: option availability decided once per record, the access-filtered alternatives,
`propose` with its candidate delta, access-relative readiness on the delivery projection, and then
the nine copy catalogues with their country and date tables and the pickers that read them. L3 is
the published reference renderer, so it carries L2's growth plus those tables, and that is the
same movement `.size-limit.ts` records door by door for `web-root` and `react-root`. A host that
takes the runtime alone pays for the runtime alone; `pnpm --dir examples/mantine run verify-bundle`
proves a Mantine app reaches the headless runtime and the React bindings and no Axiom UI, read from
Rollup's module closure rather than from text in the emitted bytes.

## The laptop configurator, scenario by scenario

Driven in Chromium by `examples/web/e2e/configurator.spec.ts` against the built client and its
API. The values below are what the page painted, transcribed from the run that produced the
`24 passed` line; each is asserted, so the page cannot drift from this table without failing the
lane.

| Scenario                             | Observed                                                                                                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| California, 90210                    | rate `0.0725`, subtotal `$1,448.00`, shipping `$0.00`, tax `$104.98`, total `$1,552.98`, SUBMIT                                                                    |
| Texas, 78701, expedited              | rate `0.0825`, shipping `$25.00`, tax on the subtotal `$119.46`, total `$1,592.46`                                                                                 |
| Oregon, 97201                        | rate `0`, tax `$0.00`, total `$1,448.00`, SUBMIT, "Nothing blocks a submission"                                                                                    |
| Unknown ZIP, 00000                   | "no row for ZIP code 00000", rate, tax and total each `—`, readiness BLOCKED                                                                                       |
| No state chosen                      | both carrier methods undetermined with cause unknown, none refused, readiness BLOCKED on the state requirement, "cannot decide this check yet"                     |
| Hawaii, 96813                        | both carrier methods unavailable with the reason, pickup offered and available, SUBMIT after one commit, shipping `$0.00`, total `$1,513.16`                       |
| Alaska, 99501, expedited             | expedited unavailable with "Expedited freight does not serve Hawaii or Alaska", value retained and still selected, shipping rule fails, BLOCKED                    |
| Mid-checkout, California then Hawaii | total `$1,577.98` before, unchanged after a decline, expedited unavailable and still held after accepting the Hawaii change, pickup clears both, total `$1,552.98` |

The same lane proves the accept and decline mechanics on all three documents (24 cases: the
laptop's thirteen, the car's four, the home upgrade's three, the persistence case, and the three
gallery routes). Accepting writes the change set atomically and declining writes nothing and
repaints the committed value.

## Journeys and offline

The persona lane (`pnpm personas`, 53 cases) drives the two served applications over their built
`dist` at a desktop viewport and a phone viewport, in English and in one RTL language, and runs
axe with the WCAG 2.2 A and AA tag list. The offline requirement is measured in the Web lane by
`examples/web/e2e/offline.spec.ts`:

| Step                         | What the lane observed                                                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------- |
| Reload with the network down | `data-offline-shell="ready"`, exactly one versioned cache, one render tree, the draft intact |
| Submit offline               | queue line `queued`, status "Offline · 1 waiting to send"                                    |
| Reconnect and flush          | origin becomes `server`, queue line `sent`, the server holds exactly one more record         |
| Response lost mid-flush      | 2 attempts, server delta 1 (idempotent replay, keyed by `clientId`)                          |

## Accessibility

- axe: zero violations over the filler persona journey and over every built story, both green in
  the recorded runs (`pnpm personas`, `pnpm run storybook:a11y`).
- A hand-written invariant axe cannot express: every `aria-describedby`, `aria-errormessage`,
  `aria-labelledby` and `aria-controls` in every admitted control resolves inside the rendered
  tree (`test/a11y/ids.test.tsx`). axe does not check `aria-controls` at all.
- Contrast: the token contract recomputes every body-text, boundary and focus-ring pairing from
  the resolved light and dark palettes and asserts the ratio it claims
  (`examples/web/e2e/theme-contract.spec.ts`), and the accent guard refuses a brand colour that
  would break it (`brand-accent.test.tsx`).
- Reflow is clean at 320 px and at 200% zoom, and every control's own target is at least 44 by 44
  px, measured on the rendered boxes rather than read from the sheet
  (`examples/web/e2e/layout.spec.ts`).

## Reviewed export surfaces

- `test/runtime-entry-split.test.ts` pins `REVIEWED_EXPORTS`, so a type added to the runtime's
  root entry is a deliberate edit rather than an accident.
- `test/packaging/package-surface.test.ts` pins each package's published surface and size ceiling;
  `test/package-entry-surface.test.ts` pins the doors by name, and `pnpm docs:check` holds the
  shipped README links to the tarball and manifest.
- The reviewed export lists are unchanged by the measurement re-seeding and gate repairs.

## What a published tarball carries

| Fact                                             | Measured at 0.0.1                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Packages at one version                          | 8, `@azx-pbc/axiom-{runtime,compiler,react,builder,web,native,form-builder}` and `@azx-pbc/axiom` |
| Author and licence                               | `AZX, PBC`, MIT, the holder named in `LICENSE`, on every manifest                                 |
| README links that leave the tarball              | 0; relative links name a shipped file or use an absolute repository URL (`pnpm docs:check`)       |
| Source maps                                      | 519 maps, 10.1 MiB raw / 2.6 MiB gzip, `sourcesContent` embedded; 5.3 MiB of JavaScript           |
| Dependency advisories inside a published package | 0 (`pnpm audit --prod` reaches `minimatch` only through the private Expo example)                 |
| Accepted advisories                              | 5, all dev- or example-only, named in `auditConfig.ignoreGhsas` and `SECURITY.md`                 |
| Publish order                                    | runtime, compiler, react, builder, web, native, form-builder, then `axiom`                        |

`pnpm packages:check` runs publint and `attw --profile esm-only` over every packed manifest and
is green. The map, link and advisory rows are their own lanes' measurements; the gates behind
them are `test/packaging/package-surface.test.ts` and `pnpm audit --audit-level=moderate`.

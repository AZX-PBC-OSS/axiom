# Quality plan: the guarantee, the gate, the number, the place it runs

Each quality dimension carries the mechanism that enforces it and the number a run can fail, and
answers four questions:

1. **What is the guarantee?** The sentence an integrating team may rely on.
2. **What enforces it?** The mechanism, named by file or command.
3. **What is the number, and what is the threshold?** A metric that a run can fail.
4. **Where does it run?** Unit lane, CI job, a scheduled job, or a host's device.

A row whose mechanism exists but whose number does not is marked **not yet measured** and states
what it would take. A row with no mechanism is marked **absent**. Neither is counted as a
guarantee. This is deliberate: a plan that lists a metric nobody can compute is a plan that will be
believed and never checked.

The governing rule for every number here is the one `docs/architecture/mutation-testing.md`
states for its own lane: **do not invent a threshold before the baseline exists.** A ceiling with
no measurement behind it is the first gate weakened when it is inconvenient. Where this page gives
a threshold, the measurement is in the tree; where it gives none, it says so.

## 0. Status legend

| Status           | Meaning                                                                                      |
| ---------------- | -------------------------------------------------------------------------------------------- |
| **Enforced**     | A gate fails today when the guarantee stops holding, and the failure names the measurement.  |
| **Partial**      | A gate covers part of the guarantee; the uncovered part is named.                            |
| **Not measured** | The mechanism may exist; no run produces the number. The row states what it would take.      |
| **Absent**       | Neither the mechanism nor the measurement exists.                                            |
| **Host-owned**   | Deliberately outside the library (`boundaries.md`); the row states what the host must prove. |

## 1. The gate inventory as it stands

| Command                              | What it proves                                                                                                    | Lane                                                                                                       |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`                     | The declarations, including the negative pins in `test/types/cannot-state.test.ts`                                | CI `checks (Node 26)` (`static-checks`) + `publish.yml` (`verify`)                                         |
| `pnpm lint`                          | One-way imports, no cycles, no `any`/`@ts-ignore`, React Compiler rules, the lint gate's own proof                | CI `checks (Node 26)` (`static-checks`) + `publish.yml` (`verify`)                                         |
| `pnpm test`                          | The unit suite against built `dist`, plus the native lane                                                         | CI `checks (Node 26)` (`test-coverage`), `checks (Node 24 floor)`, `publish.yml` (`verify`)                |
| `pnpm test:hermetic`                 | The same suite without isolation and in a random order: a leak, a mock left registered, or an assumed order fails | CI `checks (Node 26)` (`test-hermetic`, 2 shards)                                                          |
| `pnpm coverage`                      | The line/function/branch floors in `vitest.config.ts` (88.5 / 92.8 / 80.3 / 85.8, plus per-package floors)        | CI `checks (Node 26)` (`test-coverage`)                                                                    |
| `pnpm test:unit test/assurance`      | The seven guarantees in `assurance.md`, public-surface only                                                       | CI (inside `test`)                                                                                         |
| `pnpm test:unit test/invariants`     | A verdict never contradicts the facts it names                                                                    | CI (inside `test`)                                                                                         |
| `pnpm test:unit test/security`       | Hostile input, path safety, access algebra, signature forgery, resource abuse                                     | CI (inside `test`)                                                                                         |
| `pnpm test:unit test/property`       | Determinism, access narrowing, money algebra, row identity, builder round-trip                                    | CI (inside `test`)                                                                                         |
| `pnpm test:unit test/a11y`           | Field relations, ids, focus, live regions, i18n                                                                   | CI (inside `test`)                                                                                         |
| `pnpm fuzz`                          | 100,000 generated expression/JSON inputs                                                                          | Weekly (`deep-checks`)                                                                                     |
| `pnpm bench`                         | The distributions behind the performance section                                                                  | Manual                                                                                                     |
| `pnpm perf`                          | Four scale cliffs (`cliff.smoke.test.ts`), serially, not beside a parallel suite                                  | Manual                                                                                                     |
| `pnpm perf:all`                      | All five `*.smoke.test.ts` files (four cliffs plus memory, offline cold read, keystroke and compile-share)        | Manual (quiet host)                                                                                        |
| `pnpm size:check`                    | `size-limit` budget per published door                                                                            | CI `checks (Node 26)` (`static-checks`) + `publish.yml` (`verify`)                                         |
| `pnpm test:unit test/performance`    | Counts, node budgets and determinism — no clocks                                                                  | CI (inside `test`)                                                                                         |
| `pnpm personas`                      | Three persona journeys over two served apps, one of them phone-first                                              | CI `browser checks (Chromium)` (`browser-personas`) + `clean-runner escrow`                                |
| `pnpm e2e`                           | Served browser journeys and the server boundary                                                                   | CI `browser checks (Chromium)` (`browser-web`)                                                             |
| `pnpm e2e:packed`                    | The eight packed tarballs installed and driven                                                                    | CI `clean-runner escrow` (`escrow-clean-build`)                                                            |
| `pnpm expr-lock:check`               | 266 sealed answers unchanged; additions allowed, changes refused                                                  | CI `clean-runner escrow` (`escrow-clean-build`) + `tools/release-preflight.ts`                             |
| `pnpm corpus:answers --check`        | Every committed artifact and vector is the one the current compiler and runtime produce                           | CI `clean-runner escrow` (`escrow-clean-build`)                                                            |
| `pnpm docs:check`                    | Generated reference pages, doc examples and snippets byte-exact                                                   | CI `checks (Node 26)` (`static-checks`)                                                                    |
| `pnpm metaschema:check`              | The generated metaschema copies match the owner                                                                   | CI `checks (Node 26)` (`static-checks`)                                                                    |
| `pnpm dist:check`                    | A built `dist` is fresher than its source                                                                         | `test/packaging/dist-freshness.test.ts` + CI                                                               |
| `pnpm packages:check`                | `publint` and `attw` on every package                                                                             | CI `checks (Node 26)` (`static-checks`) + `publish.yml` (`verify`)                                         |
| `test/packaging/size-budget.test.ts` | The per-door module closure against measured ceilings                                                             | CI (inside `test`)                                                                                         |
| `bash tools/escrow-check.sh`         | The commit reproduces in two clean extractions                                                                    | CI `clean-runner escrow` (`escrow-clean-build`)                                                            |
| `bash tools/hermes-ci.sh`            | Byte-identical stdout on Hermes V1                                                                                | CI `Hermes V1 bytecode parity` (`hermes-v1-parity`)                                                        |
| `tools/verify-client-bundle.ts`      | The compiler and the builder are absent from Web and native bundles                                               | CI `browser checks (Chromium)` (`browser-web`, `browser-storybook`) + `Expo export and compiler exclusion` |
| `pnpm mutation`                      | Mutants in the configured runtime modules are killed, self-check first                                            | Weekly (`deep-checks`)                                                                                     |

`pnpm personas` is one command with two consequences worth stating. It exits `0` only when every
journey passes; Playwright returns non-zero on a failed assertion, and both the `browser-personas`
CI job (`browser checks (Chromium)`) and `tools/escrow-check.sh` (`clean-runner escrow`, under
`set -euo pipefail`) fail the lane on any journey failure. It builds both examples and starts two
servers (`examples/web` on 4173 and `examples/studio` on 4174) over their built `dist`; that is why
`vitest.config.ts` excludes `test/personas/**/*.spec.ts` and why the suite runs in dedicated browser
and escrow lanes rather than inside the unit lane.

`pnpm test:hermetic` is the suite's own claim that order and isolation are not fixtures. It runs the
same files with `isolate: false` over a bounded worker pool and shuffles both files and cases, so a
file that leaves a mock registered, a prototype patched, a global stubbed or an order assumed fails
there. It resets the module registry between files, because the mock registry is process-wide and
a file's own graph is not the next file's fixture. The ordinary suite keeps isolation for speed and
shuffles cases so an order dependence is caught on every run; the no-isolation lane is where file
order is observed. `vitest.hermetic.config.ts` runs the full default file set with no extra
exclusions, and `test/packaging/ladder.test.ts` runs in both lanes and is green.

## 2. Correctness — "decided correctly"

**Definition.** A decision is correct when it is the outcome the document's semantics state for
the record and environment it was given, is reproducible byte for byte, and is accompanied by the
facts it claims (blockers, provenance, access projection) with no contradiction between them.

| Guarantee                                                          | Mechanism                                                                                                                                           | Metric and threshold                                                                                                                                     | Where            | Status   |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | -------- |
| The same artifact and input produce the same report bytes and hash | `sealReport`, canonical JCS, `reportHash` (`packages/runtime/src/canonical/jcs.ts`, `eval/seal.ts`); `test/assurance/determinism-replay.test.ts`    | 0 differing hashes across the corpus; 1 distinct artifact from 100 compiles; permutation of record members or rule order moves nothing                   | CI `test`        | Enforced |
| Every published answer is sealed against a silent semantic change  | `tools/expr-lock.ts`: 266 answers in `spec/release/expr-v1-answers.json`, add-only, two-sided (bytes + rule ids)                                    | 266/266 unchanged; a changed answer fails naming the vector; `--rebaseline` records old/new hash and a reason                                            | CI `escrow`      | Enforced |
| Every vocabulary member has a fixture an adopter can see working   | `test/gaps/expected-surface.test.ts` reads the metaschema and the corpus; `test/clause-coverage.test.ts` maps clauses to vectors                    | 0 members with no fixture; 0 clauses with no vector                                                                                                      | CI `test`        | Enforced |
| A verdict never contradicts the facts it names                     | `test/invariants/readiness-truth.test.ts` walks every committed fixture                                                                             | `BLOCKED` ⇒ `blockers` non-empty; `UNDETERMINED` ⇒ `undeterminedChecks` non-empty; `SUBMIT` ⇒ both empty                                                 | CI `test`        | Enforced |
| Every union arm is handled                                         | `assertNever` at the end of each switch in `packages/**`; `strict` + `exactOptionalPropertyTypes`                                                   | 0 non-exhaustive switches (typecheck); a new arm fails compilation rather than falling through                                                           | `pnpm typecheck` | Enforced |
| Expected failure is a value, never a throw                         | `SchemaDiagnostic`, `BoundaryRefusal`, `SessionRefusal`, `WriteRefusal`, `EngineOutcome`                                                            | 0 throws on the hostile corpus; every refusal carries `code`, `path`, `detail`                                                                           | CI `test`        | Enforced |
| Illegal combinations are refused where they are written            | `test/types/cannot-state.test.ts`: every illegal call carries `@ts-expect-error`, so an unused directive is a `tsc` error                           | 0 unused directives; widening a public type turns a directive unused and fails `typecheck`                                                               | `pnpm typecheck` | Enforced |
| A withheld value is not amplified on any surface                   | `packages/runtime/src/__tests__/no-disclosure.test.ts` (matrix) + `test/assurance/withheld-data.test.ts` + `binding-non-disclosure.test.tsx`        | 0 sentinel hits across report, derived state, messages, presentation and binding props                                                                   | CI `test`        | Enforced |
| The compiler's semantics agree with an independent implementation  | `spec/corpus/tools/compute_golden_hash.py`: a Python evaluator written from the clause text, standard library only, sharing no code with the engine | 195 of 266 vectors reproduced from their clauses alone; the runtime reproduces all 266 through each fixture's own store, so the derived count is a floor | CI `escrow`      | Partial  |

The last row is a floor, not a full oracle, and the difference is stated rather than implied. The
Python evaluator is the second implementation `docs/adr/0001-axiom-expr-not-cel.md` asks for: it
shares nothing with `@azx-pbc/axiom-runtime`, uses `decimal` at the language's 34 significant
digits and Hinnant's civil-calendar algorithms, and refuses to agree unless a vector already
carries exactly the report it computes. What it does not yet cover is the 71 vectors whose
provenance is something other than a derivation from clauses, so a disagreement in one of those
would be invisible to it. Extending it to those is the work, and it is a change to the oracle
rather than to the engine: a disagreement is either a specification defect or an engine bug, and
both are findings.

**The value-analysis boundary.** Compile-time reasoning about values is one bounded interval
domain (`[min, max] | constant | top`) fed by constant folding and capture-avoiding substitution
of pure computed fields three definitions deep; it never reasons across rule outcomes, never
assumes a host-supplied value, and never performs unbounded arithmetic or a satisfiability proof
beyond its intervals. A future SMT pass would be a separate, CI-only check with its own
dependency, licence and runtime cost, never part of `compile`. The boundary is deliberate: a pass
that said "cannot say" for everything it does not prove is safer than a solver in the compiler.

## 3. Robustness — hostile input, determinism, offline

**Definition.** No input makes the library hang, exhaust memory, escape its contract, or produce a
different answer in a different process. Offline, it behaves exactly as it does online, and a
reconnect is a host concern it neither hides nor half-implements.

| Guarantee                                                               | Mechanism                                                                                                                                                                       | Metric and threshold                                                                                                                                                                                                 | Where                                                  | Status         |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | -------------- |
| Hostile expression size is a diagnostic                                 | Source/AST/depth budgets (`EXPR-17.1.1`); `test/security/resource-abuse.test.ts`                                                                                                | 200k-operator chain → `COST_BUDGET_EXCEEDED`; 5k nested parens → same; 100k-deep JSON → `JsonIngestError`; no `RangeError`, no OOM                                                                                   | CI `test`                                              | Enforced       |
| Untrusted bytes cannot smuggle a member or a prototype                  | Restricted JSON reader, closed-shape walk, `__proto__` refusal; `test/security/restricted-ingestion.test.ts`                                                                    | 0 escaping members; global prototype unchanged; a duplicate member is refused                                                                                                                                        | CI `test`                                              | Enforced       |
| Arbitrary source yields an AST or this language's diagnostics           | `test/fuzz/expression-reader.test.ts`, `restricted-json.test.ts`                                                                                                                | `FUZZ_RUNS=100000` with 0 host exceptions; every diagnostic has `code`, integer `offset`, non-empty `detail`                                                                                                         | Weekly `deep-checks`                                   | Partial        |
| Properties hold for generated artifacts and records                     | `test/property/*`: evaluator determinism, access narrowing, money arithmetic, required monotonicity, row identity, builder round-trip                                           | Default run count per case; a counterexample is minimised and printed                                                                                                                                                | CI `test`                                              | Enforced       |
| The compiler is deterministic over generated documents                  | —                                                                                                                                                                               | —                                                                                                                                                                                                                    | —                                                      | **Absent**     |
| Two processes agree on the artifact and the report                      | `test/assurance/reproducibility-escrow.test.ts`; escrow lane compiles and evaluates in a fresh process under a different `TZ`/`LANG`                                            | Same artifact hash, report hash and byte length; 0 differences                                                                                                                                                       | CI `escrow`                                            | Enforced       |
| Evaluation reaches no network and no host global                        | `offline-no-network.test.ts` (dynamic traps + static graph scan); `offline-artifact-roundtrip.test.ts` (real `Worker`)                                                          | 0 traps fired; 0 `node:` imports in the runtime closure                                                                                                                                                              | CI `test`                                              | Enforced       |
| Device artefacts are admitted only with the exact pinned tables         | `admitOfflineArtifact`; digest + window + version checks                                                                                                                        | A republished same-version table is `table_digest_mismatch`; a missing pin is refused                                                                                                                                | CI `test`                                              | Enforced       |
| Offline reload and reconnect behave predictably                         | Host-owned outside the library; `test/offline/offline-sql.test.ts` proves the SQLite store seam, and `test/personas/suites/contractor.spec.ts` verifies the reference web shell | Offline draft reload and queued submission flush on reconnect both pass in the reference web app (`pnpm personas`)                                                                                                   | CI `browser checks (Chromium)` + `clean-runner escrow` | **Host-owned** |
| A 100k-row record is either evaluated within a stated budget or refused | `MAX_DECISIONS = 500_000` in `packages/runtime/src/eval/budget.ts` (`evaluationBudget` / `NodeLedger`); `test/performance/cliff.smoke.test.ts`                                  | 100k-row record evaluates within budget (~120–180 ms CPU, cliff ≤ 1,500 ms CPU; 200k decisions ≈ 60.2 MB report); 500,001-row record refused with `COST_BUDGET_EXCEEDED` (`dimension: 'decisions'`, limit `500_000`) | CI `test` + manual `pnpm perf`                         | **Enforced**   |

**Fuzz scheduling.** `pnpm fuzz` is not part of `pnpm test`; it runs weekly in `deep-checks.yml`
with a 100,000-run budget. That is a deliberate cost decision, but it means a regression can merge
and ship between Mondays. Moving a 5,000-run smoke into `pnpm test` and keeping 100,000 for the
weekly job is the smallest change that makes the row honest.

**The 100k-row row.** `packages/runtime/src/eval/budget.ts` bounds both expression work and report
size: `evaluationBudget` scales node allowance to `max(1_000_000, 128 × rows)` per rule and
enforces a pass-wide decision ceiling of `MAX_DECISIONS = 500_000`. That ceiling is derived from
measurement: a 100,000-row audit with two item rules produces 200,000 decisions and 60.2 MB of
canonical report (~301 bytes per decision), so 500,000 decisions admits realistic 100k-row records
with headroom while refusing runaway shapes (such as a 500,001-row item rule) with
`COST_BUDGET_EXCEEDED` (`dimension: 'decisions'`) rather than allocating an unbounded report.
`test/performance/cliff.smoke.test.ts` (`pnpm perf`) verifies both the 100k-row evaluation cliff
and the 500,001-row refusal cliff.

**Missing compiler property.** The evaluator is generated-and-tested; the compiler is not. The
current determinism evidence is 100 compiles of _one_ source (`structure.test.ts`). A
`fast-check` generator that emits closed-shape documents (the builder generator already exists in
`test/property/builder-generators.ts`) and asserts `compile → canonicalize` is stable, that
`inspectSchemaDocument` and `compile` agree on refusal, and that a compiled artifact re-reads
through `readArtifact` would cover the gap. **Status: not measured.**

## 4. Performance — the observations, the structural pins, and the cliffs

All numbers are desktop observations from `test/performance/BENCH.md` (Apple M4 Max, Node 26.13.0,
2026-11-24), not device guarantees. The lane separates three questions, each answered by a standard
tool: the distributions (`pnpm bench`, `vitest bench`), the machine-independent work (`pnpm test`,
`structure.test.ts`), and four order-of-magnitude cliffs (`pnpm perf`, manual). No
latency budget exists: the three timing cliffs are CPU time and the fourth is process memory, so a
scheduler's contention is not charged to the code; the cliff file states that reasoning beside the
numbers.

### 4.1 What is gated

| Question                       | Measured                                                                  | Gate                                                                       | Where                                                                |
| ------------------------------ | ------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Acceptance shape, `evaluate`   | 630 decisions, 0 `UNKNOWN`, a 212 KB report                               | 630 decisions; 412 wire validations ≤ 1,210; 4 canonicalisations ≤ 8       | `structure.test.ts` (CI `test`)                                      |
| Acceptance shape, node budget  | 3,763 conservative visits, largest rule 140                               | `perRule` 1,000,000; `total` 128,000,000; `elements` 10,000; total ≤ 5,000 | `structure.test.ts` (CI `test`)                                      |
| `compile` 50/30 → 1,000/600    | 155–158 artifact bytes per field-or-rule; 120–2,400 nodes                 | 1.5× bytes/field across a 20× range; exact node counts                     | `structure.test.ts` (CI `test`)                                      |
| Compile passes                 | 2 metaschema walks, 1 behaviour derivation, `rules + 1` canonicalisations | Exact counts on every shape                                                | `structure.test.ts` (CI `test`)                                      |
| Compile determinism            | 100 compiles → one artifact                                               | 1 distinct artifact                                                        | `structure.test.ts` (CI `test`)                                      |
| CSV dataset, 1,000 rows        | p50 15–34 ms; process peak 175 MB                                         | ≤ `rows + 3` canonicalisations                                             | `structure.test.ts` (CI `test`)                                      |
| CSV dataset, 100,000 rows      | Refused at row 1001, 12–18 ms, peak 225 MB                                | `CSV_BOUNDS`; ≤ 2 canonicalisations; process peak < 1 GiB                  | `structure.test.ts` + `cliff.smoke`                                  |
| Largest legal dataset          | 1,041 ms; 254 MiB RSS growth; 383 MiB peak                                | peak < 1 GiB; growth < 512 MiB                                             | `memory.smoke.test.ts` (`pnpm perf:all`, manual)                     |
| Offline cold read (300 fields) | 5 to 11 ms p95 on quiet desktop                                           | p95 <= 1,000 ms                                                            | `offline.smoke.test.ts` (`pnpm perf:all`, manual)                    |
| Engine-session keystroke 1,000 | 0.97 ms p50 / 2.25 ms p95 on quiet desktop                                | p50 <= 10 ms; p95 <= 20 ms                                                 | `keystroke.smoke.test.ts` (`pnpm perf:all`, manual)                  |
| Metaschema compile share       | 75 to 109% across 500/300 and 1,000/600                                   | share > 0.5 and < 1.4                                                      | `compile-share.smoke.test.ts` (`pnpm perf:all`, manual)              |
| Engine at scale                | 1 decision over 100,000 rows; 300 over 1,000 fields                       | Exact decision counts                                                      | `structure.test.ts` (CI `test`)                                      |
| `compile` cliff, 500/300       | 120–160 ms CPU                                                            | ≤ 1,000 ms CPU                                                             | `cliff.smoke.test.ts` (`pnpm perf`, manual)                          |
| `evaluate` cliff, 100,000 rows | 120–180 ms CPU                                                            | ≤ 1,500 ms CPU                                                             | `cliff.smoke.test.ts` (`pnpm perf`, manual)                          |
| Decision-ceiling refusal       | 800–900 ms CPU for the 500,001-row record                                 | ≤ 2,000 ms CPU                                                             | `cliff.smoke.test.ts` (`pnpm perf`, manual)                          |
| Hostile CSV refusal            | one discarded declaration pin, peak ~225 MB                               | ≤ 2 canonicalisations; process peak < 1 GiB                                | `cliff.smoke.test.ts` (`pnpm perf`, manual)                          |
| Published bundled bytes        | one `size-limit` entry per door, gzip, measured + 3 %                     | Every door inside its limit                                                | `pnpm size:check` (CI `checks (Node 26)` + `publish.yml` `verify`)   |
| Published module closure       | Per-door raw and gzip; 3 % headroom on the one ceiling this tool holds    | Every graph ceiling; every door in the size-limit config                   | `test/packaging/size-budget.test.ts`                                 |
| Client bundle contents         | —                                                                         | 0 compiler/builder markers; source maps scanned too                        | `verify-client-bundle` (`browser checks (Chromium)` + `Expo export`) |

The distributions — `compile` medians 131/268 ms at 500/300 and 1,000/600, `evaluate` 2.0 ms at
1,000 fields, 179 ms over 100,000 rows, keystroke medians 0.64/1.25 ms at 500/1,000 controls — are
in `BENCH.md`. They are evidence for a person reading them; `pnpm bench` asserts nothing.

### 4.2 Not yet measured

| Budget that is missing                            | Why it matters                                                                                                                                                                                                                  | What it would take                                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Evaluation memory ceiling per call                | Compile RSS and the largest legal dataset are gated; a report and its canonical text per call are not                                                                                                                           | `--expose-gc` heap delta over 51 evaluates, a per-shape ceiling, and a failure that prints the delta                 |
| First-load bundle size per adoption level         | `size-limit` measures each door; it does not measure a consumer's assembled app                                                                                                                                                 | A Vite build of a level-0 and a level-3 consumer, gzip size measured, one ceiling per level                          |
| Compile-time growth as a _ratio_                  | The 20× size range proves linearity in bytes, not in time                                                                                                                                                                       | A ratio gate (e.g. 1,000-field ≤ 6× 500-field p50) with a variance guard; risky until runner variance is known       |
| Interaction-to-next-paint (INP) in a real browser | The React lanes are DOM-free or jsdom, and say so                                                                                                                                                                               | A stable lab runner, a 500-control page, 30 keystrokes, a recorded baseline and a generous ceiling                   |
| React `FormStore.publish` commit overhead         | `form.bench.ts` and `keystroke.smoke.test.ts` measure the runtime engine session alone, while `render-budget.test.tsx` bounds React render counts, leaving `FormStore.publish` snapshot work between them uncounted and untimed | A counted hook on `FormStore.publish` or a dedicated store-commit benchmark over the 500- and 1,000-control fixtures |
| Hermes/device evaluation latency                  | The parity lane proves bytes, not time                                                                                                                                                                                          | A device or emulator benchmark in the mobile example, reported, not gated initially                                  |

## 5. Flexibility and extensibility — the seams, and the test that proves each

The full seam matrix is `extensibility.md` and the rung graph is `adoption-ladder.md`; this table is
the gate view of both. A seam with no test is a claim. Both reference renderers
(`@azx-pbc/axiom-web` and `@azx-pbc/axiom-native`) are **shipped** packages.

| Seam                                            | What a host may do                                                     | Proof                                                                                                                                                                                                   | Status                                                  |
| ----------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `LookupPort` (`EvaluationEnv.lookup`)           | Bring its own table store, and its provenance is recorded the same way | `test/usability/extension-points.test.ts` (host store + audit row)                                                                                                                                      | Enforced                                                |
| Document locales                                | Add a locale by declaring it and its messages; no locale database      | `extension-points.test.ts`; `test/a11y/i18n.test.ts`                                                                                                                                                    | Enforced                                                |
| `renderLayout` nodes                            | Paint any control from the host-neutral `RenderControlNode`            | `extension-points.test.ts`; `test/a11y/host.ts`                                                                                                                                                         | Enforced                                                |
| A new control **kind**                          | Refused: the vocabulary is closed in the compiler                      | `extension-points.test.ts`, fourth case                                                                                                                                                                 | Enforced (refusal)                                      |
| `ControlComponents` slot map                    | Replace the rendering of a declared control                            | `packages/web/src/__tests__/components-slot.test.tsx`; `packages/native/src/__tests__/`                                                                                                                 | Enforced                                                |
| `LayoutComponents` slot map                     | Replace a container and keep the adapter's rendered children           | `packages/web/dist/render/layout.d.ts` and `packages/native/dist/render/layout.d.ts` ship it; no web test mounts a container slot                                                                       | **Partial**                                             |
| `optionSources`                                 | Load options for the current principal, with cancellation              | `packages/react/src/__tests__/async-options-hooks.test.tsx`                                                                                                                                             | Enforced                                                |
| `valueDisplay`, `maskedDisplay`                 | Own every piece of display text the library refuses to invent          | `display-port.test.tsx`; `test/a11y/i18n-react.test.tsx`                                                                                                                                                | Enforced                                                |
| `idFactory`                                     | Deterministic ids for `assigned` rows                                  | `assigned-row-determinism.test.tsx`; `ids.test.tsx`                                                                                                                                                     | Enforced                                                |
| `FormCopy` / `HostCopy` / `HostActions`         | Nine-locale copy and capture contracts across web and native           | `@azx-pbc/axiom-web` exports `FormCopy`/`HostActions` and `@azx-pbc/axiom-native` exports `HostCopy` (`./copy`) and `HostActions`; `test/a11y/copy-parity.test.ts` gates parity across all nine locales | **Partial (separate per-renderer types, parity gated)** |
| Store injection (`FormProviderWithStoreProps`)  | Keep a session above a route, or drive it from a non-React store       | Proposed in `layers.md` §4.3; `FormProvider` constructs its own store                                                                                                                                   | **Absent**                                              |
| Opt-in editor package (`@azx-pbc/axiom-editor`) | Ship a tray, canvas and rail with a kit, for a host that wants one     | Designed follow-up, `layers.md` §4.6; the shell is host code today (`examples/studio/src/editor`)                                                                                                       | **Absent by design**                                    |
| Access overlay / projection                     | Resolve presentation from the host's own RBAC                          | `test/security/access-algebra.test.ts`; `test/property/access-narrowing.test.ts`                                                                                                                        | Enforced                                                |
| `runtime/wire` door                             | Validate a stored artifact without the engine graph                    | Proposed in `layers.md` §2.3; `test/packaging/lowest-level.test.ts` pins the root as the only door                                                                                                      | **Absent**                                              |

**The adoption ladder, with the proof for each rung:** level 0
`test/packaging/lowest-level.test.ts`; level 1 `test/usability/first-integration.test.ts`; level 2
`test/corpus/vector-parity.test.ts` + `test/assurance`; level 3 `test/a11y/*` +
`packages/react/src/__tests__/react-compiler.test.ts`; level 4
`packages/web/src/__tests__/` + `test/packaging/ladder.test.ts`; level 5 **Shipped**
(`@azx-pbc/axiom-native`, `packages/native/src/__tests__/` + `examples/mobile-rn-expo` mounted-device
suite); level 6 `test/property/builder-roundtrip.test.ts`; level 7 `test/studio-app.test.ts`; level 8
the persona lane. A composition package `@azx-pbc/axiom` joins levels 0 and 3 under one import; it
adds no renderer and is not a new rung. The dependency direction between rungs is
`test/packaging/layers.test.ts`.

**The narrow seam, stated exactly.** JSON Forms keys a renderer by a tester over schema and UI
schema; Axiom keys `ControlComponents` by `Control | 'signature' | 'media'`
(`packages/web/src/controls.tsx`). That means a host can replace a control the artifact declares, but
cannot claim a shape the compiler never admitted, cannot rank a fallback for an unknown control, and
— because a computed or masked binding refuses a custom slot — cannot replace its rendering. The
first two are deliberate; the third is a product decision worth revisiting.

## 6. Usability and polish

| Guarantee                                                                     | Mechanism                                                                                                                                                                                                 | Metric and threshold                                                                                                                                                                                                                                     | Where                                                                    | Status       |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------ |
| A member of the public can open, fill, err, correct and submit                | `test/personas/suites/homeowner.spec.ts` (390×844)                                                                                                                                                        | Journey passes; no horizontal scroll; error announced and cleared; receipt hash shown                                                                                                                                                                    | CI `browser checks (Chromium)` + `clean-runner escrow` (`pnpm personas`) | **Enforced** |
| A field technician can work with no signal                                    | `test/personas/suites/contractor.spec.ts`; bundled artifact; offline shell and submission queue                                                                                                           | Artifact opens with 0 requests; draft survives offline reload; queued submission flushes on reconnect                                                                                                                                                    | CI `browser checks (Chromium)` + `clean-runner escrow` (`pnpm personas`) | **Enforced** |
| An operations manager can author and publish                                  | `test/personas/suites/administrator.spec.ts` (1440×900); six owner tasks                                                                                                                                  | Every refusal is a diagnostic row with a jump; publish shows edition and behaviour hash                                                                                                                                                                  | CI `browser checks (Chromium)` + `clean-runner escrow` (`pnpm personas`) | **Enforced** |
| Every control has a name, a description and a state                           | `test/a11y/field-relations.test.tsx`, `ids.test.tsx`, `keyboard-focus.test.tsx`, `live-regions.test.tsx`                                                                                                  | Every binding has a unique `controlId`; error id matches `aria-describedby`; announcements counted, not renders                                                                                                                                          | CI `checks (Node 26)` (`test`)                                           | Enforced     |
| The accessibility tree passes an automated audit                              | `examples/storybook/e2e/a11y.spec.ts` (every story) + `test/personas/suites/filler.spec.ts` (three served screens)                                                                                        | 0 axe violations with the WCAG 2.2 AA tags on every story and on the filler's sign-up, array and branching screens; the failure names the rule id and target node                                                                                        | CI `browser checks (Chromium)` (`browser-storybook`, `browser-personas`) | **Partial**  |
| The bindings invent no English; the web renderer defaults to packaged English | `display-port.test.tsx` (boolean/list render empty), `i18n-react.test.tsx`; `packages/web/src/__tests__/display.test.ts` (English fallback), `host-copy.test.ts`                                          | 0 English fallbacks for boolean/list in the bindings; the renderer's `FormCopyContext` comes from the `en` catalogue and `formCopy(locale)` falls back to it; no package-wide literal scan                                                               | CI `checks (Node 26)` (`test`)                                           | **Partial**  |
| The visual system is one design                                               | `test/packaging/theme-tokens.test.ts` (single canonical owner, no duplicate copy in `form-builder`) + `packages/web/src/__tests__/theme-contract.test.ts` (declared tokens, no hex literal, AA/3:1 pairs) | No second `tokens.css` under `form-builder`; canonical tokens inlined into `form-builder/dist/styles.css`; every `var(--ax-*)` in `base.css` declared; no hex colour in `base.css`; contrast recomputed in both schemes; no `px`/`rem`/`ms` literal scan | CI `checks (Node 26)` (`test`)                                           | **Partial**  |
| A diagnostic says what is wrong, where, and how to repair                     | `diagnostics-usability.test.ts`: the three most common first-document mistakes                                                                                                                            | Code, path, detail and (for authoring) a repair; staged order explained                                                                                                                                                                                  | CI `checks (Node 26)` (`test`)                                           | Enforced     |
| The guides' calls compile as written                                          | `minimal-calls.test.ts`, `naming-and-typing.test.ts` (real `tsc` program)                                                                                                                                 | Every defaulted call typechecks; every warned misuse fails                                                                                                                                                                                               | CI `checks (Node 26)` (`pnpm typecheck`)                                 | Enforced     |

**What axe adds now.** The a11y lane proves the contract the library hands a host: ids, relations,
focus order, live-region churn. It cannot prove contrast, accessible-name computation, or role
validity in a real browser — jsdom has no layout and no accessibility tree. `@axe-core/playwright`
runs in two places: the Storybook sweep over every built story, and the filler persona over the
three served screens it visits (sign-up, the array step and the branching step), with the WCAG 2.2
AA tags and a failure that names the rule id and target node. The remaining work is the other three
persona journeys, whose host chrome the sweep does not touch. It will not catch a bad focus order;
it catches the class of defect a host inherits from the renderer and its own composition.
**Status: partial (filler journey and stories).**

**What the copy gate is.** `test/a11y/copy-parity.test.ts` compares the catalogues that must agree:
the web renderer's nine `FormCopy` locales (`en`, `es`, `fr`, `de`, `ru`, `it`, `zh`, `ar`, `pt` —
key set, arity, and no uncopied English fallback), the Studio's `form` field against that same
object, and `@azx-pbc/axiom-native`'s `HostCopy` (`./copy`) shared keys against the web reference's
arity and English across all nine locales, with its platform-specific keys asserted absent from
`FormCopy`. What remains absent is the package-wide scan for **new** English string literals in
`packages/react/src` and `packages/form-builder/src` — an allow-listed scan over JSX and returned
strings, as opposed to the catalogue comparison. **Status: partial (catalogues gated, literals
not).**

**What the visual gate would be.** `test/packaging/theme-tokens.test.ts` proves
`@azx-pbc/axiom-web` is the sole owner of `tokens.css`, asserts no duplicate copy exists under
`packages/form-builder`, and verifies that `packages/form-builder/dist/styles.css` inlines every
declared `--ax-*` token. `theme-contract.test.ts` proves every `var(--ax-*)` that `base.css`
references is declared, that `base.css` carries no hex colour, and that the body, boundary and
focus-ring pairs meet their contrast in both schemes. What remains is the `px`/`rem`/`ms` literal
scan outside `tokens.css`, which is the gate that makes "a host can override any token" true for
dimensions as well as colours. **Status: partial.**

## 7. Adoption

| Guarantee                                                        | Mechanism                                                                                                                       | Metric and threshold                                                                                                             | Where                                                  | Status           |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------- |
| A stranger can install and reach a first form                    | `docs/integration/README.md` + `test/usability/first-integration.test.ts`                                                       | The calls execute; **time to first form is not measured**; the guide claims ten minutes, which is prose                          | CI `checks (Node 26)` (`test`)                         | **Not measured** |
| The published names resolve from a registry                      | `.github/workflows/publish.yml` (OIDC Trusted Publishing with Sigstore SLSA provenance across all 8 `@azx-pbc/axiom*` packages) | All 8 packages published on npm (`v0.0.6`+) in topological dependency order with provenance attestation                          | `.github/workflows/publish.yml` (`verify` → `publish`) | **Enforced**     |
| Published artefacts resolve and are complete                     | `test/packaging/package-surface.test.ts` (`pack` listing), `publint`/`attw`, `packed-e2e`                                       | Every door resolves a declaration; every packed member is `dist/`, manifest, README or LICENSE; the packed app compiles and runs | CI `checks (Node 26)` + `clean-runner escrow`          | Enforced         |
| Every documented import is a real door                           | `package-surface.test.ts` compares docs' subpath imports with the exports maps                                                  | 0 documented subpaths that do not resolve                                                                                        | CI `checks (Node 26)` (`test`)                         | Enforced         |
| Documentation links resolve                                      | `pnpm docs:check`; `test/docs/link-integrity.test.ts`; `test/docs/prose-claims.test.ts`                                         | 0 broken relative links or anchors; generated examples byte-exact; prose claims checked against the tree                         | CI `checks (Node 26)`                                  | Enforced         |
| The support floor is true for the runtime we claim               | `test/platform/browser-floor.test.ts`: AST scan + a hostile host with the APIs deleted                                          | 0 ES2024-only APIs in shipped `dist`; every entry runs without them                                                              | CI `checks (Node 26)` (`test`)                         | Enforced         |
| Versions move in lockstep and a skew is refused                  | `test/release/manifest-lockstep.test.ts`, `test/retention/package-skew.test.ts`, `test/retention/unknown-version.test.ts`       | Every package equals the root version; an unknown artifact `exprVersion` is refused                                              | CI `checks (Node 26)` (`test`)                         | Enforced         |
| A stranger can follow the docs without the repository's fixtures | `test/usability/*` resolves built `dist`; the packed e2e installs tarballs                                                      | The packed consumer compiles, evaluates, renders, validates, branches, submits                                                   | CI `clean-runner escrow`                               | Enforced         |

**Install-to-first-form.** The only honest measurement is wall-clock from a clean directory to a
rendered, validated field, installing the published `@azx-pbc/axiom*` packages from npm on a named
machine across five runs and reporting the median. It should also count what a reader actually does:
commands, files created, and lines of host code (the ten-minute claim is really a steps claim). The
packages are live on npm; what remains unmeasured is that timed clean-directory benchmark.

## 8. Structure: the artefact lifecycle and its invariants

One artefact, eight hops. Each hop has one owner, one invariant, and one thing that may never cross
it.

| #   | Hop          | Invariant at this hop                                                                                    | Owner                             | Proved by                                                    | May never cross                                                       |
| --- | ------------ | -------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------- |
| 1   | **Author**   | A draft is a document, never a compiled tree; every command is data and every refusal is a value         | `@azx-pbc/axiom-builder`          | `builder-roundtrip.test.ts`, `review-canonical.test.ts`      | A store that writes a compiled artifact; UI state as the document     |
| 2   | **Validate** | A closed shape is admitted or refused with `code`/`path`/`detail`; a refusal never yields a partial tree | compiler `inspectSchemaDocument`  | `schema-authoring-guardrail.test.ts`                         | A semantic walk over a tree the closed walk has not admitted          |
| 3   | **Compile**  | Pure function of text + options + datasets; client target rewrites server rules to `DEFERRED` stubs      | `@azx-pbc/axiom-compiler`         | `structure.test.ts`, `client-stub`, `artifact-members`       | I/O, React, the builder, `Date`/locale/randomness                     |
| 4   | **Seal**     | Canonical bytes, artifact digest, `behaviorHash`, rule hashes; one source → one artifact                 | compiler + runtime canonical      | `determinism-replay`, `golden-oracle`, `behaviour-hash`      | A stored artifact whose bytes are regenerated by a later build        |
| 5   | **Publish**  | Readiness derives only from executed evidence; environment and `evidenceHash` are named in the report    | compiler `verifyPublishReadiness` | `publish-verify`, adopter flow 02                            | A compile-time claim of readiness; a vector that was never run        |
| 6   | **Evaluate** | No I/O, no clock, no locale, no randomness; one record; four-outcome lattice; budgeted                   | `@azx-pbc/axiom-runtime`          | `offline-no-network`, `resource-abuse`, `determinism-replay` | A callback that formats, fetches, reads a clock, or mutates the input |
| 7   | **Report**   | Canonical, frozen, hashed; blockers name the facts; withheld values absent; provenance complete          | runtime `sealReport`              | `readiness-truth`, `no-disclosure`, `audit-provenance`       | A raw record or authority facts in a loggable report                  |
| 8   | **Submit**   | The projection applies `onHide`; the host re-derives what it acts on; the client verdict is a proposal   | runtime `exportSubmission` + host | `submission-projection`, `withheld-data`                     | A client hash or gate verdict used as authority without re-derivation |

**What may never cross a boundary, and the gate that says so:**

- **The compiler may never enter a client bundle.** `tools/verify-client-bundle.ts`,
  `test/packaging/client-exclusion.test.ts`, the `layers.test.ts` rule table, and the Vite/Expo
  lanes. A build that reaches it fails naming the module.
- **UI may never enter the engine.** `test/packaging/layers.test.ts` (manifest direction) plus
  `.oxlintrc.json`'s one-way graph (source imports). The builder is host-side only.
- **I/O may never enter the evaluator.** `offline-no-network.test.ts` traps nine network APIs at
  run time and scans the emitted graph statically; the worker case proves the same bytes under a
  hostile global.
- **The clock, the locale and randomness may never enter any package.** The linter bans `Date`,
  `performance`, `Intl` and timers; the escrow lane runs under different `TZ`/`LANG` and compares.
- **Host authority may never enter the artifact.** `spec/semantics/access-v1.md` §7; the access
  pair is a type union and a runtime refusal; the artifact carries no principal or role.
- **A raw record may never enter a report or a log by accident.** The report carries the projection
  and the withheld reason, never the value; `withheld-data.test.ts` and `no-disclosure.test.ts`.
- **A custom wire primitive may never enter through a host seam.** The primitive set is a literal
  union in `packages/runtime/src/model/types.ts` and an enum in the metaschema; a new one is a
  metaschema, compiler, reader and report change in one release.
- **A changed v1 meaning may never enter a release.** `expr-lock:check` refuses a moved answer; a
  semantic change is `exprVersion: 2` with the v1 evaluator retained (`test/retention/*`).

## 9. How to add a metric without weakening the plan

1. **Measure first, gate second.** Record the device, the commit and the date beside the number.
2. **Prefer a count or a ratio to a duration.** A wall clock on a shared runner moves by 8×; the
   structural count does not (`test/performance/BENCH.md`).
3. **Set the ceiling from the measurement plus a stated headroom.** Per-door shipped-bytes budgets
   in `.size-limit.ts` (`pnpm size:check`) and the CLI module-graph ceiling in
   `tools/verify-package-size.ts` allow **3 %** headroom above the recorded `measuredBytes` seed
   (rounded up to 0.1 kB, enforced by `test/packaging/size-budget.test.ts`); whole-consumer
   adoption-ladder bundles in `test/packaging/ladder-baseline.json` (`test/packaging/ladder.test.ts`)
   allow up to **10 %** growth over the checked-in minified ESM baseline. The React render baseline
   is 8× a recorded number, and the compile cliffs sit well above p50 to catch complexity
   regressions rather than runner jitter.
4. **Make the failure name the measurement.** "5.1 KiB over a 4.0 KiB ceiling" is actionable; "size
   check failed" is not.
5. **Raising a ceiling is a decision with a reason.** The bundle file records why each ceiling was
   raised; a raised ceiling without a sentence is the gate being deleted quietly.
6. **A metric with no gate is a dashboard.** Say so in the row, as this page does. It is still
   useful; it is not a guarantee.

## 10. The static-analysis boundary

The compiler type checks and constant folds; it does not prove properties. The checks added for
literal arithmetic, range comparisons and contradictory bounds are deliberately small:

- **What is proved.** A literal expression folds to the value evaluation would produce. An integer
  operation whose result leaves `-(2^53 - 1) .. (2^53 - 1)`, a division or modulo by a literal zero,
  and a `between` whose low bound is above its high bound are refusals, because the document can
  never be right. A comparison decided by a built-in's known range, a conjunction or disjunction
  over one field whose literal bounds cannot both hold, a rule or gate item whose condition is a
  literal `false`, and a required field whose own `visibleWhen` can never hold are warnings, because
  the document compiles and the author probably meant something else. A literal code outside the
  option domain of the member it is compared with or written into is a refusal.
- **What is not proved.** No pass reasons over unbounded inputs, enumerates a value domain, or
  proves a property for every record. No pass assumes one rule's condition holds while checking
  another, and no pass follows a value through a computed field. There is no solver, no fixpoint
  engine and no general abstract-domain library: the range facts are a short table beside the type
  checker and the contradiction walk reads only the direct comparisons of one path.
- **Late binding is checked at the boundary.** A host can supply a context root, a dataset cell or an
  option code that contradicts its declaration. That is a host bug, not a form error: it is caught
  where the value enters a typed slot, reported as `LATE_BOUND_TYPE_MISMATCH` with the operand path,
  the declared domain, the received domain and `origin: 'host'`, and the rule that read it stays
  `UNKNOWN`. The compiler cannot prove it statically because the value does not exist until the host
  supplies it; the host should log the diagnostic rather than asking the respondent to repair a form
  they cannot see.

A future check that needs a value domain, cross-rule assumptions or a satisfiability search is a
different design, not an extension of this one. The `spec/semantics/expr-v1.md` clauses named by
each code are the normative statement; this section only fixes the boundary so the next reader does
not assume more than the compiler proves.

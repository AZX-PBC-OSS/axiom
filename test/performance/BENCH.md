# The performance lane

Three standard tools, each answering one question, and no hand-rolled timing harness:

```sh
pnpm bench        # `vitest bench`: the distributions, for a person reading them
pnpm perf         # the five scale cliffs (`cliff.smoke.test.ts`), run serially as a manual lane
pnpm perf:all     # all five `*.smoke.test.ts` files (cliffs + manual observations) on a quiet host
pnpm size:check   # `size-limit`: the shipped-bytes budget for every published door
pnpm test         # the structural counts (`test/performance/structure.test.ts`)
```

`test/performance/fixtures.ts` owns every document, record and session these lanes measure, so a
benchmark, the structural suite and the cliff lane cannot drift into three near-copies of one
shape. Nothing in it times anything.

## What each lane is for

- **`pnpm bench`** runs `test/performance/*.bench.ts` under Vitest's benchmark runner (tinybench).
  It prints ops/sec, min/max/mean and the p75/p99 percentiles per bench, and one extra line with
  the median and p75 in milliseconds. Distributions are evidence, not a gate: a p50 on a shared
  runner says as much about the runner as about the code.
- **`pnpm perf`** runs `test/performance/cliff.smoke.test.ts` in one worker, with coverage off,
  from `vitest.performance.config.ts`. It is a manual serial cliff lane asserting five
  order-of-magnitude ceilings (compile 500/300, the 100,000-row aggregate, the decision-ceiling
  refusal, and the hostile 100,000-row CSV and JSON datasets' process peaks), and the file states
  why each is a cliff and not a budget.
- **`pnpm perf:all`** runs all five `test/performance/*.smoke.test.ts` files serially under
  `vitest.performance.config.ts`: the five scale cliffs plus six explicit observations
  (`memory.smoke.test.ts` measuring both `entryBoundLegalDataset` at 50,000 x 4 and
  `wideLegalDataset` at 2,000 x 256, `offline.smoke.test.ts` offline cold read,
  `keystroke.smoke.test.ts` 1,000-control engine-session keystroke p50/p95, and
  `compile-share.smoke.test.ts` closed-metaschema compile-share floor at 500/300 and 1,000/600).
  Both `pnpm perf` and `pnpm perf:all` are run manually on a quiet host rather than in CI or
  release workflows because CPU and wall-clock timings move under host contention.
- **`pnpm test`** runs `test/performance/structure.test.ts` in the ordinary suite. Every number
  there is a count, a digest or a byte length — machine-independent work that a change cannot
  quietly multiply. The default suite excludes `*.smoke.test.ts`, because a wall clock beside a
  parallel worker's build measures the runner.
- **`pnpm size:check`** reads `.size-limit.ts`. `tools/verify-package-size.ts` keeps the
  architecture questions — which modules a door reaches, the YAML parser staying out of the JSON
  compile path, the manifest agreeing with what shipped — and its byte ceiling only for the Node
  bin `size-limit` cannot bundle.

## The document families

`fixtures.ts` builds four families from functions at stated sizes, so a growth curve is a
difference of one family rather than of unrelated shapes.

| Fixture         | Shape                                                                                                                                                                                                                                                                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Acceptance form | 500 fields (498 scalars, two record arrays), 300 rules — 235 field `validate` (about half cross-field), 20 `visible`, 20 `required`, 20 item rules, two array aggregates, one decision-table lookup, a 10-item gate and a screen. The record fills every scalar and gives the arrays 20 and 15 rows: 630 decisions, a 212 KB canonical report. |
| Flat family     | `flatScaleDocument(fields, rules)`: decimal fields and `validate` rules, alternating single-field and cross-field expressions. Used at 50/30, 200/120, 500/300 and 1,000/600.                                                                                                                                                                  |
| Engine shapes   | One array of 100,000 integer rows under one record-scope aggregate; one 1,000-field / 300-rule document whose rules are the smallest expression the language admits.                                                                                                                                                                           |
| React fixtures  | One section, one control and one rule per field at 500 and 1,000 controls, plus a compute rule and a cross-field validate rule so a keystroke moves a binding and the summary.                                                                                                                                                                 |

## Benchmarks

`pnpm bench` measures: `compile` at 500/300 and 1,000/600; `evaluate` at 1,000 fields/300 rules
and over 100,000 rows; one engine-session keystroke (`form.bench.ts`, runtime engine alone without
mounting React or `FormStore`) at 500 and 1,000 controls; and `renderToStaticMarkup` (and,
separately, a jsdom client mount that actually subscribes) at both control counts.

Recorded on an Apple M4 Max, Node 26.13.0, 2026-11-24, on a machine also running other work;
treat the medians as context and the structure counts as the claim:

| Bench                                  | Median  | p75     |
| -------------------------------------- | ------- | ------- |
| `compile` 500 fields / 300 rules       | 131 ms  | 141 ms  |
| `compile` 1,000 fields / 600 rules     | 268 ms  | 296 ms  |
| `evaluate` 1,000 fields / 300 rules    | 2.0 ms  | 2.1 ms  |
| `evaluate` 100,000 rows, one aggregate | 179 ms  | 183 ms  |
| keystroke, 500 controls                | 0.64 ms | 0.72 ms |
| keystroke, 1,000 controls              | 1.25 ms | 1.37 ms |
| `renderToStaticMarkup`, 500 controls   | 15.0 ms | 18.8 ms |
| `renderToStaticMarkup`, 1,000 controls | 26.7 ms | 28.6 ms |
| jsdom client mount, 500 controls       | 39.4 ms | 61.8 ms |
| jsdom client mount, 1,000 controls     | 51.6 ms | 54.8 ms |

The mount rows were recorded on a more loaded run than the first six (load average 70 rather than
25), so read them as the same order of magnitude, not as a comparison of server and client render.

The compile numbers are dominated by the closed-metaschema walk, which runs twice per compile:
once over the authored document and once over the composed artifact. `structure.test.ts` pins that
as a count (`metaschemaValidations === 2`), so a third walk fails on any machine, not as a slower
benchmark nobody reads.

## The cliffs

| Cliff                                          | Ceiling            | Why it is a cliff                                                                                                              |
| ---------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `compile` 500 fields / 300 rules               | 1,000 ms CPU       | A per-field x per-rule loop lands in the minutes; the measured CPU time is 120 to 160 ms even when the host is heavily loaded. |
| `evaluate` one aggregate over 100,000 rows     | 1,500 ms CPU       | Re-validating the record per element, or a second copy per row, is a multiple; the measured aggregate is around 120 to 180 ms. |
| Refuse a decision-ceiling shape (500,001 rows) | 10,000 ms CPU      | The ledger refuses before allocating row wrappers and report entries; building the report first would exceed this window.      |
| Refuse a hostile 100,000-row CSV               | 1 GiB process peak | Refused with `CSV_BOUNDS` naming row 50,001; a reader that materialised or keyed every row shows as resident memory.           |
| Refuse a hostile 100,000-row JSON dataset      | 1 GiB process peak | Refused with `DATASET_BOUNDS` at `$.rows[50000]` naming row 50,001 before metaschema validation or row keying.                 |

Each threshold is one to two orders of magnitude above the measured cost. The three timings are
the fastest of three runs after an unrecorded pass, measured as CPU time: scheduler wait is the
runner's, and the claim is about the work. A runner thirty times slower passes; a complexity
regression does not.

## Manual smoke observations (`pnpm perf:all`)

Recorded on Apple M4 Max, Node 26.14.0, 2026-12-08 (all 5 smoke files, 11 tests passed):

| Observation                                         | Measured                                             | Ceiling                            |
| --------------------------------------------------- | ---------------------------------------------------- | ---------------------------------- |
| `entryBoundLegalDataset` (50,000 x 4, 1.50 MiB CSV) | 2,273 ms compile; +191 MiB RSS; 327 MiB peak         | Peak < 1 GiB; RSS growth < 512 MiB |
| `wideLegalDataset` (2,000 x 256, 14.03 MiB CSV)     | 6,744 ms compile; +206 MiB RSS; 546 MiB peak         | Peak < 1 GiB; RSS growth < 512 MiB |
| Offline cold read + admit + evaluate (300 fields)   | 6.69 ms p50; 59.56 ms p95; 61.85 ms max (20 samples) | p95 <= 1,000 ms                    |
| Keystroke (1,000 controls)                          | 1.76 ms p50; 9.39 ms p95 (30 samples)                | p50 <= 10 ms; p95 <= 20 ms         |
| Metaschema compile share (500/300 and 1,000/600)    | 92% (34% stage 1 + 58% emission) and 89% (30% + 59%) | Share > 0.5 and < 1.4              |

## The structural counts

`structure.test.ts` pins, on any machine:

- the artifact's declared fields and rules at all five shapes, and expression-node counts of 120,
  480, 1,200 and 2,400;
- artifact bytes per declared field-or-rule within 1.5x across a 20x size range (the linearity pin);
- `metaschemaValidations` 2, `behaviourDerivations` 1, restricted canonicalisations `rules + 1`;
- one distinct artifact from 100 compiles;
- 50 diagnostics per bad document, in document order, stable across compiles;
- the acceptance shape's 630 decisions, published node budget, 412 validations and four
  restricted canonicalisations;
- the dataset bounds: a 50,000-row CSV table compiles with at most `rows + 3` canonicalisations, a
  100,000-row CSV file is refused with `CSV_BOUNDS` naming row 50001 at at most 2 canonicalisations,
  and a 100,000-row JSON dataset is refused with `DATASET_BOUNDS` at `$.rows[50000]` naming row
  50001 with 0 canonicalisations;
- the engine's one decision over 100,000 rows, and 300 decisions over 1,000 fields.

## Limits

These are desktop numbers. They do not show a four-year-old tablet meets 100 ms to a field error
or 50 ms for 500 fields and 300 rules. A tablet runs a different JavaScript engine, at a lower
clock, with its own thermal and memory limits. A host must measure on the target device:

1. the same document through its own path — framework render, validation wiring, style, layout
   and paint — not `evaluate` alone;
2. interaction-to-next-paint after one keystroke, with the device warm and the artifact prepared;
3. the record sizes the deployment actually carries; item-rule fan-out grows with rows.

Nothing in this lane decides evaluation semantics; it only observes.

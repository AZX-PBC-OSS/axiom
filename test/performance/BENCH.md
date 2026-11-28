# The performance lane

Three standard tools, each answering one question, and no hand-rolled timing harness:

```sh
pnpm bench        # `vitest bench`: the distributions, for a person reading them
pnpm perf         # the four scale cliffs (`cliff.smoke.test.ts`), serially, in the release gate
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
  from `vitest.performance.config.ts`. It asserts four order-of-magnitude ceilings (compile
  500/300, the 100,000-row aggregate, the decision-ceiling refusal and the hostile dataset's
  process peak) in the release workflow, and the file states why each is a cliff and not a budget.
- **`pnpm perf:all`** runs all five `test/performance/*.smoke.test.ts` files serially under
  `vitest.performance.config.ts`: the four release cliffs plus the four explicit observations
  (`memory.smoke.test.ts` largest legal dataset, `offline.smoke.test.ts` offline cold read,
  `keystroke.smoke.test.ts` 1,000-control engine-session keystroke p50/p95, and
  `compile-share.smoke.test.ts` closed-metaschema compile-share floor). Those four observations are
  run explicitly on a quiet host rather than in the release gate because wall-clock timings move
  under host contention.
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

| Cliff                                          | Ceiling            | Why it is a cliff                                                                                                             |
| ---------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `compile` 500 fields / 300 rules               | 1,000 ms CPU       | A per-field × per-rule loop lands in the minutes; the measured CPU time is 120–160 ms even when the host is heavily loaded.   |
| `evaluate` one aggregate over 100,000 rows     | 1,500 ms CPU       | Re-validating the record per element, or a second copy per row, is a multiple; the measured aggregate is around 120–180 ms.   |
| Refuse a decision-ceiling shape (500,001 rows) | 2,000 ms CPU       | The ledger refuses before allocating a result per row; a refusal that built the report first would not finish in this window. |
| Refuse a hostile 100,000-row CSV               | 1 GiB process peak | A reader that materialised the file, or a refusal that keyed its rows, shows as resident memory.                              |

Each threshold is one to two orders of magnitude above the measured cost. The three timings are
the fastest of three runs after an unrecorded pass, measured as CPU time: scheduler wait is the
runner's, and the claim is about the work. A runner thirty times slower passes; a complexity
regression does not.

## The structural counts

`structure.test.ts` pins, on any machine:

- the artifact's declared fields and rules at all five shapes, and expression-node counts of 120,
  480, 1,200 and 2,400;
- artifact bytes per declared field-or-rule within 1.5× across a 20× size range — the linearity pin;
- `metaschemaValidations` 2, `behaviourDerivations` 1, restricted canonicalisations `rules + 1`;
- one distinct artifact from 100 compiles;
- 50 diagnostics per bad document, in document order, stable across compiles;
- the acceptance shape's 630 decisions, published node budget, 412 validations and four
  restricted canonicalisations;
- the CSV bound: a 1,000-row table compiles with at most `rows + 3` canonicalisations, and a
  100,000-row file is refused with `CSV_BOUNDS` naming row 1001 at at most 2;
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

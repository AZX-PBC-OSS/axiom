# Scale benchmark and the cost budget

`src/bench.ts` is a manual benchmark, not a test. It builds a 501-field artifact with a
twelve-rule item form, a simple aggregate and eight field rules, then measures prepare,
evaluate, report hash and submission over 20 and 30,000 rows. It fails on counts — decisions,
diagnostics, AST visits against the published budget, canonicalisations, wire validations and a
coarse heap ceiling — never on a stopwatch.

```sh
pnpm typecheck
pnpm exec tsx examples/engine-node/src/bench.ts
AXIOM_BENCH_ROWS=20000 pnpm exec tsx examples/engine-node/src/bench.ts
```

## Budget arithmetic

One counter for the whole evaluation made scale a correctness defect: the first rules spent
the allowance and later rows were reported `UNKNOWN`. The budget is now per rule, scaled by
the rows the record declares, with an absolute ceiling as the hostile-artifact backstop.

| Bound                        | Value       | What it buys                                                                       |
| ---------------------------- | ----------- | ---------------------------------------------------------------------------------- |
| `BASE_RULE_NODES`            | 1,000,000   | One rule's allowance at any scale (the published million-node bound).              |
| `NODE_ALLOWANCE_PER_ROW`     | 128         | Visits per additional declared row; the scale test's 40-conjunct predicate is 121. |
| `MAX_PASS_NODES`             | 128,000,000 | Absolute ceiling however many rules and rows are declared.                         |
| `MIN_COMPREHENSION_ELEMENTS` | 10,000      | The historical cap, kept as the floor for a source no declaration backs.           |
| `MAX_COMPREHENSION_ELEMENTS` | 1,000,000   | Ceiling on the scaled comprehension cap.                                           |

`evaluationBudget(rows, rules)`:

```text
perRule  = max(1_000_000, min(1_000_000, rows) × 128)
total    = min(128_000_000, max(perRule, rules × perRule))
elements = max(10_000, min(1_000_000, rows))
```

| Rows   | Rules | perRule   | total      | elements |
| ------ | ----- | --------- | ---------- | -------- |
| 20     | 21    | 1,000,000 | 21,000,000 | 10,000   |
| 1,000  | 21    | 1,000,000 | 21,000,000 | 10,000   |
| 30,000 | 21    | 3,840,000 | 80,640,000 | 30,000   |

The benchmark's planned visits at 30,000 rows are 3,630,029 (largest rule 300,000), so the
declared form uses 4.5% of the evaluation ceiling. A rule that crosses its allowance is refused, not
truncated, and the report states `COST_BUDGET_EXCEEDED` with `{ limit, dimension }`; the
comprehension cap follows the declared rows, so a 30,000-row aggregate is legal instead of
failing closed as an `ENGINE_ERROR`.

## Before and after

Measured on the same machine, same artifact, same script. The "before" tree is the parent
commit; the 30,000-row run could not complete. The "after" column was re-measured on 2026-11-23
(Apple M4 Max, Node 26.13.0) because it had drifted from the tree it was taken on: the numbers
below are two consecutive runs of the current tree, and `AXIOM_BENCH_ROWS=1000` names the
1,000-row run this benchmark already supports.

| Case                                 | Before                                                   | After                                                          |
| ------------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------- |
| 30,000 rows, 12 item rules + aggreg. | 250,007 `UNKNOWN`, `ENGINE_ERROR` diagnostics, no report | 360,009 results, 0 `UNKNOWN`, 0 diagnostics                    |
| 1,000 rows, evaluate                 | 115.12 ms                                                | 82–85 ms (two runs)                                            |
| 1,000 rows, report canonicalisation  | 58.41 ms                                                 | 41 ms (two runs)                                               |
| 30,000 rows, evaluate                | refused                                                  | 3.08–3.13 s                                                    |
| 30,000 rows, report canonicalisation | refused                                                  | 1.32–1.34 s                                                    |
| 30,000 rows, submission              | refused                                                  | 3.15–3.37 s                                                    |
| 30,000 rows, canonicalisations       | n/a                                                      | 0 in evaluate, 0 in the hash step, 22 while preparing 21 rules |

The non-hash evaluation work at 1,000 rows fell from about 56.7 ms to 45.3 ms (≈20%) after
memoising the per-element declaration/domain walk, the expression evaluator's path segments
and the `evaluateExpr` field index.

Dependency inspection, measured over a chain of computed writers on a fresh artifact:

| Writers | Quadratic ready-set scan | Ready-set heap | First `inspectDeps` | Cached `inspectDeps` |
| ------- | ------------------------ | -------------- | ------------------- | -------------------- |
| 64      | 0.083 ms                 | 0.012 ms       | 1.16 ms             | 0.05 µs              |
| 256     | 0.653 ms                 | 0.041 ms       | 1.35 ms             | 0.04 µs              |
| 512     | 2.467 ms                 | 0.058 ms       | 2.34 ms             | 0.04 µs              |
| 1,024   | 7.305 ms                 | 0.100 ms       | 3.38 ms             | 0.04 µs              |

A 500-field `indexFields` build is 8.9 µs; `evaluateExpr` now builds it once per declaration
set instead of once per guard call.

## Report-hash floor

Sealing a report hashes the engine's own body through `canonicalizeOwned`, the trusted entry.
Every leaf has already crossed a boundary that validated it — a record value through the wire
reader, a writer's result against its target declaration, an identifier through the compiler —
so the defensive copy that proves the restricted profile for an untrusted value is work the
seal does not repeat. The report contract still fixes the bytes, and the digest is still
SHA-256 over them.

Over the 30,000-row report (about 108 MB of canonical JSON), the bench's phases on one machine.
The two phases the bench prints were re-measured on 2026-11-23 (Apple M4 Max, Node 26.13.0); the
`restricted entry` phase the bench does not run is the earlier figure and is marked as such:

| Phase                                                         | Time                  |
| ------------------------------------------------------------- | --------------------- |
| `canonicalizeOwned` (RFC 8785 text, no profile copy)          | 1.32–1.34 s           |
| restricted entry over the same report (copy + text)           | 2,315 ms (not re-run) |
| evaluate whole pass (rule work, report assembly and the seal) | 3.08–3.13 s           |

The seal's measured cost on the 100-field / 50-rule / 50-row form is a 30,778-byte canonical
report sealed in 349–352 µs at p50 (`bench-interactive.ts`: `reportBytes`, `sealMs.p50`, three
runs on the machine named above). `sealMs` is `engine.report()` on a fresh commit — the canonical
text, the SHA-256 and the freeze — and the restricted canonicalisation the page would print is
produced outside the sampled window. Before the trusted seal entry landed this metric timed
`canonicalizeRestricted(engine.report())`, which pays the profile copy the seal deliberately does
not: it reported ≈780 µs at p50 and 2.79 MB allocated per seal, against 1.37–1.64 MB now. The
earlier entry here stated 60,776 bytes for the same form, which was twice the measured size and
is corrected; the component split recorded against it — text 284 µs, SHA-256 215 µs, freeze walk
52 µs, restricted entry 581 µs over the same body — was not re-derived for this correction.

The canonical text and the digest are the floor: the report contract fixes the bytes and the
digest is the report's identity. Streamed canonicalisation and hashing (one traversal, no
108 MB intermediate string) is the follow-up that would move this figure; it is a change to
the canonicaliser, not to evaluation.

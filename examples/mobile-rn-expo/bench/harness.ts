/**
 * Runs the mobile scale screen and records what a stopwatch and the heap observed.
 *
 * The screen itself (`../src/bench/screen.ts`) is pure and counted: 500 fields, one 20-row
 * record, one 30,000-item list, one render pass. This harness adds the observations a device lane
 * records but must not gate on — p50/p95 of a render pass and the peak RSS of the process —
 * because those numbers are what the deferred SQLite `LookupPort` decision
 * (`references/axiom-v0-blueprint.md` §6.2, "M2 real-device Android benchmark shows
 * `MemoryLookupStore` exceeds the agreed RSS/GC budget") is judged against.
 *
 * It lives outside `src/` because a measurement is not a client module: the app's own project
 * typechecks `src/` with no ambient host types, and this file reads a Node clock and the heap.
 * `tsconfig.bench.json` is the project that checks it.
 *
 * Run it with `pnpm --dir examples/mobile-rn-expo run bench`.
 */
import { runBenchScreen } from '../src/bench/screen.js';

const WARM_PASSES = 5;
const SAMPLES = 25;

/** The nearest-rank percentile, so a recorded number is a sample rather than an interpolation. */
function percentile(samples: readonly number[], fraction: number): number {
  const sorted = [...samples].sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)] ?? 0;
}

const counted = runBenchScreen();
for (let pass = 0; pass < WARM_PASSES; pass += 1) runBenchScreen();

const samples: number[] = [];
for (let sample = 0; sample < SAMPLES; sample += 1) {
  const started = process.hrtime.bigint();
  runBenchScreen();
  samples.push(Number(process.hrtime.bigint() - started) / 1e6);
}

const report = {
  screen: 'mobile-scale',
  // The Node-side walk. The mounted counts — 504 painted controls, 20 painted rows, one list
  // control — are observed in `native/bench-mount.test.tsx`; this harness cannot mount a screen.
  counted,
  observed: {
    passMs: {
      p50: Number(percentile(samples, 0.5).toFixed(3)),
      p95: Number(percentile(samples, 0.95).toFixed(3)),
    },
    peakRssBytes: process.memoryUsage().rss,
  },
  upgradeTrigger: {
    decision: 'SQLite LookupPort adapter',
    condition:
      'M2 real-device Android benchmark shows MemoryLookupStore exceeds the agreed RSS/GC budget',
    source: 'references/axiom-v0-blueprint.md §6.2',
  },
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);

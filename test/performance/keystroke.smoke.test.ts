import { describe, expect, it } from 'vitest';
import { engineOf, keystroke } from './fixtures.js';

/**
 * The 1,000-control engine-session keystroke's p50/p95, on the incremental session path a control uses.
 *
 * The review named this benchmark as missing: the acceptance shape measured a *stateless*
 * re-derive with one value moved, which is not what a keystroke commits. This runs one
 * `setValue`, then the edited binding, the two bindings its rules read and the form summary, on
 * the runtime engine session alone (without mounting React or constructing `FormStore`).
 * `form.bench.ts` measures the same engine-session path through tinybench and prints p50/p75;
 * this file reports the p95 and checks it on a quiet host via `pnpm perf:all` (an explicit
 * observation lane, distinct from the manual `pnpm perf` cliff lane, because host contention moves
 * wall-clock p95) and is excluded from the default suite and from coverage.
 *
 * Measured on 2026-11-24 in this isolated lane: p50 0.97 ms / p95 2.25 ms on a loaded desktop,
 * 0.98 ms p95 on the quiet recording. The ceilings are ten and twenty milliseconds, an order of
 * magnitude above the quiet figure. That is tight enough to fail if this file is ever collected
 * beside the default suite's coverage run — the reading there was 51.2 ms — and loose enough for
 * a quiet runner's collector. A red reading on a quiet run is a regression to report; the
 * ceilings are not raised to absorb a busy host.
 */

const KEYSTROKE_P50_CEILING_MILLIS = 10;
const KEYSTROKE_P95_CEILING_MILLIS = 20;

const WARMUPS = 5;
const SAMPLES = 30;

/** The nearest-rank percentile of a sample set, which needs no interpolation to be honest. */
function percentile(samples: readonly number[], fraction: number): number {
  const sorted = [...samples].sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)] ?? 0;
}

describe('the 1,000-control keystroke', { timeout: 120_000 }, () => {
  it('keeps p50 and p95 inside the recorded ceilings', () => {
    const engine = engineOf(1_000);
    for (let index = 0; index < WARMUPS; index += 1) {
      keystroke(engine, String(10 + index), 1_000);
    }
    const times: number[] = [];
    for (let index = 0; index < SAMPLES; index += 1) {
      const started = performance.now();
      keystroke(engine, String(10 + ((index + WARMUPS) % 89)), 1_000);
      times.push(performance.now() - started);
    }
    const p50 = percentile(times, 0.5);
    const p95 = percentile(times, 0.95);
    process.stdout.write(
      `\nkeystroke 1,000 controls: p50 ${p50.toFixed(3)} ms, p95 ${p95.toFixed(3)} ms ` +
        `(min ${Math.min(...times).toFixed(3)} ms, max ${Math.max(...times).toFixed(3)} ms ` +
        `over ${String(SAMPLES)} samples)\n`,
    );
    expect(
      p50,
      `keystroke p50 ${p50.toFixed(3)} ms over a ${String(KEYSTROKE_P50_CEILING_MILLIS)} ms ceiling`,
    ).toBeLessThanOrEqual(KEYSTROKE_P50_CEILING_MILLIS);
    expect(
      p95,
      `keystroke p95 ${p95.toFixed(3)} ms over a ${String(KEYSTROKE_P95_CEILING_MILLIS)} ms ceiling`,
    ).toBeLessThanOrEqual(KEYSTROKE_P95_CEILING_MILLIS);
  });
});

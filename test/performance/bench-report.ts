/**
 * One line per benchmark: the median and p75 latency, in milliseconds.
 *
 * Vitest's benchmark table prints p75, p99 and the rest but not the median, and the lane's
 * recorded numbers are medians. Printing the two together keeps a run self-describing without a
 * second harness: `latency.p50` is the median tinybench already computed, not a number this file
 * derives.
 */
export interface BenchLatency {
  readonly p50: number;
  readonly p75: number;
  readonly samplesCount: number;
}

/** Writes `label: median … ms, p75 … ms (n samples)` to stdout, where a bench run is read. */
export function reportBench(label: string, result: { readonly latency: BenchLatency }): void {
  const { p50, p75, samplesCount } = result.latency;
  process.stdout.write(
    `bench ${label}: median ${p50.toFixed(3)} ms, p75 ${p75.toFixed(3)} ms (${String(samplesCount)} samples)\n`,
  );
}

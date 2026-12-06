/**
 * Allocation evidence for one operation, measured by the engine's own allocator.
 *
 * `process.memoryUsage().heapUsed` is *live* memory, not allocation: bytes allocated and collected
 * inside the measured window leave no growth behind, so a heap delta reports the wrong quantity
 * and a regression that allocates more per keystroke can hide in it. The sampling heap profiler
 * counts allocations instead — with `includeObjectsCollectedBy*GC`, objects collected during the
 * window are kept in the profile — so the summed `selfSize` estimates the bytes the window
 * allocated, collected or not.
 *
 * The estimate is sampled, so it is an observation rather than a gate: `INTERACTIVE_BUDGET` counts
 * what the keystroke path costs, and this says how much memory it takes to pay it. Both are
 * printed, and the workload measured is the product's own.
 */
import { Session } from 'node:inspector';

/** The bytes between samples: small enough to follow one keystroke, large enough to be cheap. */
const SAMPLING_INTERVAL = 4096;

/** One node of a sampling profile, as far as this module reads it. */
interface SamplingNode {
  readonly selfSize: number;
  readonly children?: readonly SamplingNode[];
}

/** One measured operation: what it returned, and the bytes it is estimated to have allocated. */
export interface AllocationMeasurement<T> {
  readonly result: T;
  readonly allocatedBytes: number;
}

/** The allocator as one operation at a time: start sampling, run, stop and sum. */
export interface AllocationMonitor {
  measure<T>(operation: () => T): Promise<AllocationMeasurement<T>>;
  close(): void;
}

function isSamplingNode(value: unknown): value is SamplingNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    'selfSize' in value &&
    typeof value.selfSize === 'number'
  );
}

/** Every sampled byte in the profile one `stopSampling` answer carries, walked from its head. */
function sampledBytes(answer: unknown): number {
  if (typeof answer !== 'object' || answer === null || !('profile' in answer)) {
    throw new Error('the heap profiler returned no profile');
  }
  const profile: unknown = answer.profile;
  if (typeof profile !== 'object' || profile === null || !('head' in profile)) {
    throw new Error('the heap profiler returned no profile root');
  }
  const head: unknown = profile.head;
  if (!isSamplingNode(head)) throw new Error('the heap profiler returned no profile root');
  let total = 0;
  const walk = (node: SamplingNode): void => {
    total += node.selfSize;
    for (const child of node.children ?? []) walk(child);
  };
  walk(head);
  return total;
}

/** One operation's answer, kept apart from the profile so a throw still stops the sampler. */
type OperationOutcome<T> =
  | { readonly kind: 'value'; readonly result: T }
  | { readonly kind: 'failed'; readonly cause: unknown };

/**
 * Opens the profiler, or fails loudly when this runtime has none.
 *
 * A benchmark that silently reported zero allocations because the profiler was unavailable would
 * be worse than one that reports none because it was never asked.
 */
export async function openAllocationMonitor(): Promise<AllocationMonitor> {
  const session = new Session();
  session.connect();
  const post = (method: string, params: Readonly<Record<string, unknown>> = {}) =>
    new Promise<unknown>((resolve, reject) => {
      session.post(method, params, (error: Error | null, result?: unknown) => {
        if (error === null || error === undefined) resolve(result);
        else reject(error);
      });
    });
  await post('HeapProfiler.enable');
  let open = false;
  return {
    async measure<T>(operation: () => T): Promise<AllocationMeasurement<T>> {
      if (open) throw new Error('a measurement is already open');
      open = true;
      await post('HeapProfiler.startSampling', {
        samplingInterval: SAMPLING_INTERVAL,
        // The measurement is what the window *allocated*, so what it also collected stays in it.
        includeObjectsCollectedByMajorGC: true,
        includeObjectsCollectedByMinorGC: true,
      });
      let outcome: OperationOutcome<T>;
      try {
        outcome = { kind: 'value', result: operation() };
      } catch (error) {
        outcome = { kind: 'failed', cause: error };
      }
      // Stopping after a throw keeps the next measurement honest: samples from a failed
      // operation are discarded, never carried into the next window.
      const profile = await post('HeapProfiler.stopSampling');
      open = false;
      if (outcome.kind === 'failed') throw outcome.cause;
      return { result: outcome.result, allocatedBytes: sampledBytes(profile) };
    },
    close(): void {
      session.disconnect();
    },
  };
}

import type { SubmissionQueue } from '../offline/queue';
import type { QueuedSubmission } from '../offline/types';

/**
 * A submission queue that records what the receipt bridge asked it to hold.
 *
 * The bridge is a DOM observer over a page that already painted its receipt, so a test drives it
 * by mounting the DOM and reading what reached the queue. This is the queue it reads: every
 * submission is kept, `flush` counts its calls, and `snapshot` answers in the shape the bridge
 * asks for. Nothing else is a stub, because nothing else is what these cases are about.
 */
export interface RecordingQueue {
  readonly queue: SubmissionQueue;
  readonly held: QueuedSubmission[];
  /** How many times the bridge asked for a flush, for the arm that proves it asks. */
  readonly flushes: () => number;
}

export function recordingQueue(): RecordingQueue {
  const held: QueuedSubmission[] = [];
  let flushCount = 0;
  const queue: SubmissionQueue = {
    start: () => Promise.resolve(),
    enqueue: (entry) => {
      held.push(entry);
      return Promise.resolve(entry);
    },
    online: () => Promise.resolve(),
    offline: () => undefined,
    flush: () => {
      flushCount += 1;
      return Promise.resolve();
    },
    discard: () => Promise.resolve(false),
    discardQuarantined: () => Promise.resolve(0),
    snapshot: () => ({
      online: false,
      pending: held.length,
      failed: 0,
      unreadable: 0,
      flushing: undefined,
      entries: [...held],
      quarantined: [],
    }),
  };
  return { queue, held, flushes: () => flushCount };
}

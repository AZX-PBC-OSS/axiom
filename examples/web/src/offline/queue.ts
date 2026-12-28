import { REQUEST_DEADLINE_MS } from '../request-deadline';
import type {
  ClaimRequest,
  QueueBackend,
  QueuedSubmission,
  QuarantinedSubmission,
  SendOutcome,
} from './types';

/**
 * The queue's state machine, with no browser API in it.
 *
 * A device hands this module a store and a sender; this module decides order, claims, backoff
 * and what the reader is told. Keeping the network and the storage behind interfaces is what
 * lets the rules be tested without a browser: the IndexedDB implementation and the service
 * worker are proven by the Playwright lane, and the rules that are easy to get wrong are proven
 * here.
 */

/**
 * How long one claim is honoured before a crashed claimant's row may be reclaimed.
 *
 * One flush makes up to three sequential requests (the bearer session, the optional signer
 * capture, and the queue POST), each with its own `REQUEST_DEADLINE_MS` budget. The lease must
 * outlast all three plus margin so a slow-but-healthy flush is never reclaimable while it still
 * holds the row.
 */
const FLUSH_REQUEST_STEPS = 3;
const CLAIM_LEASE_MARGIN_MS = 15_000;
export const CLAIM_LEASE_MS = FLUSH_REQUEST_STEPS * REQUEST_DEADLINE_MS + CLAIM_LEASE_MARGIN_MS;

/** The first transient retry's delay, doubling to a ceiling. */
export function retryDelayMs(attempt: number): number {
  const exponent = Math.max(0, Math.min(attempt - 1, 6));
  return Math.min(500 * 2 ** exponent, 30_000);
}

/** What the status line paints. Every number is derived from the store, never guessed. */
export interface QueueSnapshot {
  readonly online: boolean;
  readonly pending: number;
  readonly failed: number;
  /** Rows this build could not read. They are kept, so they are never "sent". */
  readonly unreadable: number;
  readonly flushing: { readonly index: number; readonly total: number } | undefined;
  readonly entries: readonly QueuedSubmission[];
  readonly quarantined: readonly QuarantinedSubmission[];
}

export interface QueueHooks {
  /** Called after every state change, and once when the engine starts. */
  readonly onChange: (snapshot: QueueSnapshot) => void;
  /** Called when one claim is about to be sent. */
  readonly onSending: (entry: QueuedSubmission) => void;
  readonly onSent: (entry: QueuedSubmission, report: string) => void;
  readonly onFailed: (entry: QueuedSubmission, reason: string) => void;
  readonly onRetry: (entry: QueuedSubmission, reason: string) => void;
}

export interface QueueEngineOptions extends QueueHooks {
  readonly backend: QueueBackend;
  readonly sender: (entry: QueuedSubmission) => Promise<SendOutcome>;
  readonly now: () => Date;
  readonly isOnline: () => boolean;
  readonly newToken: () => string;
  readonly schedule: (run: () => void, delayMs: number) => void;
}

/** The engine's public surface; one per page. */
export interface SubmissionQueue {
  /** Opens the store, makes backoff due and starts a flush if the connection is up. */
  readonly start: () => Promise<void>;
  /** Records one submission; returns the record the store now holds. */
  readonly enqueue: (entry: QueuedSubmission) => Promise<QueuedSubmission>;
  /** A connection appeared: retry everything now, in order. */
  readonly online: () => Promise<void>;
  /** The connection went away: repaint, do not attempt. */
  readonly offline: () => void;
  /** Attempts every due record once, in order. Safe to call at any time. */
  readonly flush: () => Promise<void>;
  /** Removes one record from this device, whatever state it is in. */
  readonly discard: (clientId: string) => Promise<boolean>;
  /** Removes every row this build could not read. */
  readonly discardQuarantined: () => Promise<number>;
  /** The current snapshot, for a bridge that repaints the DOM after a re-render. */
  readonly snapshot: () => QueueSnapshot;
}

function pendingCount(entries: readonly QueuedSubmission[]): number {
  return entries.filter((entry) => entry.status !== 'failed').length;
}

function failedCount(entries: readonly QueuedSubmission[]): number {
  return entries.filter((entry) => entry.status === 'failed').length;
}

/** The queue's order: oldest first, with the client id as a stable tie-break. */
export function sortEntries(entries: readonly QueuedSubmission[]): readonly QueuedSubmission[] {
  return [...entries].sort(
    (left, right) =>
      Date.parse(left.queuedAt) - Date.parse(right.queuedAt) ||
      left.clientId.localeCompare(right.clientId),
  );
}

/**
 * Creates the queue. It performs no I/O until `start` is called, so importing it is inert.
 */
export function createSubmissionQueue(options: QueueEngineOptions): SubmissionQueue {
  const { backend, sender, now, isOnline, newToken, schedule } = options;
  let entries: readonly QueuedSubmission[] = [];
  let quarantined: readonly QuarantinedSubmission[] = [];
  let flushing: { readonly index: number; readonly total: number } | undefined;
  let running = false;
  let rerun = false;
  let scheduled = 0;

  const snapshot = (): QueueSnapshot => ({
    online: isOnline(),
    pending: pendingCount(entries),
    failed: failedCount(entries),
    unreadable: quarantined.length,
    flushing,
    entries,
    quarantined,
  });

  const notify = (callback: () => void): void => {
    try {
      callback();
    } catch {
      // Observer hooks own presentation and browser history updates; a UI or history error must
      // never abort a flush, skip `backend.complete`, or leak an unhandled rejection.
    }
  };

  const refresh = async (): Promise<void> => {
    // Sequential on purpose: `list()` sweeps an unreadable row into quarantine, and the count
    // painted beside it must observe that move in the same refresh.
    entries = sortEntries(await backend.list());
    quarantined = await backend.quarantined();
    notify(() => options.onChange(snapshot()));
  };

  const nextDueDelay = (): number | undefined => {
    const current = now().getTime();
    const instants = entries.flatMap((entry) => {
      if (entry.status === 'queued') {
        return [entry.nextAttemptAt === null ? current : Date.parse(entry.nextAttemptAt)];
      }
      if (entry.status === 'claimed' && entry.claimedAt !== null) {
        // A claim whose lease lapsed belongs to a claimant that stopped; wake up and reclaim it.
        return [Date.parse(entry.claimedAt) + CLAIM_LEASE_MS];
      }
      return [];
    });
    const finite = instants.filter((instant) => Number.isFinite(instant));
    if (finite.length === 0) return undefined;
    return Math.max(0, Math.min(...finite) - current);
  };

  const scheduleFlush = (delayMs: number): void => {
    if (!isOnline()) return;
    const id = ++scheduled;
    // A later schedule supersedes this one. The guard keeps a timer whose backoff has already
    // been reset by an `online` event from starting an out-of-date pass.
    schedule(() => {
      if (id !== scheduled) return;
      void flush();
    }, delayMs);
  };

  const flush = async (): Promise<void> => {
    if (running) {
      rerun = true;
      return;
    }
    if (!isOnline()) {
      await refresh();
      return;
    }
    running = true;
    try {
      do {
        rerun = false;
        await refresh();
        const total = pendingCount(entries);
        let index = 0;
        for (;;) {
          if (!isOnline()) break;
          const claim: ClaimRequest = {
            token: newToken(),
            now: now().toISOString(),
            leaseMs: CLAIM_LEASE_MS,
          };
          const claimed = await backend.claimNext(claim);
          if (claimed === undefined) break;
          index += 1;
          flushing = { index, total: Math.max(total, index) };
          notify(() => options.onSending(claimed));
          await refresh();
          let outcome: SendOutcome;
          try {
            outcome = await sender(claimed);
          } catch (error) {
            outcome = {
              kind: 'retry',
              reason:
                error instanceof Error ? error.message : 'the submission did not reach the server',
            };
          }
          if (outcome.kind === 'accepted') {
            // Persist the attested server receipt and clear the offline copy before removing the
            // queue row, so a crash or storage refusal never leaves an offline receipt orphaned
            // without its queue entry.
            notify(() => options.onSent(claimed, outcome.report));
            await backend.complete(claimed.clientId, claim.token);
          } else if (outcome.kind === 'refused') {
            await backend.fail(claimed.clientId, claim.token, outcome.reason);
            notify(() => options.onFailed(claimed, outcome.reason));
          } else {
            const nextAttempt = new Date(now().getTime() + retryDelayMs(claimed.attempts + 1));
            await backend.retry(claimed.clientId, claim.token, nextAttempt.toISOString());
            notify(() => options.onRetry(claimed, outcome.reason));
          }
          await refresh();
        }
        const delay = nextDueDelay();
        if (delay !== undefined) scheduleFlush(delay);
      } while (rerun && isOnline());
    } finally {
      running = false;
      flushing = undefined;
      await refresh();
    }
  };

  const online = async (): Promise<void> => {
    scheduled += 1;
    await backend.makeDue(now().toISOString());
    await refresh();
    await flush();
  };

  const start = async (): Promise<void> => {
    await backend.makeDue(now().toISOString());
    await refresh();
    if (isOnline() && pendingCount(entries) > 0) await flush();
  };

  return {
    start,
    enqueue: async (entry) => {
      const held = await backend.enqueue(entry);
      await refresh();
      return held;
    },
    online,
    offline: () => {
      void refresh();
    },
    flush,
    discard: async (clientId) => {
      const removed = await backend.discard(clientId);
      await refresh();
      return removed;
    },
    discardQuarantined: async () => {
      const removed = await backend.discardQuarantined();
      await refresh();
      return removed;
    },
    snapshot,
  };
}

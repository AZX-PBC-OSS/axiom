// @vitest-environment jsdom
import { admitFixture, FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { afterEach, describe, expect, it } from 'vitest';
import { clearDraft } from '../draft';
import { connectReceipts, forgetOfflineSubmission } from '../offline/receipt';
import type { ReceiptBridge, ReceiptBridgeOptions } from '../offline/receipt';
import type { SubmissionQueue } from '../offline/queue';
import type { QueuedSubmission } from '../offline/types';

/**
 * Review probe: is a device-sealed report queued when the submit request failed while the
 * browser still reports itself online?
 *
 * `SubmitPanel` seals the same record on the device in three cases — a static build, a reader
 * who chose offline evaluation, and a submission the server never received — and comments that
 * the record is queued so "the queue reconciles the record when the connection returns". The
 * bridge has one signal for all three: `navigator.onLine`. This probe states what reaches the
 * queue in the case that most needs a retry.
 */

const NAME = 'signup';

/** Every bridge this file opened, so `afterEach` closes them whether or not a case passed. */
const bridges: ReceiptBridge[] = [];

/** Connects a bridge the teardown owns: an observer left running races the next file's bridge. */
function connected(options: ReceiptBridgeOptions): ReceiptBridge {
  const bridge = connectReceipts(options);
  bridges.push(bridge);
  return bridge;
}

afterEach(() => {
  // Disconnect before the DOM moves: the observer watches `document.body`, so removing the
  // receipt below would otherwise schedule one last `sync()` against a dead queue.
  for (const bridge of bridges.splice(0)) bridge.disconnect();
  document.body.replaceChildren();
  clearDraft(NAME);
  forgetOfflineSubmission(NAME);
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

function reportText(): string {
  const source = FIXTURES.find((fixture) => fixture.name === NAME);
  if (source === undefined) throw new Error('the signup fixture is not in the corpus');
  const admitted = admitFixture(source);
  if (admitted.kind !== 'ready') throw new Error('the signup artifact was not admitted');
  return JSON.stringify({
    schemaId: admitted.artifact.schemaId,
    schemaVersion: admitted.artifact.schemaVersion,
    reportHash: 'a'.repeat(64),
    status: 'PASS',
  });
}

/** One receipt section shaped as the workspace paints it, and its report body. */
function mountReceipt(text: string, offlineMode?: 'queued' | 'simulated'): void {
  document.body.innerHTML = '';
  const section = document.createElement('section');
  section.setAttribute('data-receipt', '');
  if (offlineMode !== undefined) section.setAttribute('data-offline-mode', offlineMode);
  const origin = document.createElement('p');
  origin.setAttribute('data-report-origin', 'offline');
  const hash = document.createElement('code');
  hash.setAttribute('data-receipt-hash', '');
  hash.textContent = 'a'.repeat(64);
  const body = document.createElement('pre');
  body.setAttribute('data-testid', 'report');
  body.textContent = text;
  section.append(origin, hash, body);
  document.body.append(section);
}

/** A queue that records what the bridge asks it to hold, answering the snapshot the bridge reads. */
function recordingQueue(): {
  readonly queue: SubmissionQueue;
  readonly held: QueuedSubmission[];
  readonly flushes: () => number;
} {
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
      online: true,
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

describe('the receipt bridge', () => {
  it('queues a submission the server never received, even while the browser is online', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText());
    const { queue, held, flushes } = recordingQueue();
    const bridge = connected({
      queue,
      apiBase: '/api',
      // The submit request failed; the browser still says it is online.
      isOnline: () => true,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-1',
    });
    bridge.sync();
    expect(held).toHaveLength(1);
    expect(held[0]?.nextAttemptAt).not.toBeNull();
    await Promise.resolve();
    expect(flushes()).toBe(1);
  });

  // The control: the same receipt, the same report, the same fixture, only the browser's own
  // connectivity answer differs. This arm proves the emptiness above is the `isOnline` gate
  // rather than a receipt the bridge could not read.
  it('queues the same receipt when the browser reports itself offline', () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText());
    const { queue, held } = recordingQueue();
    const bridge = connected({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-1',
    });
    bridge.sync();
    expect(held).toHaveLength(1);
    expect(held[0]?.nextAttemptAt).toBeNull();
  });

  it('does not queue a deliberate user-chosen simulated offline evaluation', () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText(), 'simulated');
    const { queue, held } = recordingQueue();
    const bridge = connected({
      queue,
      apiBase: '/api',
      isOnline: () => true,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-1',
    });
    bridge.sync();
    expect(held).toHaveLength(0);
  });

  it('prefers data-receipt-principal on the receipt section over the URL query', () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText(), 'queued');
    const section = document.querySelector<HTMLElement>('section[data-receipt]');
    section?.setAttribute('data-receipt-principal', 'auditor');
    const { queue, held } = recordingQueue();
    const bridge = connected({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-1',
    });
    bridge.sync();
    expect(held).toHaveLength(1);
    expect(held[0]?.principal).toBe('auditor');
  });

  it('stops observing receipts after disconnect', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText());
    const { queue, held } = recordingQueue();
    const bridge = connected({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-1',
    });
    bridge.disconnect();

    mountReceipt(reportText());
    // Flush the observer callback, its scheduled sync, and the enqueue promise before asserting
    // that the disconnected bridge did none of that work.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(held).toHaveLength(0);
  });

  it('refuses to enqueue the fixture seed when draft persistence failed and no in-memory submission exists', () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    mountReceipt(reportText(), 'queued');
    const section = document.querySelector<HTMLElement>('section[data-receipt]');
    section?.setAttribute('data-draft-persisted', 'false');
    const { queue, held } = recordingQueue();
    const bridge = connected({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => 'client-1',
    });
    bridge.sync();
    expect(held).toHaveLength(0);
    expect(section?.getAttribute('data-queue-receipt')).toBe('failed');
  });
});

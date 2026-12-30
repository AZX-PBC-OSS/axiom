// @vitest-environment jsdom
import { admitFixture, FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearDraft,
  clearReceipt,
  readDraft,
  readReceipt,
  writeDraft,
  writeReceipt,
} from '../../draft';
import { chromeFor } from '../../host-copy';
import { connectReceipts, forgetOfflineSubmission } from '../receipt';
import type { ReceiptBridge, ReceiptBridgeOptions } from '../receipt';
import type { QueueSnapshot, SubmissionQueue } from '../queue';
import { REFUSAL_REASON } from '../sender';
import { QUEUED_SUBMISSION_VERSION } from '../types';
import type { QueuedSubmission } from '../types';

/**
 * A receipt whose record the server already accepted must not be queued a second time.
 *
 * `examples/web/src/offline/receipt.ts` decides what to queue by looking for a queue row whose
 * `reportHash` is the receipt's: when none matches and the receipt still reads `offline`, it
 * calls `queue.enqueue` with a freshly minted client id. The one in-tree way a record is both
 * accepted and still `offline` on the receipt is a failed receipt write:
 * `applyServerReceipt` paints the server's copy and clears the draft whether or not
 * `writeReceipt` returned `true` ("const stored = writeReceipt(...); if (stored) { ... }"), and
 * `writeReceipt` answers `false` when the store is full or refuses
 * (`examples/web/src/draft.ts`: "} catch {\n    return false;"). The next offline load restores
 * the offline receipt, finds no queue row, and queues the record again under a new idempotency
 * key, which is the one thing `QueuedSubmission.clientId` exists to prevent.
 */

const NAME = 'request-info';
const OFFLINE_HASH = 'a'.repeat(64);

/** The fixture's own identity, so `submissionValuesOf` accepts the receipt's report. */
function fixtureVersion(): { readonly schemaId: string; readonly schemaVersion: number } {
  const source = FIXTURES.find((fixture) => fixture.name === NAME);
  if (source === undefined) throw new Error('the request-info fixture is not in the corpus');
  const admitted = admitFixture(source);
  if (admitted.kind !== 'ready') throw new Error('the request-info artifact was not admitted');
  return {
    schemaId: admitted.artifact.schemaId,
    schemaVersion: admitted.artifact.schemaVersion,
  };
}

/** A queue whose rows a case controls, so "the row is gone" is a fact the case states. */
function queueStub(): {
  readonly queue: SubmissionQueue;
  readonly enqueued: QueuedSubmission[];
  readonly entries: QueuedSubmission[];
} {
  const enqueued: QueuedSubmission[] = [];
  const entries: QueuedSubmission[] = [];
  const snapshot = (): QueueSnapshot => ({
    online: false,
    pending: entries.length,
    failed: 0,
    unreadable: 0,
    flushing: undefined,
    entries,
    quarantined: [],
  });
  const queue: SubmissionQueue = {
    start: async () => {},
    enqueue: async (entry) => {
      enqueued.push(entry);
      entries.push(entry);
      return entry;
    },
    online: async () => {},
    offline: () => {},
    flush: async () => {},
    discard: async () => false,
    discardQuarantined: async () => 0,
    snapshot,
  };
  return { queue, enqueued, entries };
}

/** The receipt a workspace paints for an offline record: origin, hash and report body. */
function offlineReceipt(): HTMLElement {
  const { schemaId, schemaVersion } = fixtureVersion();
  const section = document.createElement('section');
  section.setAttribute('data-receipt', '');
  // `originOf` reads the marker from a descendant, not from the section: the workspace paints
  // the origin as its own line inside the receipt.
  const origin = document.createElement('p');
  origin.setAttribute('data-report-origin', 'offline');
  origin.textContent = 'The device sealed this record.';
  const hash = document.createElement('span');
  hash.setAttribute('data-receipt-hash', '');
  hash.textContent = OFFLINE_HASH;
  const report = document.createElement('pre');
  report.setAttribute('data-testid', 'report');
  report.textContent = JSON.stringify({
    schemaId,
    schemaVersion,
    reportHash: OFFLINE_HASH,
    status: 'PASS',
  });
  section.append(origin, hash, report);
  document.body.append(section);
  return section;
}

/** The enqueue path settles over microtasks; a macrotask boundary is enough to observe it. */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

let nextClientId = 0;

/** Every bridge this file opened, so `afterEach` closes them whether or not a case passed. */
const bridges: ReceiptBridge[] = [];

/** Connects a bridge the teardown owns: an observer left running races the next file's bridge. */
function connected(options: ReceiptBridgeOptions): ReceiptBridge {
  const bridge = connectReceipts(options);
  bridges.push(bridge);
  return bridge;
}

afterEach(() => {
  // Disconnect before the DOM moves: the observer watches `document.body`, so a bridge still
  // running would intercept the next file's receipt and queue it into this file's stub.
  for (const bridge of bridges.splice(0)) bridge.disconnect();
  document.body.replaceChildren();
  clearDraft(NAME);
  forgetOfflineSubmission(NAME);
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

/** The failed row a reload finds on the device, refused by the server on its last send. */
function failedRow(clientId: string): QueuedSubmission {
  const { schemaId, schemaVersion } = fixtureVersion();
  return {
    payloadVersion: QUEUED_SUBMISSION_VERSION,
    clientId,
    fixture: NAME,
    schemaId,
    artifactVersion: schemaVersion,
    principal: 'default',
    values: {},
    signatureFieldId: null,
    reportHash: OFFLINE_HASH,
    reportText: '{}',
    queuedAt: '2026-09-12T10:00:00.000Z',
    status: 'failed',
    attempts: 3,
    nextAttemptAt: null,
    claimToken: null,
    claimedAt: null,
    failure: REFUSAL_REASON,
  };
}

describe('a failed row the bridge attaches after a reload', () => {
  it('never re-enqueues the receipt when its keyed failed row is removed from the device', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${OFFLINE_HASH}`);
    document.documentElement.setAttribute('lang', 'en');
    const section = offlineReceipt();
    section.setAttribute('data-receipt-client-id', 'client-reloaded');
    const { queue, enqueued, entries } = queueStub();
    const bridge = connected({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => {
        nextClientId += 1;
        return `client-${String(nextClientId)}`;
      },
    });
    entries.push(failedRow('client-reloaded'));

    // The reload finds the failed row and paints its refusal on the receipt.
    bridge.sync();
    expect(section.getAttribute('data-queue-receipt')).toBe('failed');

    // The reader discards the refused row from the device; the receipt stays mounted.
    entries.length = 0;
    clearReceipt(NAME, OFFLINE_HASH);
    bridge.sync();
    await settle();
    expect(enqueued).toHaveLength(0);

    // The painted refusal still follows the reader's language after the row is gone.
    document.documentElement.setAttribute('lang', 'fr');
    await vi.waitFor(() => {
      expect(section.getAttribute('data-queue-message')).toBe(chromeFor('fr').queueRefused);
    });
    expect(enqueued).toHaveLength(0);
  });

  it('never re-enqueues a legacy receipt when its failed row is removed from the device', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${OFFLINE_HASH}`);
    const section = offlineReceipt();
    const { queue, enqueued, entries } = queueStub();
    let minted = 0;
    const bridge = connected({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => {
        minted += 1;
        return `client-${String(minted)}`;
      },
    });
    entries.push(failedRow('client-from-reload'));

    bridge.sync();
    expect(section.getAttribute('data-queue-receipt')).toBe('failed');

    entries.length = 0;
    bridge.sync();
    await settle();
    // A legacy receipt has no client id to name its row, so the bridge attached it by hash and
    // must still remember the attachment when the row disappears.
    expect(enqueued).toHaveLength(0);
    expect(minted).toBe(0);
  });

  it.each([
    { label: 'keyed', clientId: 'client-reloaded' },
    { label: 'legacy', clientId: undefined },
  ] as const)(
    'never re-enqueues a $label receipt remounted after its failed row is removed',
    async ({ clientId }) => {
      window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${OFFLINE_HASH}`);
      const firstSection = offlineReceipt();
      if (clientId !== undefined) {
        firstSection.setAttribute('data-receipt-client-id', clientId);
      }
      const { queue, enqueued, entries } = queueStub();
      const bridge = connected({
        queue,
        apiBase: '/api',
        isOnline: () => false,
        now: () => new Date('2026-09-12T10:00:00.000Z'),
        createClientId: () => 'client-fresh',
      });
      entries.push(failedRow(clientId ?? 'client-from-reload'));
      bridge.sync();
      expect(firstSection.getAttribute('data-queue-receipt')).toBe('failed');

      // The status line remains available on the Schema tab while React unmounts the receipt.
      firstSection.remove();
      entries.length = 0;
      clearReceipt(NAME, OFFLINE_HASH);

      // Returning to the Form tab remounts the stored receipt without the bridge's DOM state.
      const remountedSection = offlineReceipt();
      if (clientId !== undefined) {
        remountedSection.setAttribute('data-receipt-client-id', clientId);
      }
      bridge.sync();
      await settle();

      expect(enqueued).toHaveLength(0);
    },
  );
});

describe('a receipt whose record was accepted while its upgrade could not be stored', () => {
  it('is not queued again on the next offline load', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}`);
    const { queue, enqueued, entries } = queueStub();
    const bridge = connected({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => {
        nextClientId += 1;
        return `client-${String(nextClientId)}`;
      },
    });
    const section = offlineReceipt();

    // 1. Offline, the receipt is queued once.
    bridge.sync();
    await settle();
    expect(enqueued).toHaveLength(1);
    expect(queue.snapshot().entries).toHaveLength(1);

    // 2. The flush accepted the record: `backend.complete` removed the row, and the receipt
    //    store refused the server's copy, so the receipt still reads `offline`.
    entries.length = 0;
    section.removeAttribute('data-queue-client-id');
    section.removeAttribute('data-offline-observed');

    // 3. The next offline load finds an offline receipt and no matching row.
    bridge.sync();
    await settle();

    // It is the same record: one offline report, so one receipt.
    expect(enqueued.map((entry) => entry.reportHash)).toEqual(
      [OFFLINE_HASH, OFFLINE_HASH].slice(0, enqueued.length),
    );
    // The record the server already holds is submitted once. A repair that keeps the row until
    // the server copy is stored, or that records the offline hash as delivered, makes this green;
    // minting a fresh `clientId` for the second row cannot, because the server dedupes on it.
    expect(enqueued).toHaveLength(1);
  });

  it('clears the stale offline receipt, preserves the draft, and blocks reload re-enqueue when writeReceipt fails', async () => {
    window.history.replaceState({}, '', `/?fixture=${NAME}&receipt=${OFFLINE_HASH}`);
    const { schemaId, schemaVersion } = fixtureVersion();
    const serverHash = 'b'.repeat(64);
    const serverReport = JSON.stringify({
      schemaId,
      schemaVersion,
      reportHash: serverHash,
      status: 'SUBMIT',
    });

    // Seed the offline receipt and user draft as they exist before the flush.
    writeDraft(NAME, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'typed-by-user' },
      rowKeys: {},
    });
    writeReceipt(NAME, OFFLINE_HASH, {
      origin: 'offline',
      text: JSON.stringify({
        schemaId,
        schemaVersion,
        reportHash: OFFLINE_HASH,
        status: 'PASS',
      }),
      recordedAt: '2026-09-12T10:00:00.000Z',
      recordId: OFFLINE_HASH.slice(0, 8),
    });

    const { queue, enqueued, entries } = queueStub();
    const bridge = connected({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      createClientId: () => {
        nextClientId += 1;
        return `client-${String(nextClientId)}`;
      },
    });
    offlineReceipt();
    bridge.sync();
    await settle();
    expect(enqueued).toHaveLength(1);
    const queuedEntry = enqueued[0];
    if (queuedEntry === undefined) throw new Error('expected queued entry');

    // Simulate localStorage refusing every write (e.g. quota exceeded / read-only storage) while
    // sessionStorage remains writable.
    const originalSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (this === window.localStorage) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      originalSetItem.call(this, key, value);
    });

    try {
      // Server accepted the record and upgrade ran while localStorage refused the server copy.
      bridge.upgrade(queuedEntry, serverReport);
      entries.length = 0;
    } finally {
      setItemSpy.mockRestore();
    }

    // The stale offline receipt was cleared and the draft was not discarded while storage failed.
    expect(readReceipt(NAME, OFFLINE_HASH)).toBeUndefined();
    expect(readDraft(NAME)?.values['f_response_ref']).toBe('typed-by-user');

    // Even if a reload paints a brand-new offline receipt element on a brand-new bridge, the
    // delivered marker prevents re-enqueuing under a fresh clientId.
    document.body.replaceChildren();
    const reloadedBridge = connected({
      queue,
      apiBase: '/api',
      isOnline: () => false,
      now: () => new Date('2026-09-12T10:05:00.000Z'),
      createClientId: () => {
        nextClientId += 1;
        return `client-${String(nextClientId)}`;
      },
    });
    offlineReceipt();
    reloadedBridge.sync();
    await settle();
    expect(enqueued).toHaveLength(1);

    // Clicking "Start another" clears the delivered marker so a deliberate fresh submission of
    // the same record IS enqueued under a new clientId.
    const startAnother = document.createElement('button');
    startAnother.setAttribute('data-start-another', '');
    document.body.append(startAnother);
    startAnother.click();

    document.body.replaceChildren();
    offlineReceipt();
    reloadedBridge.sync();
    await settle();
    expect(enqueued).toHaveLength(2);
    expect(enqueued[1]?.clientId).not.toBe(enqueued[0]?.clientId);
  });
});

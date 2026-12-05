// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openQueueBackend } from '../idb';
import { createSubmissionQueue } from '../queue';
import { statusText, statusViewOf } from '../status';
import type { QueuedSubmission, SendOutcome } from '../types';

/**
 * A row this build cannot read is still the user's submission.
 *
 * A shipped build may meet a row an older or newer build wrote. Deleting it is data loss and,
 * worse, makes the status line claim every record was sent while the bytes remain on disk. The
 * contract here is: move the unrecognised row to a quarantine store with its raw bytes and a
 * reason, count it, say so, and keep flushing the rows that are readable.
 */

const DATABASE = 'axiom.example.web.offline';
const SUBMISSIONS = 'submissions';
const QUARANTINE = 'quarantine';

function entry(clientId: string): QueuedSubmission {
  return {
    payloadVersion: 1,
    clientId,
    fixture: 'signup',
    schemaId: 's_signup',
    artifactVersion: 1,
    principal: 'default',
    values: { f_email: 'ada@example.com' },
    signatureFieldId: null,
    reportHash: `hash-${clientId}`,
    reportText: '{}',
    queuedAt: '2026-09-12T10:00:00.000Z',
    status: 'queued',
    attempts: 0,
    nextAttemptAt: null,
    claimToken: null,
    claimedAt: null,
    failure: null,
  };
}

function openRaw(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

function seeded(row: unknown): Promise<void> {
  return openRaw().then(
    (database) =>
      new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(SUBMISSIONS, 'readwrite');
        transaction.oncomplete = () => {
          database.close();
          resolve();
        };
        transaction.onerror = () => {
          database.close();
          reject(transaction.error ?? new Error('seed failed'));
        };
        transaction.objectStore(SUBMISSIONS).add(row);
      }),
  );
}

function count(store: string): Promise<number> {
  return openRaw().then(
    (database) =>
      new Promise<number>((resolve, reject) => {
        const transaction = database.transaction(store, 'readonly');
        const request = transaction.objectStore(store).count();
        request.onsuccess = () => {
          database.close();
          resolve(request.result);
        };
        request.onerror = () => {
          database.close();
          reject(request.error ?? new Error(`count of ${store} failed`));
        };
      }),
  );
}

function closeDatabase(): Promise<void> {
  return new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(DATABASE);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

beforeEach(async () => {
  await closeDatabase();
});

afterEach(async () => {
  await closeDatabase();
});

describe('the IndexedDB queue store', () => {
  it('persists the refusal sentence on the terminal row without quarantining it', async () => {
    const backend = await openQueueBackend();
    if (backend === undefined) throw new Error('this environment refused IndexedDB');
    await backend.enqueue(entry('refused'));
    const claimed = await backend.claimNext({
      token: 'claim-1',
      now: '2026-09-12T10:00:00.000Z',
      leaseMs: 30_000,
    });
    expect(claimed?.clientId).toBe('refused');

    expect(await backend.fail('refused', 'claim-1', 'The server refused it.')).toBe(true);

    const rows = await backend.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('failed');
    expect(rows[0]?.failure).toBe('The server refused it.');
    expect(await count(QUARANTINE)).toBe(0);
  });

  it('reads legacy rows carrying structured or malformed failureDetail without quarantining them', async () => {
    const backend = await openQueueBackend();
    if (backend === undefined) throw new Error('this environment refused IndexedDB');

    await seeded({
      entry: {
        ...entry('legacy-structured-detail'),
        status: 'failed',
        failure: 'The server refused it.',
        failureDetail: { status: 422, reason: 'write_forbidden', fieldId: 'f_email' },
      },
    });
    await seeded({
      entry: {
        ...entry('legacy-malformed-detail'),
        failureDetail: { status: 'not-a-number', extra: true },
      },
    });

    const rows = await backend.list();
    expect(rows.map((row) => row.clientId).sort()).toEqual([
      'legacy-malformed-detail',
      'legacy-structured-detail',
    ]);
    for (const row of rows) {
      expect(Object.hasOwn(row, 'failureDetail')).toBe(false);
    }
    expect(await count(QUARANTINE)).toBe(0);
  });

  it('quarantines an unknown version and a broken shape, says so, and keeps sending', async () => {
    const backend = await openQueueBackend();
    if (backend === undefined) throw new Error('this environment refused IndexedDB');

    // One row written by a newer build, and one whose bytes are not a row at all.
    await seeded({ entry: { ...entry('future'), payloadVersion: 2 } });
    await seeded({ entry: { clientId: 'broken', fixture: 7 } });

    const sent: string[] = [];
    const queue = createSubmissionQueue({
      backend,
      sender: async (next): Promise<SendOutcome> => {
        sent.push(next.clientId);
        return { kind: 'accepted', report: '{}' };
      },
      now: () => new Date('2026-09-12T10:00:00.000Z'),
      isOnline: () => true,
      newToken: () => 'token',
      schedule: () => undefined,
      onChange: () => undefined,
      onSending: () => undefined,
      onSent: () => undefined,
      onFailed: () => undefined,
      onRetry: () => undefined,
    });

    await queue.start();

    const snapshot = queue.snapshot();
    expect(snapshot.unreadable).toBe(2);
    expect(snapshot.pending).toBe(0);
    expect(snapshot.failed).toBe(0);

    // The line must not claim everything was sent while two records are unreadable on disk.
    expect(statusText(statusViewOf(snapshot, 'ready', 'ready'))).toContain('could not be read');

    // The rows left the send lane, but they were kept, with a reason, in quarantine.
    expect(await count(SUBMISSIONS)).toBe(0);
    expect(await count(QUARANTINE)).toBe(2);
    const quarantined = await backend.quarantined();
    expect(quarantined).toHaveLength(2);
    const reasons = quarantined.map((row) => row.reason).join(' | ');
    expect(reasons).toContain('payload version 2');
    expect(reasons).toContain('shape');

    // The queue still works: a readable row enqueued afterwards is sent.
    await queue.enqueue(entry('client-ok'));
    await queue.flush();
    expect(sent).toEqual(['client-ok']);
    expect(queue.snapshot().pending).toBe(0);
    expect(queue.snapshot().unreadable).toBe(2);
  });

  it('does not treat a legacy row without a version as unreadable', async () => {
    const backend = await openQueueBackend();
    if (backend === undefined) throw new Error('this environment refused IndexedDB');

    const legacy = entry('legacy');
    const { payloadVersion: _version, ...withoutVersion } = legacy;
    await seeded({ entry: withoutVersion });

    const rows = await backend.list();
    expect(rows.map((row) => row.clientId)).toEqual(['legacy']);
    expect(rows[0]?.payloadVersion).toBe(1);
    expect(await count(QUARANTINE)).toBe(0);
  });
});

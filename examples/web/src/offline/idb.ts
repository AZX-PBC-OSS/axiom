import { QUEUED_SUBMISSION_VERSION } from './types';
import type { ClaimRequest, QuarantinedSubmission, QueueBackend, QueuedSubmission } from './types';

/**
 * The queue's durable store: IndexedDB, and nothing else.
 *
 * The runtime's `OfflineStore` contract was considered first. Its submission arm states
 * `queued | claimed | sent` and offers `requeue` as the only reopening operation, so a refusal
 * has nowhere to live: the contract would have this host delete the row, forget why, and stop
 * being able to tell the reader which submission the server rejected. That contract is also
 * the device lane's, where the store's `SubmissionEnvelope` requires an artifact digest and a
 * sealed report id; this host queues the report it actually painted, including one the offline
 * artifact path sealed with no network at all. The shape differs enough that writing it into
 * the shared contract would make both meanings wrong. IndexedDB is used directly, with the
 * queue's own terminal `failed` state.
 *
 * A row this build cannot read is not dropped. It moves to a second object store with its raw
 * bytes and the reason, and `list()` counts it through `quarantined()`. That is what stops a
 * shape change from turning a waiting record into a silent "All sent".
 *
 * The claim is one read-write transaction, so two tabs cannot both observe the same due row.
 * That is the same atomicity rule the shared contract states for `claimNext`.
 */

const DATABASE_NAME = 'axiom.example.web.offline';
const DATABASE_VERSION = 2;
const STORE = 'submissions';
const QUARANTINE_STORE = 'quarantine';

interface BackendRow {
  readonly entry: QueuedSubmission;
}

interface QuarantineRow {
  readonly reason: string;
  readonly raw: unknown;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

/** The payload version a stored row states, with a missing member read as the first version. */
function payloadVersionOf(value: Readonly<Record<string, unknown>>): number | undefined {
  const version = value['payloadVersion'];
  if (version === undefined) return QUEUED_SUBMISSION_VERSION;
  return typeof version === 'number' && Number.isInteger(version) ? version : undefined;
}

/**
 * Narrows a stored record to the canonical `QueuedSubmission` shape.
 *
 * Only the members this build actually reads are validated and projected, so legacy or extra
 * persisted fields (such as a retired `failureDetail` property) never quarantine an otherwise
 * valid queued submission.
 */
function queuedSubmissionOf(
  value: Readonly<Record<string, unknown>>,
): QueuedSubmission | undefined {
  const clientId = value['clientId'];
  const fixture = value['fixture'];
  const schemaId = value['schemaId'];
  const artifactVersion = value['artifactVersion'];
  const principal = value['principal'];
  const values = value['values'];
  const signatureFieldId = value['signatureFieldId'];
  const reportHash = value['reportHash'];
  const reportText = value['reportText'];
  const queuedAt = value['queuedAt'];
  const status = value['status'];
  const attempts = value['attempts'];
  const nextAttemptAt = value['nextAttemptAt'];
  const claimToken = value['claimToken'];
  const claimedAt = value['claimedAt'];
  const failure = value['failure'];
  if (
    typeof clientId !== 'string' ||
    clientId === '' ||
    typeof fixture !== 'string' ||
    typeof schemaId !== 'string' ||
    typeof artifactVersion !== 'number' ||
    !Number.isInteger(artifactVersion) ||
    typeof principal !== 'string' ||
    !isRecord(values) ||
    !isNullableString(signatureFieldId) ||
    typeof reportHash !== 'string' ||
    typeof reportText !== 'string' ||
    typeof queuedAt !== 'string' ||
    (status !== 'queued' && status !== 'claimed' && status !== 'failed') ||
    typeof attempts !== 'number' ||
    !Number.isInteger(attempts) ||
    attempts < 0 ||
    !isNullableString(nextAttemptAt) ||
    !isNullableString(claimToken) ||
    !isNullableString(claimedAt) ||
    !isNullableString(failure)
  ) {
    return undefined;
  }
  return {
    payloadVersion: QUEUED_SUBMISSION_VERSION,
    clientId,
    fixture,
    schemaId,
    artifactVersion,
    principal,
    values,
    signatureFieldId,
    reportHash,
    reportText,
    queuedAt,
    status,
    attempts,
    nextAttemptAt,
    claimToken,
    claimedAt,
    failure,
  };
}

/** What one stored row turned out to be. Unreadable rows keep the bytes the caller quarantines. */
type ReadRow =
  | { readonly kind: 'readable'; readonly entry: QueuedSubmission }
  | { readonly kind: 'unreadable'; readonly reason: string };

function readEntry(raw: unknown): ReadRow {
  if (!isRecord(raw)) {
    return { kind: 'unreadable', reason: 'the stored row is not an object' };
  }
  const value = raw['entry'];
  if (!isRecord(value)) {
    return { kind: 'unreadable', reason: 'the stored row carries no submission' };
  }
  const version = payloadVersionOf(value);
  if (version === undefined) {
    return { kind: 'unreadable', reason: 'the stored row names no payload version' };
  }
  if (version !== QUEUED_SUBMISSION_VERSION) {
    return {
      kind: 'unreadable',
      reason: `the stored row was written under payload version ${String(version)}`,
    };
  }
  const entry = queuedSubmissionOf(value);
  if (entry === undefined) {
    return {
      kind: 'unreadable',
      reason: 'the stored submission has a shape this build does not read',
    };
  }
  return { kind: 'readable', entry };
}

function isQuarantineRow(value: unknown): value is QuarantineRow {
  return isRecord(value) && typeof value['reason'] === 'string' && Object.hasOwn(value, 'raw');
}

function requestOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('the offline queue read was refused'));
  });
}

function settled(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('the offline queue transaction failed'));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('the offline queue transaction was aborted'));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) {
        const store = database.createObjectStore(STORE, { keyPath: 'entry.clientId' });
        store.createIndex('by-status', 'entry.status', { unique: false });
      }
      if (!database.objectStoreNames.contains(QUARANTINE_STORE)) {
        database.createObjectStore(QUARANTINE_STORE, { autoIncrement: true });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
      };
      resolve(database);
    };
    request.onerror = () =>
      reject(request.error ?? new Error('the offline queue database could not be opened'));
    request.onblocked = () =>
      reject(new Error('another tab is holding an older offline queue database open'));
  });
}

/**
 * Moves every row this build cannot read into quarantine, answering the readable entries.
 *
 * The caller supplies one read-write transaction covering both stores, so a row is either still
 * in the send lane or in quarantine — never in neither, and never in both after a crash.
 */
async function sweep(
  store: IDBObjectStore,
  quarantine: IDBObjectStore,
): Promise<readonly QueuedSubmission[]> {
  const keys = await requestOf(store.getAllKeys());
  const entries: QueuedSubmission[] = [];
  for (const key of Array.isArray(keys) ? keys : []) {
    const raw = await requestOf<unknown>(store.get(key));
    const read = readEntry(raw);
    if (read.kind === 'readable') {
      entries.push(read.entry);
      continue;
    }
    await requestOf(quarantine.add({ reason: read.reason, raw } satisfies QuarantineRow));
    await requestOf(store.delete(key));
  }
  return entries;
}

/** One row at a known key, quarantined when this build cannot read it. */
async function heldEntry(
  store: IDBObjectStore,
  quarantine: IDBObjectStore,
  clientId: string,
): Promise<QueuedSubmission | undefined> {
  const raw = await requestOf<unknown>(store.get(clientId));
  if (raw === undefined) return undefined;
  const read = readEntry(raw);
  if (read.kind === 'readable') return read.entry;
  await requestOf(quarantine.add({ reason: read.reason, raw } satisfies QuarantineRow));
  await requestOf(store.delete(clientId));
  return undefined;
}

/** The IndexedDB implementation of the queue store. */
export function createIndexedDbBackend(database: IDBDatabase): QueueBackend {
  return {
    enqueue: async (entry) => {
      const transaction = database.transaction([STORE, QUARANTINE_STORE], 'readwrite');
      const done = settled(transaction);
      const store = transaction.objectStore(STORE);
      const quarantine = transaction.objectStore(QUARANTINE_STORE);
      const existing = await heldEntry(store, quarantine, entry.clientId);
      if (existing !== undefined) {
        await done;
        return existing;
      }
      const row: QueuedSubmission = { ...entry, payloadVersion: QUEUED_SUBMISSION_VERSION };
      await requestOf(store.put({ entry: row } satisfies BackendRow));
      await done;
      return row;
    },

    list: async () => {
      const transaction = database.transaction([STORE, QUARANTINE_STORE], 'readwrite');
      const done = settled(transaction);
      const entries = await sweep(
        transaction.objectStore(STORE),
        transaction.objectStore(QUARANTINE_STORE),
      );
      await done;
      return entries;
    },

    quarantined: async () => {
      const transaction = database.transaction(QUARANTINE_STORE, 'readonly');
      const done = settled(transaction);
      const store = transaction.objectStore(QUARANTINE_STORE);
      const keys = await requestOf(store.getAllKeys());
      const rows: QuarantinedSubmission[] = [];
      for (const key of Array.isArray(keys) ? keys : []) {
        const value = await requestOf<unknown>(store.get(key));
        if (!isQuarantineRow(value)) continue;
        rows.push({ key: Number(key), reason: value.reason, raw: value.raw });
      }
      await done;
      return rows;
    },

    claimNext: async (request: ClaimRequest) => {
      const transaction = database.transaction([STORE, QUARANTINE_STORE], 'readwrite');
      const done = settled(transaction);
      const store = transaction.objectStore(STORE);
      const now = Date.parse(request.now);
      const due = (await sweep(store, transaction.objectStore(QUARANTINE_STORE)))
        .filter((entry) => {
          if (entry.status === 'failed') return false;
          if (entry.status === 'queued') {
            return entry.nextAttemptAt === null || Date.parse(entry.nextAttemptAt) <= now;
          }
          if (entry.claimedAt === null) return true;
          return Date.parse(entry.claimedAt) + request.leaseMs <= now;
        })
        .sort(
          (left, right) =>
            Date.parse(left.queuedAt) - Date.parse(right.queuedAt) ||
            left.clientId.localeCompare(right.clientId),
        );
      const next = due[0];
      if (next === undefined) {
        await done;
        return undefined;
      }
      const claimed: QueuedSubmission = {
        ...next,
        status: 'claimed',
        claimToken: request.token,
        claimedAt: request.now,
        failure: null,
      };
      await requestOf(store.put({ entry: claimed } satisfies BackendRow));
      await done;
      return claimed;
    },

    complete: async (clientId, token) => {
      const transaction = database.transaction([STORE, QUARANTINE_STORE], 'readwrite');
      const done = settled(transaction);
      const store = transaction.objectStore(STORE);
      const held = await heldEntry(store, transaction.objectStore(QUARANTINE_STORE), clientId);
      if (held === undefined || held.claimToken !== token) {
        await done;
        return false;
      }
      await requestOf(store.delete(clientId));
      await done;
      return true;
    },

    fail: async (clientId, token, reason) => {
      const transaction = database.transaction([STORE, QUARANTINE_STORE], 'readwrite');
      const done = settled(transaction);
      const store = transaction.objectStore(STORE);
      const held = await heldEntry(store, transaction.objectStore(QUARANTINE_STORE), clientId);
      if (held === undefined || held.claimToken !== token) {
        await done;
        return false;
      }
      await requestOf(
        store.put({
          entry: {
            ...held,
            status: 'failed',
            claimToken: null,
            claimedAt: null,
            failure: reason,
          },
        } satisfies BackendRow),
      );
      await done;
      return true;
    },

    retry: async (clientId, token, nextAttemptAt) => {
      const transaction = database.transaction([STORE, QUARANTINE_STORE], 'readwrite');
      const done = settled(transaction);
      const store = transaction.objectStore(STORE);
      const held = await heldEntry(store, transaction.objectStore(QUARANTINE_STORE), clientId);
      if (held === undefined || held.claimToken !== token) {
        await done;
        return false;
      }
      await requestOf(
        store.put({
          entry: {
            ...held,
            status: 'queued',
            attempts: held.attempts + 1,
            nextAttemptAt,
            claimToken: null,
            claimedAt: null,
          },
        } satisfies BackendRow),
      );
      await done;
      return true;
    },

    makeDue: async () => {
      const transaction = database.transaction([STORE, QUARANTINE_STORE], 'readwrite');
      const done = settled(transaction);
      const store = transaction.objectStore(STORE);
      const entries = await sweep(store, transaction.objectStore(QUARANTINE_STORE));
      for (const held of entries) {
        if (held.status !== 'queued' || held.nextAttemptAt === null) continue;
        await requestOf(
          store.put({
            entry: { ...held, nextAttemptAt: null },
          } satisfies BackendRow),
        );
      }
      await done;
    },

    discard: async (clientId) => {
      const transaction = database.transaction(STORE, 'readwrite');
      const done = settled(transaction);
      const store = transaction.objectStore(STORE);
      const held = await requestOf<unknown>(store.get(clientId));
      if (held === undefined) {
        await done;
        return false;
      }
      await requestOf(store.delete(clientId));
      await done;
      return true;
    },

    discardQuarantined: async () => {
      const transaction = database.transaction(QUARANTINE_STORE, 'readwrite');
      const done = settled(transaction);
      const store = transaction.objectStore(QUARANTINE_STORE);
      const keys = await requestOf(store.getAllKeys());
      const count = Array.isArray(keys) ? keys.length : 0;
      await requestOf(store.clear());
      await done;
      return count;
    },
  };
}

/** Opens the browser's store, or answers `undefined` when this browser refuses one. */
export async function openQueueBackend(): Promise<QueueBackend | undefined> {
  if (typeof indexedDB === 'undefined') return undefined;
  try {
    return createIndexedDbBackend(await openDatabase());
  } catch {
    return undefined;
  }
}

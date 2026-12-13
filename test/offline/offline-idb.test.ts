import { canonicalHash, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { UnreadableDraftError } from '@azx-pbc/axiom-runtime/cache';
import { IDBFactory as FakeIDBFactory, IDBObjectStore as FakeIDBObjectStore } from 'fake-indexeddb';
import { openIndexedDbOfflineStore } from '@azx-pbc/axiom-web/offline';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TABLE,
  artifactOf,
  artifactPinOf,
  datasetPinOf,
  describeOfflineStoreContract,
  describeOfflineStoreCorruptionContract,
  describeOfflineStoreRestartContract,
  envelopeOf,
} from './offline-store-conformance.js';
import type {
  DurableOfflineStoreFixture,
  OpenDurableOfflineStore,
  StoredBytesEditor,
} from './offline-store-conformance.js';

/**
 * The IndexedDB adapter, proved where a browser proves it.
 *
 * The shared conformance suites are registered here over a fresh `IDBFactory` per fixture, so the
 * adapter is held to the same contract as the in-memory reference and both SQLite bridges. The
 * cases beside the registration are the ones only a real IndexedDB engine shows: an open request
 * that is blocked by another connection, a schema another writer left at another shape, the
 * unique-token index that makes one claim token own one row, a write that fails mid-publication,
 * and the version-change release a browser requires before it will upgrade.
 *
 * Nothing here stubs a global: `fake-indexeddb` supplies a factory, the store takes it as an
 * argument, and two fixtures never share a database.
 */

const ARTIFACT_STORE = 'artifact';
const DRAFT_STORE = 'draft';
const QUEUE_STORE = 'submission_queue';

/** The name every fresh factory's fixture database is opened under. */
const CONTRACT_DATABASE = 'axiom.offline.contract';

/** A fresh factory names one isolated database, so cases cannot see each other's rows. */
const openAdapter: OpenDurableOfflineStore = () => openFixture(new FakeIDBFactory());

const openStores: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of openStores.splice(0)) await close();
});

/** A JSON object, as a raw IndexedDB row reads back. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Opens a database at a stated version and closes it again, for the cases that plant bytes. */
function plantDatabase(
  factory: IDBFactory,
  name: string,
  version: number,
  shape: (database: IDBDatabase) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const request = factory.open(name, version);
    request.onupgradeneeded = () => {
      shape(request.result);
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => {
      reject(request.error ?? new Error('the planted database could not be opened'));
    };
    request.onblocked = () => {
      reject(new Error('the planted database was blocked'));
    };
  });
}

/** The current schema, planted before a case opens the adapter over it. */
function createCurrentSchema(database: IDBDatabase) {
  database.createObjectStore(ARTIFACT_STORE, { keyPath: ['artifactId', 'artifactVersion'] });
  const datasets = database.createObjectStore('dataset', {
    keyPath: ['tableId', 'tableVersion'],
  });
  database.createObjectStore(DRAFT_STORE, { keyPath: 'draftId' });
  database.createObjectStore('report', { keyPath: 'reportId' });
  const queue = database.createObjectStore(QUEUE_STORE, { keyPath: 'submissionId' });
  queue.createIndex('by_pending', ['status', 'queuedAt', 'submissionId']);
  queue.createIndex('by_queue_order', ['queuedAt', 'submissionId']);
  queue.createIndex('by_claim_token', 'claimToken', { unique: true });
  queue.createIndex('by_status_claimed_at', ['status', 'claimedAt']);
  return { datasets, queue };
}

/** Runs one raw transaction against a database the store also holds open. */
function rawWrite(
  factory: IDBFactory,
  name: string,
  storeName: string,
  change: (store: IDBObjectStore, fail: (error: unknown) => void) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const request = factory.open(name);
    request.onerror = () => {
      reject(request.error ?? new Error('the raw database open failed'));
    };
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction(storeName, 'readwrite');
      const fail = (error: unknown): void => {
        database.close();
        reject(error);
      };
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => {
        fail(transaction.error ?? new Error('the raw transaction failed'));
      };
      transaction.onabort = () => {
        fail(transaction.error ?? new Error('the raw transaction was aborted'));
      };
      change(transaction.objectStore(storeName), fail);
    };
  });
}

/** Replaces one stored row's members with raw bytes, past the store's own checks. */
function replaceRow(
  factory: IDBFactory,
  name: string,
  storeName: string,
  key: IDBValidKey,
  members: Readonly<Record<string, unknown>>,
): Promise<void> {
  return rawWrite(factory, name, storeName, (store, fail) => {
    const read = store.get(key);
    read.onerror = () => {
      fail(read.error ?? new Error('the raw read failed'));
    };
    read.onsuccess = () => {
      const row: unknown = read.result;
      if (!isRecord(row)) return;
      const write = store.put({ ...row, ...members });
      write.onerror = () => {
        fail(write.error ?? new Error('the raw write failed'));
      };
    };
  });
}

/** Writes one raw row past the store's own checks. */
function writeRow(
  factory: IDBFactory,
  name: string,
  storeName: string,
  row: Readonly<Record<string, unknown>>,
): Promise<void> {
  return rawWrite(factory, name, storeName, (store, fail) => {
    const write = store.put(row);
    write.onerror = () => {
      fail(write.error ?? new Error('the raw write failed'));
    };
  });
}

/** The writes a corruption case makes behind the adapter's back. */
function editorOf(factory: IDBFactory, name: string): StoredBytesEditor {
  return {
    replaceArtifactDocument: (pin, document) =>
      replaceRow(factory, name, ARTIFACT_STORE, [pin.artifactId, pin.artifactVersion], {
        document,
      }),
    replaceDatasetDocument: (pin, document) =>
      replaceRow(factory, name, 'dataset', [pin.tableId, pin.tableVersion], { document }),
    replaceDraftValues: (draftId, values) =>
      replaceRow(factory, name, DRAFT_STORE, draftId, { valuesJson: values }),
    replaceDraftRowKeys: (draftId, rowKeys) =>
      replaceRow(factory, name, DRAFT_STORE, draftId, { rowKeysJson: rowKeys }),
    replaceReportBody: (reportId, report) =>
      replaceRow(factory, name, 'report', reportId, { reportJson: report }),
    replaceReportHash: (reportId, reportHash) =>
      replaceRow(factory, name, 'report', reportId, { reportHash }),
  };
}

/** An adapter over one factory, reopened over the same bytes by `restart`. */
function openFixture(factory: IDBFactory): Promise<DurableOfflineStoreFixture> {
  const name = CONTRACT_DATABASE;
  return openIndexedDbOfflineStore({ factory, databaseName: name }).then((store) => ({
    store,
    close: () => store.close(),
    restart: async (): Promise<DurableOfflineStoreFixture> => {
      await store.close();
      return openFixture(factory);
    },
    editor: editorOf(factory, name),
  }));
}

describeOfflineStoreContract('the IndexedDB adapter', openAdapter);
describeOfflineStoreRestartContract('the IndexedDB adapter', openAdapter);
describeOfflineStoreCorruptionContract('the IndexedDB adapter', openAdapter);

describe('the IndexedDB adapter under contention', () => {
  it('answers exactly one of two connections claiming the next submission', async () => {
    const factory = new FakeIDBFactory();
    const first = await openFixture(factory);
    const second = await openFixture(factory);
    openStores.push(first.close, second.close);

    await first.store.enqueue(envelopeOf('s_race', { queuedAt: '2026-09-01T09:00:00.000Z' }));
    const outcomes = await Promise.all([
      first.store.claimNext({
        claimant: 'tab-a',
        claimToken: 't-a',
        claimedAt: '2026-09-01T09:00:01.000Z',
      }),
      second.store.claimNext({
        claimant: 'tab-b',
        claimToken: 't-b',
        claimedAt: '2026-09-01T09:00:01.000Z',
      }),
    ]);

    const claims = outcomes.filter((claim) => claim !== undefined);
    expect(claims).toHaveLength(1);
    const claim = claims[0];
    if (claim === undefined) throw new Error('neither connection claimed the submission');
    expect(claim.submission.submissionId).toBe('s_race');
    await expect(first.store.markSent(claim.claimToken, '2026-09-01T09:00:02.000Z')).resolves.toBe(
      true,
    );
  });

  it('answers exactly one publication of one version with different bytes', async () => {
    const factory = new FakeIDBFactory();
    const first = await openFixture(factory);
    const second = await openFixture(factory);
    openStores.push(first.close, second.close);

    const held = artifactOf(1, []);
    const changed = artifactOf(1, [TABLE]);
    const outcomes = await Promise.all([
      first.store.publish({ artifact: held, expectedSha256: canonicalHash(held) }),
      second.store.publish({ artifact: changed, expectedSha256: canonicalHash(changed) }),
    ]);
    expect(outcomes.filter((outcome) => outcome.kind === 'published')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.kind === 'refused')).toMatchObject([
      { reason: 'artifact_conflict' },
    ]);
  });
});

describe('the IndexedDB adapter refusals', () => {
  it('refuses a database a newer build has already written', async () => {
    const factory = new FakeIDBFactory();
    const name = 'axiom.offline.newer';
    await plantDatabase(factory, name, 2, (database) => {
      database.createObjectStore(QUEUE_STORE, { keyPath: 'submissionId' });
    });

    const failure = await openIndexedDbOfflineStore({ factory, databaseName: name }).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(DOMException);
    if (!(failure instanceof DOMException))
      throw new Error('the opener refused with something else');
    expect(failure.name).toBe('VersionError');
  });

  it('refuses a database at this version whose stores are not this build’s, and closes it', async () => {
    const factory = new FakeIDBFactory();
    const name = 'axiom.offline.mismatched';
    await plantDatabase(factory, name, 1, (database) => {
      database.createObjectStore('some_other_store', { keyPath: 'id' });
    });

    const failure = await openIndexedDbOfflineStore({ factory, databaseName: name }).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    if (!(failure instanceof Error)) throw new Error('the opener refused with something else');
    expect(failure.message).toContain('has no artifact store');
    expect(failure.message).toContain('has no submission_queue store');

    // The refused connection was released, so the database can be deleted rather than held open.
    await expect(deleteDatabase(factory, name)).resolves.toBeUndefined();
  });

  it('refuses a same-version queue whose claim-token index is not unique', async () => {
    const factory = new FakeIDBFactory();
    const name = 'axiom.offline.nonunique_tokens';
    await plantDatabase(factory, name, 1, (database) => {
      const { queue } = createCurrentSchema(database);
      queue.deleteIndex('by_claim_token');
      queue.createIndex('by_claim_token', 'claimToken', { unique: false });
    });

    const opening = openIndexedDbOfflineStore({ factory, databaseName: name }).then((store) => {
      openStores.push(() => store.close());
      return store;
    });
    await expect(opening).rejects.toThrow(/by_claim_token.*unique/u);
  });

  it('reports an upgrade failure rather than the abort it causes', async () => {
    const factory = new RaisedVersionFactory();
    const name = 'axiom.offline.failed_upgrade';
    await plantDatabase(factory, name, 1, (database) => {
      database.createObjectStore(ARTIFACT_STORE, { keyPath: 'artifactId' });
    });
    factory.raised = true;

    const failure = await openIndexedDbOfflineStore({ factory, databaseName: name }).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ name: 'ConstraintError' });
    await expect(deleteDatabase(factory, name)).resolves.toBeUndefined();
  });

  it('refuses an upgrade blocked by another connection and closes the late connection', async () => {
    const factory = new RaisedVersionFactory();
    const name = 'axiom.offline.blocked';
    await plantDatabase(factory, name, 1, () => {
      // An empty version-1 database: the next upgrade has every store to create.
    });
    const held = await holdDatabase(factory, name, 1);

    factory.raised = true;
    const failure = await openIndexedDbOfflineStore({ factory, databaseName: name }).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    if (!(failure instanceof Error)) throw new Error('the opener refused with something else');
    expect(failure.message).toContain('held open by an older connection');

    const upgrade = factory.opened.at(-1);
    if (upgrade === undefined) throw new Error('the raised-version open was not recorded');
    const succeeded = new Promise<void>((resolve) => {
      upgrade.addEventListener('success', () => resolve(), { once: true });
    });
    held.close();
    await succeeded;

    // The connection the blocked call eventually opened belongs to no caller, so the opener
    // released it: a closed database refuses to start a transaction.
    expect(() => upgrade.result.transaction(QUEUE_STORE, 'readonly')).toThrow();
  });
});

describe('the IndexedDB adapter lifecycle', () => {
  it('releases the database and reports the callback when another connection upgrades it', async () => {
    const factory = new FakeIDBFactory();
    const name = 'axiom.offline.versionchange';
    let changes = 0;
    const store = await openIndexedDbOfflineStore({
      factory,
      databaseName: name,
      onVersionChange: () => {
        changes += 1;
      },
    });
    openStores.push(() => store.close());
    await store.enqueue(envelopeOf('s_before_upgrade'));

    await plantDatabase(factory, name, 2, () => {
      // The other connection's upgrade; this case only needs it to complete.
    });

    expect(changes).toBe(1);
    await expect(store.readSubmissions()).rejects.toThrow(/offline store is closed/);
    // Closing a store another connection already released stays a no-op.
    await expect(store.close()).resolves.toBeUndefined();
  });

  it('closes directly, refuses subsequent operations, stays idempotent, and releases the database', async () => {
    const factory = new FakeIDBFactory();
    const name = 'axiom.offline.direct_close';
    const store = await openIndexedDbOfflineStore({ factory, databaseName: name });
    await store.enqueue(envelopeOf('s_before_close'));

    await store.close();
    await expect(store.readSubmissions()).rejects.toThrow(/offline store is closed/);
    await expect(store.close()).resolves.toBeUndefined();
    await expect(deleteDatabase(factory, name)).resolves.toBeUndefined();
  });
});

describe('the IndexedDB adapter corruption handling', () => {
  it('refuses a queue row with an unknown status rather than reporting an empty queue', async () => {
    const factory = new FakeIDBFactory();
    const fixture = await openFixture(factory);
    openStores.push(fixture.close);
    await writeRow(factory, CONTRACT_DATABASE, QUEUE_STORE, {
      ...rowOf('s_unknown_status', undefined),
      status: 'unknown',
    });

    await expect(
      fixture.store.claimNext({
        claimant: 'worker',
        claimToken: 'token-corruption',
        claimedAt: '2026-09-01T09:00:02.000Z',
      }),
    ).rejects.toThrow(/states no known status/u);
  });

  it('reports a draft row with a non-text member as unreadable', async () => {
    const factory = new FakeIDBFactory();
    const fixture = await openFixture(factory);
    openStores.push(fixture.close);
    await writeRow(factory, CONTRACT_DATABASE, DRAFT_STORE, {
      draftId: 'draft_malformed_row',
      schemaId: 's_offline_contract',
      schemaVersion: 1,
      valuesJson: 17,
      rowKeysJson: '{}',
      updatedAt: '2026-09-01T09:00:00.000Z',
    });

    const failure = await fixture.store
      .readDraft('draft_malformed_row')
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(UnreadableDraftError);
    if (!(failure instanceof UnreadableDraftError)) {
      throw new Error('the store refused a malformed draft row with something else');
    }
    expect(failure.cause).toBeInstanceOf(Error);
  });

  it('reports a medium read failure on readDraft as a plain error rather than UnreadableDraftError', async () => {
    const factory = new FakeIDBFactory();
    const store = await openIndexedDbOfflineStore({
      factory,
      databaseName: 'axiom.offline.closed_draft_read',
    });
    await store.close();

    const failure = await store.readDraft('draft_closed').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(UnreadableDraftError);
  });
});

describe('the IndexedDB adapter queue invariants', () => {
  it('files one claim token on at most one row and keeps unclaimed rows out of the index', async () => {
    const factory = new FakeIDBFactory();
    const name = CONTRACT_DATABASE;
    const fixture = await openFixture(factory);
    openStores.push(fixture.close);

    // Two rows carrying the same token are refused by the unique sparse index, so the schema
    // itself cannot hold the two-claims-one-token state `claimNext` guards against.
    await writeRow(factory, name, QUEUE_STORE, rowOf('s_first', 'shared-token'));
    await expect(
      writeRow(factory, name, QUEUE_STORE, rowOf('s_second', 'shared-token')),
    ).rejects.toMatchObject({ name: 'ConstraintError' });

    // Rows with no token are absent from the index rather than filing an empty key, so any
    // number of unclaimed rows may exist.
    await writeRow(factory, name, QUEUE_STORE, rowOf('s_third', undefined));
    await expect(fixture.store.readSubmissions()).resolves.toHaveLength(2);
  });

  it('rolls a publication back when starting a dataset write throws', async () => {
    const factory = new FakeIDBFactory();
    const fixture = await openFixture(factory);
    openStores.push(fixture.close);

    const original = FakeIDBObjectStore.prototype.put;
    let writes = 0;
    const failing = vi.spyOn(FakeIDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      writes += 1;
      if (writes === 2) throw new DOMException('the device is out of space', 'QuotaExceededError');
      return original.apply(this, args);
    });
    const artifact = artifactOf(1, [TABLE]);
    try {
      await expect(
        fixture.store.publish({
          artifact,
          expectedSha256: canonicalHash(artifact),
          datasets: [TABLE],
        }),
      ).rejects.toMatchObject({ name: 'QuotaExceededError' });
    } finally {
      failing.mockRestore();
    }

    await expect(fixture.store.readArtifact(artifactPinOf(artifact))).resolves.toBeUndefined();
    await expect(fixture.store.readDatasets([datasetPinOf(TABLE)])).resolves.toEqual([]);
  });

  it('rolls a publication back when a write fails after the artifact was written', async () => {
    const factory = new FakeIDBFactory();
    await plantDatabase(factory, CONTRACT_DATABASE, 1, (database) => {
      const { datasets } = createCurrentSchema(database);
      // A second writer's unique index makes the dataset request fail asynchronously, after the
      // artifact request has succeeded. This is the event path a device quota or constraint uses.
      datasets.createIndex('by_document', 'document', { unique: true });
    });
    await writeRow(factory, CONTRACT_DATABASE, 'dataset', {
      tableId: 't_conflicting',
      tableVersion: 1,
      sha256: canonicalHash(TABLE),
      document: canonicalizeRestricted(TABLE),
    });
    const fixture = await openFixture(factory);
    openStores.push(fixture.close);

    const artifact = artifactOf(1, [TABLE]);
    await expect(
      fixture.store.publish({
        artifact,
        expectedSha256: canonicalHash(artifact),
        datasets: [TABLE],
      }),
    ).rejects.toMatchObject({ name: 'ConstraintError' });

    // The transaction aborted, so the artifact write the failure followed is not observable,
    // and neither is the dataset the caller asked to publish with it.
    await expect(fixture.store.readArtifact(artifactPinOf(artifact))).resolves.toBeUndefined();
    await expect(fixture.store.readDatasets([datasetPinOf(TABLE)])).resolves.toEqual([]);
  });
});

/** One raw queue row, as the schema files it. */
function rowOf(
  submissionId: string,
  claimToken: string | undefined,
): Readonly<Record<string, unknown>> {
  return {
    submissionId,
    schemaId: 's_offline_contract',
    schemaVersion: 1,
    artifactSha256: 'a'.repeat(64),
    reportId: `report-${submissionId}`,
    reportHash: 'b'.repeat(64),
    payloadJson: '{}',
    status: claimToken === undefined ? 'queued' : 'claimed',
    queuedAt: '2026-09-01T09:00:00.000Z',
    ...(claimToken === undefined
      ? {}
      : { claimToken, claimedAt: '2026-09-01T09:00:01.000Z', claimedBy: 'raw' }),
  };
}

/** Deletes a database, answering the refusal if a connection still holds it open. */
function deleteDatabase(factory: IDBFactory, name: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const request = factory.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('the database could not be deleted'));
    request.onblocked = () => reject(new Error('the database is still held open'));
  });
}

/** Holds a database open at a stated version, as another tab does. */
function holdDatabase(factory: IDBFactory, name: string, version: number): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(name, version);
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => reject(request.error ?? new Error('the held database did not open'));
  });
}

/**
 * A factory that asks for the next schema version, which is how the blocked branch is reached.
 *
 * The store opens version 1, and a version-1 database never upgrades, so no other open can block
 * it. The branch is reached on the release that raises the schema version, when a tab still holds
 * the previous one open; this factory states that upgrade so the branch is exercised now rather
 * than first in production.
 */
class RaisedVersionFactory extends FakeIDBFactory {
  raised = false;
  readonly opened: IDBOpenDBRequest[] = [];

  override open(name: string, version?: number): IDBOpenDBRequest {
    const wanted = this.raised ? (version ?? 1) + 1 : version;
    const request = super.open(name, wanted);
    this.opened.push(request);
    return request;
  }
}

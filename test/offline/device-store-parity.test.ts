import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { canonicalHash, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationReport, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import type {
  ArtifactPin,
  DatasetPin,
  PublishRequest,
  StoredDraft,
  StoredReport,
  SubmissionEnvelope,
} from '@azx-pbc/axiom-runtime/cache';
import { afterAll, describe, expect, it } from 'vitest';
import {
  SqliteDeviceStore,
  UnreadableDraftError,
  openMigratedStore,
} from '../../examples/mobile-rn-expo/src/offline/store.js';
import { wrapNodeSqliteForDeviceStore } from './device-sqlite-adapter.js';

/**
 * Contract parity executed directly against `examples/mobile-rn-expo/src/offline/store.ts`
 * (`SqliteDeviceStore`) over real SQLite files: artifact and dataset publication and reads,
 * draft round trips, queue claiming, crash-restart stale-claim recovery, the v1-to-v2 principal
 * authority migration, contention with another process holding the write lock, and handle
 * release when opening fails.
 */

const AT = '2026-09-01T09:00:00.000Z';

/** The one table the parity artifact pins; its window and values are irrelevant to storage. */
const DATASET: LookupTableDocument = {
  tableId: 't_parity',
  tableVersion: 1,
  binding: 'data',
  kind: 'set',
  values: ['one', 'two'],
};

/** A stored artifact that pins the datasets it is published with. */
function artifactOf(
  schemaVersion = 1,
  datasets: readonly LookupTableDocument[] = [DATASET],
): CompiledSchema {
  return {
    schemaId: 's_device_parity',
    schemaVersion,
    exprVersion: 1,
    fields: [],
    datasets: datasets.map((document) => ({
      tableId: document.tableId,
      tableVersion: document.tableVersion,
      sha256: canonicalHash(document),
    })),
  };
}

function requestOf(
  artifact: CompiledSchema,
  datasets: readonly LookupTableDocument[] = [DATASET],
): PublishRequest {
  return { artifact, expectedSha256: canonicalHash(artifact), datasets };
}

function datasetPinOf(document: LookupTableDocument): DatasetPin {
  return {
    tableId: document.tableId,
    tableVersion: document.tableVersion,
    sha256: canonicalHash(document),
  };
}

function artifactPinOf(artifact: CompiledSchema): ArtifactPin {
  return {
    artifactId: artifact.schemaId,
    artifactVersion: artifact.schemaVersion,
    sha256: canonicalHash(artifact),
  };
}

function draftOf(values: Record<string, unknown>, updatedAt = AT): StoredDraft {
  return {
    draftId: 'draft_parity',
    schemaId: 's_device_parity',
    schemaVersion: 1,
    values,
    rowKeys: { f_rows: [7, 'row_b'] },
    updatedAt,
  };
}

function envelopeOf(
  submissionId: string,
  overrides: Partial<SubmissionEnvelope> = {},
): SubmissionEnvelope {
  return {
    submissionId,
    schemaId: 's_device_parity',
    schemaVersion: 1,
    artifactSha256: 'a'.repeat(64),
    reportId: `report-${submissionId}`,
    reportHash: 'b'.repeat(64),
    payload: { values: { f_choice: 'one' } },
    queuedAt: AT,
    principal: 'principal-a',
    ...overrides,
  };
}

function sealedReport(): EvaluationReport {
  const body: Omit<EvaluationReport, 'reportHash'> = {
    schemaId: 's_device_parity',
    schemaVersion: 1,
    exprVersion: 1,
    behaviorHash: 'c'.repeat(64),
    status: 'PASS',
    accessVersion: 0,
    access: [],
    rules: [],
    diagnostics: [],
    lookups: [],
  };
  return { ...body, reportHash: canonicalHash(body) };
}

const scratchRoot = mkdtempSync(path.join(tmpdir(), 'axiom-device-store-'));
const openDatabases: DatabaseSync[] = [];
let databaseCount = 0;

function nextDatabasePath(prefix: string): string {
  databaseCount += 1;
  return path.join(scratchRoot, `${prefix}-${String(databaseCount)}.db`);
}

/** A file that already declares a schema newer than this build can read. */
function seedNewerSchema(file: string): void {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA user_version = 99;');
  db.close();
}

async function openDeviceStoreOnNode(file = nextDatabasePath('device')): Promise<{
  readonly db: DatabaseSync;
  readonly store: SqliteDeviceStore;
}> {
  const db = new DatabaseSync(file, { timeout: 5_000 });
  openDatabases.push(db);
  const store = new SqliteDeviceStore(wrapNodeSqliteForDeviceStore(db));
  await store.migrate();
  return { db, store };
}

function seedV1Database(file: string): void {
  const db = new DatabaseSync(file, { timeout: 5_000 });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    BEGIN IMMEDIATE;
    CREATE TABLE artifact (
      artifact_id TEXT NOT NULL,
      artifact_version INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      document TEXT NOT NULL,
      PRIMARY KEY (artifact_id, artifact_version)
    ) WITHOUT ROWID;
    CREATE TABLE dataset (
      table_id TEXT NOT NULL,
      table_version INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      document TEXT NOT NULL,
      PRIMARY KEY (table_id, table_version)
    ) WITHOUT ROWID;
    CREATE TABLE draft (
      draft_id TEXT PRIMARY KEY,
      schema_id TEXT NOT NULL,
      schema_version INTEGER NOT NULL,
      values_json TEXT NOT NULL,
      row_keys_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE report (
      report_id TEXT PRIMARY KEY,
      schema_id TEXT NOT NULL,
      schema_version INTEGER NOT NULL,
      report_hash TEXT NOT NULL,
      report_json TEXT NOT NULL,
      sealed_at TEXT NOT NULL
    );
    CREATE TABLE submission_queue (
      submission_id TEXT PRIMARY KEY,
      schema_id TEXT NOT NULL,
      schema_version INTEGER NOT NULL,
      artifact_sha256 TEXT NOT NULL,
      report_id TEXT NOT NULL,
      report_hash TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('queued', 'claimed', 'sent')),
      queued_at TEXT NOT NULL,
      claimed_at TEXT,
      claimed_by TEXT,
      claim_token TEXT UNIQUE,
      sent_at TEXT
    );
    CREATE INDEX submission_queue_pending
      ON submission_queue (status, queued_at, submission_id);
    PRAGMA user_version = 1;
    COMMIT;
  `);
  db.prepare(
    `INSERT INTO submission_queue (
       submission_id, schema_id, schema_version, artifact_sha256, report_id, report_hash,
       payload_json, status, queued_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
  ).run(
    'sub_legacy_v1',
    's_device_parity',
    1,
    'a'.repeat(64),
    'report_legacy_v1',
    'd'.repeat(64),
    canonicalizeRestricted({ values: { f_choice: 'one' } }),
    '2026-09-01T08:00:00.000Z',
  );
  db.close();
}

afterAll(() => {
  for (const db of openDatabases.splice(0)) {
    try {
      db.close();
    } catch {
      // Closing an already closed database is expected after restart tests.
    }
  }
  rmSync(scratchRoot, { recursive: true, force: true });
});

describe('SqliteDeviceStore contract parity', () => {
  it('answers undefined instead of throwing when reusing an active claimToken', async () => {
    const { store } = await openDeviceStoreOnNode();
    expect(await store.enqueue(envelopeOf('s0'))).toBe('queued');
    expect(await store.enqueue(envelopeOf('s1'))).toBe('queued');

    const first = await store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT });
    expect(first?.submission.submissionId).toBe('s0');

    await expect(
      store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT }),
    ).resolves.toBeUndefined();

    const other = await store.claimNext({ claimant: 'other', claimToken: 't1', claimedAt: AT });
    expect(other?.submission.submissionId).toBe('s1');
  });

  it('claims oldest queued submission by (queuedAt, submissionId)', async () => {
    const { store } = await openDeviceStoreOnNode();
    await store.enqueue(envelopeOf('s_later', { queuedAt: '2026-09-01T09:00:05.000Z' }));
    await store.enqueue(envelopeOf('s_earlier_b', { queuedAt: '2026-09-01T09:00:01.000Z' }));
    await store.enqueue(envelopeOf('s_earlier_a', { queuedAt: '2026-09-01T09:00:01.000Z' }));

    const first = await store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT });
    expect(first?.submission.submissionId).toBe('s_earlier_a');
    const second = await store.claimNext({ claimant: 'worker', claimToken: 't1', claimedAt: AT });
    expect(second?.submission.submissionId).toBe('s_earlier_b');
  });

  it('refuses a tampered report body at a held id in saveReport', async () => {
    const { store } = await openDeviceStoreOnNode();
    const sealed = sealedReport();
    const held: StoredReport = {
      reportId: 'r1',
      schemaId: sealed.schemaId,
      schemaVersion: sealed.schemaVersion,
      reportHash: sealed.reportHash,
      report: sealed,
      sealedAt: AT,
    };
    expect(await store.saveReport(held)).toBe(true);

    const edited: EvaluationReport = { ...sealed, status: 'FAIL' };
    await expect(
      store.saveReport({ ...held, report: edited, reportHash: sealed.reportHash }),
    ).resolves.toBe(false);
  });

  it('enumerates submissions and recovers a dead claimant across crash and restart', async () => {
    const file = nextDatabasePath('device-crash-reclaim');
    const first = await openDeviceStoreOnNode(file);
    await first.store.enqueue(
      envelopeOf('s_crash', { queuedAt: '2026-09-01T09:00:00.000Z', principal: 'principal-a' }),
    );
    await first.store.enqueue(
      envelopeOf('s_fresh', { queuedAt: '2026-09-01T09:00:02.000Z', principal: 'principal-b' }),
    );

    const deadClaim = await first.store.claimNext({
      claimant: 'crashed-worker',
      claimToken: 'lost-token',
      claimedAt: '2026-09-01T09:00:05.000Z',
    });
    expect(deadClaim?.submission.submissionId).toBe('s_crash');

    const freshClaim = await first.store.claimNext({
      claimant: 'live-worker',
      claimToken: 'live-token',
      claimedAt: '2026-09-01T09:02:00.000Z',
    });
    expect(freshClaim?.submission.submissionId).toBe('s_fresh');
    await first.store.close();

    const second = await openDeviceStoreOnNode(file);
    try {
      const listed = await second.store.readSubmissions();
      expect(listed).toEqual([
        {
          status: 'claimed',
          submission: envelopeOf('s_crash', {
            queuedAt: '2026-09-01T09:00:00.000Z',
            principal: 'principal-a',
          }),
          claimant: 'crashed-worker',
          claimedAt: '2026-09-01T09:00:05.000Z',
        },
        {
          status: 'claimed',
          submission: envelopeOf('s_fresh', {
            queuedAt: '2026-09-01T09:00:02.000Z',
            principal: 'principal-b',
          }),
          claimant: 'live-worker',
          claimedAt: '2026-09-01T09:02:00.000Z',
        },
      ]);
      for (const entry of listed) {
        expect('claimToken' in entry).toBe(false);
      }

      // Exact boundary does not reclaim.
      expect(await second.store.reclaimStale({ staleBefore: '2026-09-01T09:00:05.000Z' })).toEqual(
        [],
      );

      // Reclaim claims strictly earlier than 09:01:00 reopens only `s_crash`.
      expect(await second.store.reclaimStale({ staleBefore: '2026-09-01T09:01:00.000Z' })).toEqual([
        's_crash',
      ]);
      expect(await second.store.markSent('lost-token', '2026-09-01T09:01:05.000Z')).toBe(false);
      expect(await second.store.requeue('lost-token')).toBe(false);

      const recovered = await second.store.claimNext({
        claimant: 'recovered-worker',
        claimToken: 'fresh-token',
        claimedAt: '2026-09-01T09:01:10.000Z',
      });
      expect(recovered?.submission.submissionId).toBe('s_crash');
      expect(recovered?.submission.principal).toBe('principal-a');
      expect(await second.store.markSent('fresh-token', '2026-09-01T09:01:11.000Z')).toBe(true);

      // Targeted reclaim by identity reopens `s_fresh` once stale.
      expect(
        await second.store.reclaimStale({
          staleBefore: '2026-09-01T09:03:00.000Z',
          submissionId: 's_fresh',
        }),
      ).toEqual(['s_fresh']);
    } finally {
      await second.store.close();
    }
  });

  it('migrates schema v1 to v2 without fabricating a principal and enforces principal authority on restart flush', async () => {
    const file = nextDatabasePath('device-v1-v2');
    seedV1Database(file);

    const first = await openDeviceStoreOnNode(file);
    const versionRow = first.db.prepare('PRAGMA user_version').get();
    expect(versionRow?.['user_version']).toBe(2);

    // Idempotent second migrate.
    await first.store.migrate();

    await first.store.enqueue(
      envelopeOf('sub_principal_a', {
        queuedAt: '2026-09-01T09:00:00.000Z',
        principal: 'principal-a',
      }),
    );
    await first.store.close();

    // Restart under Principal B's ambient session.
    const ambientPrincipal = 'principal-b';
    const second = await openDeviceStoreOnNode(file);
    try {
      const sent: { readonly submissionId: string; readonly executedAs: string }[] = [];
      const refused: string[] = [];

      let attempt = 0;
      for (;;) {
        attempt += 1;
        const claim = await second.store.claimNext({
          claimant: `flush-${ambientPrincipal}`,
          claimToken: `token-${String(attempt)}`,
          claimedAt: `2026-09-01T10:00:0${String(attempt)}.000Z`,
        });
        if (claim === undefined) break;
        const recorded = claim.submission.principal;
        if (recorded === undefined || recorded.trim() === '') {
          refused.push(claim.submission.submissionId);
          continue;
        }
        sent.push({ submissionId: claim.submission.submissionId, executedAs: recorded });
        expect(await second.store.markSent(claim.claimToken, '2026-09-01T10:01:00.000Z')).toBe(
          true,
        );
      }

      expect(sent).toEqual([{ submissionId: 'sub_principal_a', executedAs: 'principal-a' }]);
      expect(refused).toEqual(['sub_legacy_v1']);
    } finally {
      await second.store.close();
    }
  });

  it('migrates a brand-new SQLite file concurrently from two processes without busy or duplicate-table errors', {
    timeout: 60_000,
  }, async () => {
    const file = nextDatabasePath('device-concurrent-open');
    const runWorker = promisify(execFile);
    const storeUrl = new URL('../../examples/mobile-rn-expo/src/offline/store.ts', import.meta.url)
      .href;
    const adapterUrl = new URL('./device-sqlite-adapter.ts', import.meta.url).href;
    const workerScript = `
import { DatabaseSync } from 'node:sqlite';
import { SqliteDeviceStore } from ${JSON.stringify(storeUrl)};
import { wrapNodeSqliteForDeviceStore } from ${JSON.stringify(adapterUrl)};
const [dbFile] = process.argv.slice(1);
// Bare connection without a JS timeout option proves migrate() configures PRAGMA busy_timeout.
const db = new DatabaseSync(dbFile);
const store = new SqliteDeviceStore(wrapNodeSqliteForDeviceStore(db));
await store.migrate();
const version = db.prepare('PRAGMA user_version').get()?.user_version;
const busyTimeout = db.prepare('PRAGMA busy_timeout').get()?.timeout;
process.stdout.write(JSON.stringify({ version, busyTimeout }));
await store.close();
`;
    const spawn = async (): Promise<unknown> => {
      const { stdout } = await runWorker(
        process.execPath,
        ['--input-type=module', '-e', workerScript, file],
        { timeout: 15_000 },
      );
      return JSON.parse(stdout);
    };

    const [first, second] = await Promise.all([spawn(), spawn()]);
    expect(first).toEqual({ version: 2, busyTimeout: 5000 });
    expect(second).toEqual({ version: 2, busyTimeout: 5000 });
  });

  it('preserves the original SQLite error when a failing statement auto-rolls back the transaction', async () => {
    const db = new DatabaseSync(nextDatabasePath('device-auto-rollback'));
    try {
      db.exec('CREATE TABLE t_rollback (id INTEGER PRIMARY KEY ON CONFLICT ROLLBACK);');
      db.exec('INSERT INTO t_rollback (id) VALUES (1);');
      const wrapped = wrapNodeSqliteForDeviceStore(db);

      await expect(
        wrapped.withExclusiveTransactionAsync(async (txn) => {
          await txn.runAsync('INSERT INTO t_rollback (id) VALUES (1)');
        }),
      ).rejects.toThrow(/UNIQUE constraint failed/);
    } finally {
      db.close();
    }
  });
});

describe('SqliteDeviceStore artifact, dataset, and draft storage', () => {
  it('publishes an artifact and its dataset, and reads both back by pin', async () => {
    const { db, store } = await openDeviceStoreOnNode();
    const artifact = artifactOf();
    const pin = artifactPinOf(artifact);

    await expect(store.publish(requestOf(artifact))).resolves.toEqual({
      kind: 'published',
      artifact: { ...pin, document: artifact },
      datasets: [{ ...datasetPinOf(DATASET), document: DATASET }],
    });

    await expect(store.readArtifact(pin)).resolves.toEqual({ ...pin, document: artifact });
    // The pin is the bytes, so the same version under another digest is a miss rather than a hit.
    await expect(store.readArtifact({ ...pin, sha256: 'f'.repeat(64) })).resolves.toBeUndefined();
    await expect(store.readDatasets([datasetPinOf(DATASET)])).resolves.toEqual([
      { ...datasetPinOf(DATASET), document: DATASET },
    ]);
    const absent: DatasetPin = { tableId: 't_absent', tableVersion: 1, sha256: 'e'.repeat(64) };
    await expect(store.readDatasets([absent, datasetPinOf(DATASET)])).resolves.toHaveLength(1);

    // Republishing identical bytes is idempotent: one row per version, not two.
    await expect(store.publish(requestOf(artifact))).resolves.toMatchObject({ kind: 'published' });
    expect(db.prepare('SELECT COUNT(*) AS held FROM artifact').get()?.['held']).toBe(1);
    expect(db.prepare('SELECT COUNT(*) AS held FROM dataset').get()?.['held']).toBe(1);
  });

  it('refuses an artifact or dataset whose bytes do not match their pins', async () => {
    const { store } = await openDeviceStoreOnNode();
    const artifact = artifactOf();
    const pin = artifactPinOf(artifact);

    await expect(
      store.publish({ ...requestOf(artifact), expectedSha256: 'f'.repeat(64) }),
    ).resolves.toMatchObject({
      kind: 'refused',
      reason: 'artifact_digest_mismatch',
      actual: pin.sha256,
    });
    await expect(store.readArtifact(pin)).resolves.toBeUndefined();

    const unpinned: LookupTableDocument = { ...DATASET, tableId: 't_unpinned' };
    await expect(store.publish(requestOf(artifact, [unpinned]))).resolves.toMatchObject({
      kind: 'refused',
      reason: 'dataset_unpinned',
      tables: [{ tableId: 't_unpinned', tableVersion: 1 }],
    });
    await expect(store.readArtifact(pin)).resolves.toBeUndefined();

    const edited: LookupTableDocument = { ...DATASET, values: ['one'] };
    await expect(store.publish(requestOf(artifact, [edited]))).resolves.toMatchObject({
      kind: 'refused',
      reason: 'dataset_digest_mismatch',
    });
    await expect(store.readArtifact(pin)).resolves.toBeUndefined();
    await expect(store.readDatasets([datasetPinOf(DATASET)])).resolves.toEqual([]);
  });

  it('refuses to replace bytes already held under an artifact or dataset version', async () => {
    const { store } = await openDeviceStoreOnNode();
    const first = artifactOf();
    await expect(store.publish(requestOf(first))).resolves.toMatchObject({ kind: 'published' });

    // Same artifact version, different bytes: the file already answers with the held digest.
    const editedArtifact = artifactOf(1, []);
    await expect(store.publish(requestOf(editedArtifact, []))).resolves.toMatchObject({
      kind: 'refused',
      reason: 'artifact_conflict',
      held: canonicalHash(first),
      offered: canonicalHash(editedArtifact),
    });

    // A new artifact version that pins bytes a held dataset version already disagrees with.
    const alternate: LookupTableDocument = { ...DATASET, values: ['one', 'two', 'three'] };
    const secondEdition = artifactOf(2, [alternate]);
    await expect(store.publish(requestOf(secondEdition, [alternate]))).resolves.toMatchObject({
      kind: 'refused',
      reason: 'dataset_conflict',
      tables: [{ tableId: DATASET.tableId, tableVersion: DATASET.tableVersion }],
    });
    await expect(store.readArtifact(artifactPinOf(secondEdition))).resolves.toBeUndefined();
    await expect(store.readDatasets([datasetPinOf(alternate)])).resolves.toEqual([]);
  });

  it('rolls a publication back when a later statement in its transaction fails', async () => {
    const { db, store } = await openDeviceStoreOnNode();
    const artifact = artifactOf();
    // The artifact row is written before the dataset row, so a failure on the dataset write has
    // to undo the artifact too: a publication is all of its rows or none of them.
    db.exec('DROP TABLE dataset');

    await expect(store.publish(requestOf(artifact))).rejects.toThrow(/no such table/);
    await expect(store.readArtifact(artifactPinOf(artifact))).resolves.toBeUndefined();
  });

  it('refuses stored bytes that no longer hash to the pin that served them', async () => {
    const { db, store } = await openDeviceStoreOnNode();
    const artifact = artifactOf();
    await store.publish(requestOf(artifact));

    db.prepare('UPDATE artifact SET document = ?').run(canonicalizeRestricted(artifactOf(1, [])));
    await expect(store.readArtifact(artifactPinOf(artifact))).rejects.toThrow(
      /does not hash to its recorded digest/,
    );

    db.prepare('UPDATE dataset SET document = ?').run(
      canonicalizeRestricted({ ...DATASET, values: ['tampered'] }),
    );
    await expect(store.readDatasets([datasetPinOf(DATASET)])).rejects.toThrow(
      /does not hash to its recorded digest/,
    );
  });

  it('saves, replaces, reads, and deletes a draft', async () => {
    const { store } = await openDeviceStoreOnNode();
    await expect(store.readDraft('draft_parity')).resolves.toBeUndefined();

    await store.saveDraft(draftOf({ f_name: 'first' }));
    await expect(store.readDraft('draft_parity')).resolves.toEqual(draftOf({ f_name: 'first' }));

    const replaced = draftOf({ f_name: 'second', f_rows: [] }, '2026-09-02T09:00:00.000Z');
    await store.saveDraft(replaced);
    await expect(store.readDraft('draft_parity')).resolves.toEqual(replaced);

    await expect(store.deleteDraft('draft_parity')).resolves.toBe(true);
    await expect(store.readDraft('draft_parity')).resolves.toBeUndefined();
    await expect(store.deleteDraft('draft_parity')).resolves.toBe(false);
  });

  it('refuses to read a draft row this build cannot parse', async () => {
    const { db, store } = await openDeviceStoreOnNode();
    await store.saveDraft(draftOf({ f_name: 'kept' }));

    // The class is the contract a caller branches on: bytes that were read and are not a draft
    // are discarded, while a store that could not read at all is retried.
    db.prepare('UPDATE draft SET values_json = ?').run('[]');
    await expect(store.readDraft('draft_parity')).rejects.toBeInstanceOf(UnreadableDraftError);

    db.prepare('UPDATE draft SET values_json = ?, row_keys_json = ?').run(
      '{}',
      '{"f_rows":[true]}',
    );
    await expect(store.readDraft('draft_parity')).rejects.toBeInstanceOf(UnreadableDraftError);

    db.prepare('UPDATE draft SET values_json = ?').run('{"f_name":');
    const malformed = await store.readDraft('draft_parity').catch((error: unknown) => error);
    expect(malformed).toBeInstanceOf(UnreadableDraftError);
    if (!(malformed instanceof UnreadableDraftError)) {
      throw new Error('the store refused unreadable bytes with something else');
    }
    // The parse refusal that named the offending text stays attached to the reported cause.
    expect(malformed.cause).toBeInstanceOf(Error);
  });
});

describe('SqliteDeviceStore connection handling', () => {
  it('applies lock, durability, and foreign-key settings to the migration transaction connection', async () => {
    const db = new DatabaseSync(nextDatabasePath('device-transaction-pragmas'));
    openDatabases.push(db);
    const adapter = wrapNodeSqliteForDeviceStore(db);
    let transactionSettings: unknown;
    const store = new SqliteDeviceStore({
      ...adapter,
      withExclusiveTransactionAsync: async (task) => {
        await adapter.withExclusiveTransactionAsync(async (txn) => {
          await task(txn);
          transactionSettings = {
            busyTimeout: (await txn.getFirstAsync('PRAGMA busy_timeout'))?.['timeout'],
            synchronous: (await txn.getFirstAsync('PRAGMA synchronous'))?.['synchronous'],
            foreignKeys: (await txn.getFirstAsync('PRAGMA foreign_keys'))?.['foreign_keys'],
          };
        });
      },
    });

    await store.migrate();

    expect(transactionSettings).toEqual({ busyTimeout: 5000, synchronous: 2, foreignKeys: 1 });
  });

  it('runs an exclusive transaction on a connection of its own, as expo-sqlite does', async () => {
    const { db } = await openDeviceStoreOnNode();
    const adapter = wrapNodeSqliteForDeviceStore(db);
    let busyTimeout: unknown;
    let foreignKeys: unknown;
    let visibleFromOpeningConnection: unknown;

    await adapter.withExclusiveTransactionAsync(async (txn) => {
      busyTimeout = (await txn.getFirstAsync('PRAGMA busy_timeout'))?.['timeout'];
      foreignKeys = (await txn.getFirstAsync('PRAGMA foreign_keys'))?.['foreign_keys'];
      await txn.runAsync(
        `INSERT INTO draft (draft_id, schema_id, schema_version, values_json, row_keys_json, updated_at)
         VALUES ('draft_in_transaction', 's_device_parity', 1, '{}', '{}', ?)`,
        AT,
      );
      visibleFromOpeningConnection = db
        .prepare("SELECT COUNT(*) AS held FROM draft WHERE draft_id = 'draft_in_transaction'")
        .get()?.['held'];
    });

    // The transaction connection starts with no busy timeout and foreign keys disabled, as on
    // Expo, so the store has to configure it; uncommitted work is invisible until commit.
    expect(busyTimeout).toBe(0);
    expect(foreignKeys).toBe(0);
    expect(visibleFromOpeningConnection).toBe(0);
    expect(
      db
        .prepare("SELECT COUNT(*) AS held FROM draft WHERE draft_id = 'draft_in_transaction'")
        .get()?.['held'],
    ).toBe(1);
  });

  it('publishes while another process holds the write lock, waiting rather than failing', {
    timeout: 30_000,
  }, async () => {
    const file = nextDatabasePath('device-contended-publish');
    const { db } = await openDeviceStoreOnNode(file);
    const adapter = wrapNodeSqliteForDeviceStore(db);
    // The holder is a real OS process, so it can release the lock while this process is blocked
    // in SQLite's busy wait: `node:sqlite` is synchronous and a second connection here could not.
    const holderScript = `
import { DatabaseSync } from 'node:sqlite';
const [file, at] = process.argv.slice(1);
const db = new DatabaseSync(file, { timeout: 5000 });
db.exec('BEGIN IMMEDIATE');
db.prepare(
  \`INSERT INTO draft (draft_id, schema_id, schema_version, values_json, row_keys_json, updated_at)
   VALUES ('draft_from_holder', 's_device_parity', 1, '{}', '{}', ?)\`,
).run(at);
process.stdout.write('held\\n');
await new Promise((resolve) => {
  process.stdin.resume();
  process.stdin.once('data', resolve);
  process.stdin.once('end', resolve);
});
await new Promise((resolve) => setTimeout(resolve, 50));
db.exec('COMMIT');
process.stdout.write('committed\\n');
db.close();
`;
    const holder = spawn(process.execPath, ['--input-type=module', '-e', holderScript, file, AT], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    if (holder.stdin === null || holder.stdout === null) {
      throw new Error('the holder exposes no stdio streams');
    }
    const holderStdin = holder.stdin;
    const holderStdout = holder.stdout;
    const holderHeld = new Promise<void>((resolve, reject) => {
      let buffer = '';
      const cleanup = (): void => {
        holderStdout.off('data', onData);
        holder.off('exit', onExit);
      };
      const onData = (chunk: Buffer | string): void => {
        buffer += String(chunk);
        if (!buffer.includes('held\n')) return;
        cleanup();
        resolve();
      };
      const onExit = (code: number | null): void => {
        cleanup();
        reject(new Error(`lock holder exited (${String(code)}) before acquiring the write lock`));
      };
      holderStdout.on('data', onData);
      holder.once('exit', onExit);
    });

    let holderCommittedBeforeLock: unknown;
    let holderCommittedWhenLockAcquired: unknown;
    const store = new SqliteDeviceStore({
      ...adapter,
      withExclusiveTransactionAsync: async (task) => {
        await adapter.withExclusiveTransactionAsync(async (txn) => {
          await task({
            ...txn,
            execAsync: async (source: string): Promise<void> => {
              if (/^BEGIN\s+IMMEDIATE\b/iu.test(source.trim())) {
                // Observe the uncommitted holder state before signalling release so the test
                // proves deterministically that `BEGIN IMMEDIATE` started under contention and
                // only succeeded once the holder committed.
                holderCommittedBeforeLock = db
                  .prepare(
                    "SELECT COUNT(*) AS count FROM draft WHERE draft_id = 'draft_from_holder'",
                  )
                  .get()?.['count'];
                holderStdin.write('release\n');
                await txn.execAsync(source);
                holderCommittedWhenLockAcquired = (
                  await txn.getFirstAsync(
                    "SELECT COUNT(*) AS count FROM draft WHERE draft_id = 'draft_from_holder'",
                  )
                )?.['count'];
                return;
              }
              await txn.execAsync(source);
            },
          });
        });
      },
    });

    try {
      await holderHeld;
      const artifact = artifactOf();
      await expect(store.publish(requestOf(artifact))).resolves.toMatchObject({
        kind: 'published',
      });

      // The holder had not committed when `BEGIN IMMEDIATE` began, and its row became visible
      // inside the write transaction as soon as the lock was acquired, proving deterministically
      // that the busy timeout waited for the holder's commit without relying on wall-clock timing.
      expect(holderCommittedBeforeLock).toBe(0);
      expect(holderCommittedWhenLockAcquired).toBe(1);
      await expect(store.readArtifact(artifactPinOf(artifact))).resolves.toBeDefined();
      await expect(store.readDraft('draft_from_holder')).resolves.toBeDefined();
    } finally {
      holderStdin.end();
      if (holder.exitCode === null && holder.signalCode === null) {
        holder.kill();
        await once(holder, 'exit');
      }
    }
  });

  it('closes the handle it opened when the migration refuses a newer schema', async () => {
    const file = nextDatabasePath('device-newer-schema');
    seedNewerSchema(file);

    const db = new DatabaseSync(file, { timeout: 5_000 });
    openDatabases.push(db);
    await expect(
      openMigratedStore(() => Promise.resolve(wrapNodeSqliteForDeviceStore(db))),
    ).rejects.toThrow(/schema 99, newer than this build/);
    expect(db.isOpen).toBe(false);
  });

  it('reports the migration failure when closing the failed handle also fails', async () => {
    const file = nextDatabasePath('device-newer-schema-close-failure');
    seedNewerSchema(file);

    const db = new DatabaseSync(file, { timeout: 5_000 });
    openDatabases.push(db);
    const opened = wrapNodeSqliteForDeviceStore(db);
    const unclosable = {
      ...opened,
      closeAsync: async (): Promise<void> => {
        throw new Error('the connection could not be closed');
      },
    };

    await expect(openMigratedStore(() => Promise.resolve(unclosable))).rejects.toThrow(
      /schema 99, newer than this build/,
    );
    db.close();
  });
});

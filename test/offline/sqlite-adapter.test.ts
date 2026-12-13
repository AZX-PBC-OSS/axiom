import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { UnreadableDraftError } from '@azx-pbc/axiom-runtime/cache';
import {
  createSqliteOfflineStore,
  fromExpoSqlite,
  fromSyncSqlite,
} from '@azx-pbc/axiom-runtime/offline-sqlite';
import type { SqliteDatabase, SqliteOfflineStore } from '@azx-pbc/axiom-runtime/offline-sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { withExpoSemantics } from './expo-sqlite-semantics.js';
import {
  TABLE,
  artifactOf,
  artifactPinOf,
  datasetPinOf,
  envelopeOf,
} from './offline-store-conformance.js';

/**
 * What only a real SQLite file can prove about the published adapter: an append-only migration from
 * the schema an earlier release wrote, a database written by a newer release being refused, a
 * release on setup failure, one handle serialising its own writers, and contention with another OS
 * process that outlives an event-loop race.
 *
 * The cases every store answers are in `offline-store-conformance.ts`; these are about SQLite's
 * lifecycle and locking rather than the store's meaning.
 */

const AT = '2026-09-01T09:00:00.000Z';
const repoRoot = path.resolve(import.meta.dirname, '../..');

/** The v1 schema, frozen as version 1 wrote it: a migration fixture must not follow later edits. */
const SCHEMA_V1 = `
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
`;

const scratchRoot = mkdtempSync(path.join(tmpdir(), 'axiom-sqlite-adapter-'));
const openDatabases: DatabaseSync[] = [];
let databaseCount = 0;

afterAll(() => {
  for (const database of openDatabases.splice(0)) {
    try {
      database.close();
    } catch {
      // A case that already released its handle is normal; closing twice is not a failure.
    }
  }
  rmSync(scratchRoot, { recursive: true, force: true });
});

function nextDatabasePath(prefix: string): string {
  databaseCount += 1;
  return path.join(scratchRoot, `${prefix}-${String(databaseCount)}.db`);
}

/** Opens a raw handle this file releases if the case does not. */
function openHandle(file: string): DatabaseSync {
  const database = new DatabaseSync(file, { timeout: 5_000 });
  openDatabases.push(database);
  return database;
}

async function openStore(file = nextDatabasePath('adapter')): Promise<{
  readonly database: DatabaseSync;
  readonly store: SqliteOfflineStore;
}> {
  const database = openHandle(file);
  const store = await createSqliteOfflineStore(fromSyncSqlite(database));
  return { database, store };
}

/** Writes the version 1 schema into a new file, optionally leaving the queue table out. */
function seedVersionOne(file: string, options: { readonly withQueue: boolean }): void {
  const withoutQueue = SCHEMA_V1.replace(/CREATE TABLE submission_queue[\s\S]*?\);/, '').replace(
    /CREATE INDEX submission_queue_pending[\s\S]*?;/,
    '',
  );
  const database = new DatabaseSync(file);
  database.exec('PRAGMA journal_mode = WAL;');
  database.exec('BEGIN IMMEDIATE;');
  database.exec(options.withQueue ? SCHEMA_V1 : withoutQueue);
  database.exec('PRAGMA user_version = 1;');
  database.exec('COMMIT;');
  if (options.withQueue) {
    database
      .prepare(
        `INSERT INTO submission_queue (
           submission_id, schema_id, schema_version, artifact_sha256, report_id, report_hash,
           payload_json, status, queued_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
      )
      .run(
        'sub_legacy_v1',
        's_offline_contract',
        1,
        'a'.repeat(64),
        'report_legacy_v1',
        'd'.repeat(64),
        '{"values":{"f_choice":"one"}}',
        '2026-09-01T08:00:00.000Z',
      );
  }
  database.close();
}

/** The user_version a file records. */
function userVersion(database: DatabaseSync): unknown {
  return database.prepare('PRAGMA user_version').get()?.['user_version'];
}

describe('the SQLite adapter schema lifecycle', () => {
  it('migrates a version 1 file to version 2 without inventing a principal', async () => {
    const file = nextDatabasePath('v1-to-v2');
    seedVersionOne(file, { withQueue: true });

    const { database, store } = await openStore(file);
    expect(userVersion(database)).toBe(2);

    // The pre-v2 row survives with no recorded authority, and a v2 row keeps the one it states.
    const legacy = await store.readSubmissions();
    expect(
      legacy.map((entry) => [entry.submission.submissionId, entry.submission.principal]),
    ).toEqual([['sub_legacy_v1', undefined]]);
    expect(await store.enqueue(envelopeOf('sub_principal_a', { queuedAt: AT }))).toBe('queued');
    const all = await store.readSubmissions();
    expect(all.map((entry) => [entry.submission.submissionId, entry.submission.principal])).toEqual(
      [
        ['sub_legacy_v1', undefined],
        ['sub_principal_a', 'principal-a'],
      ],
    );

    // Reopening a migrated file applies nothing and keeps what was there.
    await store.close();
    const reopened = await openStore(file);
    expect(userVersion(reopened.database)).toBe(2);
    expect(
      (await reopened.store.readSubmissions()).map((entry) => entry.submission.submissionId),
    ).toEqual(['sub_legacy_v1', 'sub_principal_a']);
    await reopened.store.close();
  });

  it('refuses a database written by a newer release and releases the handle', async () => {
    const file = nextDatabasePath('newer-schema');
    const seeded = new DatabaseSync(file);
    seeded.exec('PRAGMA user_version = 99;');
    seeded.close();

    const database = openHandle(file);
    await expect(createSqliteOfflineStore(fromSyncSqlite(database))).rejects.toThrow(
      /schema 99, newer than this build/,
    );
    expect(database.isOpen).toBe(false);
  });

  it('releases the handle and reports the original failure when a migration cannot run', async () => {
    const file = nextDatabasePath('migration-failure');
    // A v1 file without the queue table: the v2 `ALTER TABLE` cannot run, which is the shape an
    // interrupted or out-of-band writer leaves behind.
    seedVersionOne(file, { withQueue: false });

    const database = openHandle(file);
    await expect(createSqliteOfflineStore(fromSyncSqlite(database))).rejects.toThrow(
      /no such table: submission_queue/,
    );
    expect(database.isOpen).toBe(false);
  });

  it('releases the handle and reports the original failure when the connection cannot be set up', async () => {
    const database = openHandle(nextDatabasePath('setup-failure'));
    const driver = fromSyncSqlite(database);
    const unwritable: SqliteDatabase = {
      ...driver,
      exec: async (source: string): Promise<void> => {
        if (source.includes('journal_mode')) throw new Error('disk I/O error');
        await driver.exec(source);
      },
    };

    await expect(createSqliteOfflineStore(unwritable)).rejects.toThrow(/disk I\/O error/);
    expect(database.isOpen).toBe(false);
  });

  it('refuses an in-memory Expo handle before its transaction opens another database', async () => {
    const raw = openHandle(nextDatabasePath('in-memory-expo'));
    const bridge = withExpoSemantics(raw);

    expect(() => fromExpoSqlite({ ...bridge, databasePath: ':memory:' })).toThrow(/file-backed/);
    expect(raw.isOpen).toBe(true);
    raw.close();
  });

  it('states the lock, durability and foreign-key settings on the Expo transaction connection', async () => {
    const raw = openHandle(nextDatabasePath('transaction-pragmas'));
    const bridge = withExpoSemantics(raw);
    let settings: unknown;
    const store = await createSqliteOfflineStore(
      fromExpoSqlite({
        ...bridge,
        withExclusiveTransactionAsync: async (task) => {
          await bridge.withExclusiveTransactionAsync(async (transaction) => {
            await task(transaction);
            // The connection Expo opened for the transaction inherits nothing from the store's
            // connection, so these are the settings the driver itself had to state.
            settings = {
              busyTimeout: (await transaction.getFirstAsync('PRAGMA busy_timeout'))?.['timeout'],
              synchronous: (await transaction.getFirstAsync('PRAGMA synchronous'))?.['synchronous'],
              foreignKeys: (await transaction.getFirstAsync('PRAGMA foreign_keys'))?.[
                'foreign_keys'
              ],
            };
          });
        },
      }),
    );

    expect(settings).toEqual({ busyTimeout: 5000, synchronous: 2, foreignKeys: 1 });
    await store.close();
  });

  it('states the lock, WAL, durability and foreign-key settings on the main connection', async () => {
    const { database, store } = await openStore(nextDatabasePath('main-pragmas'));

    expect({
      busyTimeout: database.prepare('PRAGMA busy_timeout').get()?.['timeout'],
      synchronous: database.prepare('PRAGMA synchronous').get()?.['synchronous'],
      foreignKeys: database.prepare('PRAGMA foreign_keys').get()?.['foreign_keys'],
      journalMode: database.prepare('PRAGMA journal_mode').get()?.['journal_mode'],
    }).toEqual({
      busyTimeout: 5000,
      synchronous: 2,
      foreignKeys: 1,
      journalMode: 'wal',
    });
    await store.close();
  });
});

describe('the SQLite adapter on one handle', () => {
  it('normalizes bigint change counts from synchronous statements', async () => {
    const database = openHandle(nextDatabasePath('bigint-changes'));
    const driver = fromSyncSqlite({
      exec: (source) => database.exec(source),
      prepare: (source) => {
        const statement = database.prepare(source);
        statement.setReadBigInts(true);
        return statement;
      },
      close: () => database.close(),
    });
    await driver.exec('CREATE TABLE change_count (value INTEGER)');

    await expect(driver.run('INSERT INTO change_count VALUES (?)', 1)).resolves.toEqual({
      changes: 1,
    });
    const raw = database.prepare('DELETE FROM change_count');
    raw.setReadBigInts(true);
    expect(raw.run().changes).toBe(1n);
    await driver.close();
  });

  it('preserves the transaction failure when rollback cannot run', async () => {
    const database = openHandle(nextDatabasePath('rollback-failure'));
    const original = new Error('the transaction task failed');
    const driver = fromSyncSqlite({
      exec: (source) => {
        if (source === 'ROLLBACK') throw new Error('rollback failed');
        database.exec(source);
      },
      prepare: (source) => database.prepare(source),
      close: () => database.close(),
    });

    await expect(driver.transaction(() => Promise.reject(original))).rejects.toBe(original);
    await driver.close();
  });

  it('serialises concurrent publications so neither nests a transaction inside the other', async () => {
    const { store } = await openStore();
    const first = artifactOf(1, [TABLE]);
    const second = artifactOf(2, [TABLE]);

    // Started without awaiting: the second call reaches the adapter while the first transaction is
    // open, and a driver that began a second transaction there would fail rather than queue.
    const [publishedFirst, publishedSecond] = await Promise.all([
      store.publish({ artifact: first, expectedSha256: canonicalHash(first), datasets: [TABLE] }),
      store.publish({ artifact: second, expectedSha256: canonicalHash(second), datasets: [TABLE] }),
    ]);
    expect(publishedFirst.kind).toBe('published');
    expect(publishedSecond.kind).toBe('published');
    await expect(store.readArtifact(artifactPinOf(first))).resolves.toBeDefined();
    await expect(store.readArtifact(artifactPinOf(second))).resolves.toBeDefined();
  });

  it('answers exactly one publication of one version with different bytes', async () => {
    const { store } = await openStore();
    // Same artifact id and version, different bytes: the second publication cannot be resolved by
    // preferring one of them.
    const first = artifactOf(1, []);
    const changed = artifactOf(1, [TABLE]);

    const outcomes = await Promise.all([
      store.publish({ artifact: first, expectedSha256: canonicalHash(first) }),
      store.publish({ artifact: changed, expectedSha256: canonicalHash(changed) }),
    ]);
    const winners = outcomes.filter((outcome) => outcome.kind === 'published');
    const refusals = outcomes.filter((outcome) => outcome.kind === 'refused');
    expect(winners).toHaveLength(1);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({ reason: 'artifact_conflict' });

    // Exactly the winning bytes are held under the shared version.
    const held = await Promise.all([
      store.readArtifact(artifactPinOf(first)),
      store.readArtifact(artifactPinOf(changed)),
    ]);
    expect(held.filter((artifact) => artifact !== undefined)).toHaveLength(1);
  });

  it('closes exactly once and answers a second close without touching the connection again', async () => {
    const { database, store } = await openStore();
    await store.close();
    expect(database.isOpen).toBe(false);
    await expect(store.close()).resolves.toBeUndefined();
  });

  it('answers a second close of either driver handle', async () => {
    const synchronous = openHandle(nextDatabasePath('driver-close'));
    const syncDriver = fromSyncSqlite(synchronous);
    await syncDriver.close();
    await expect(syncDriver.close()).resolves.toBeUndefined();
    expect(synchronous.isOpen).toBe(false);

    const expo = openHandle(nextDatabasePath('driver-close-expo'));
    const expoDriver = fromExpoSqlite(withExpoSemantics(expo));
    await expoDriver.close();
    await expect(expoDriver.close()).resolves.toBeUndefined();
    expect(expo.isOpen).toBe(false);
  });

  it('shares one in-flight Expo close between simultaneous store callers', async () => {
    const raw = openHandle(nextDatabasePath('concurrent-close-expo'));
    const bridge = withExpoSemantics(raw);
    let closes = 0;
    const store = await createSqliteOfflineStore(
      fromExpoSqlite({
        ...bridge,
        closeAsync: async (): Promise<void> => {
          closes += 1;
          await bridge.closeAsync();
        },
      }),
    );

    await Promise.all([store.close(), store.close()]);

    expect(closes).toBe(1);
    expect(raw.isOpen).toBe(false);
  });

  it('retries an Expo close after every simultaneous caller sees the refusal', async () => {
    const raw = openHandle(nextDatabasePath('concurrent-close-refusal-expo'));
    const bridge = withExpoSemantics(raw);
    let attempts = 0;
    const store = await createSqliteOfflineStore(
      fromExpoSqlite({
        ...bridge,
        closeAsync: async (): Promise<void> => {
          attempts += 1;
          if (attempts === 1) throw new Error('database is busy');
          await bridge.closeAsync();
        },
      }),
    );

    const first = store.close();
    const second = store.close();
    await expect(first).rejects.toThrow(/database is busy/);
    await expect(second).rejects.toThrow(/database is busy/);
    await expect(store.close()).resolves.toBeUndefined();

    expect(attempts).toBe(2);
    expect(raw.isOpen).toBe(false);
  });

  it('does not report a refused close as a released connection', async () => {
    const database = openHandle(nextDatabasePath('close-retry'));
    const driver = fromSyncSqlite(database);
    let refusals = 0;
    const flaky: SqliteDatabase = {
      ...driver,
      close: async (): Promise<void> => {
        if (refusals === 0) {
          refusals += 1;
          throw new Error('database is busy');
        }
        await driver.close();
      },
    };
    const store = await createSqliteOfflineStore(flaky);

    await expect(store.close()).rejects.toThrow(/database is busy/);
    // The retry reaches the connection again rather than being answered as already closed.
    await expect(store.close()).resolves.toBeUndefined();
    expect(database.isOpen).toBe(false);
  });

  it('rolls a publication back when a later statement in its transaction fails', async () => {
    const { database, store } = await openStore();
    const artifact = artifactOf(1, [TABLE]);
    // The artifact row is written before the dataset row, so a failure on the dataset write has to
    // undo the artifact too: a publication is all of its rows or none of them.
    database.exec('DROP TABLE dataset');

    await expect(
      store.publish({ artifact, expectedSha256: canonicalHash(artifact), datasets: [TABLE] }),
    ).rejects.toThrow(/no such table/);
    await expect(store.readArtifact(artifactPinOf(artifact))).resolves.toBeUndefined();
  });

  it('reports a medium read failure on readDraft as a plain error rather than UnreadableDraftError', async () => {
    const { store } = await openStore(nextDatabasePath('read-draft-medium-failure'));
    await store.close();

    const failure = await store.readDraft('draft_closed').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(UnreadableDraftError);
  });
});

/** One OS process claiming over the published adapter, printed as the claimed id or `null`. */
const CLAIM_WORKER = `
import { DatabaseSync } from 'node:sqlite';
import { createSqliteOfflineStore, fromSyncSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
const [file, claimant, token] = process.argv.slice(1);
const store = await createSqliteOfflineStore(fromSyncSqlite(new DatabaseSync(file, { timeout: 5000 })));
const claim = await store.claimNext({ claimant, claimToken: token, claimedAt: '2026-09-01T09:00:00.000Z' });
process.stdout.write(JSON.stringify(claim?.submission.submissionId ?? null));
await store.close();
`;

/** One OS process publishing the artifact document at `documentFile`, printed as its outcome. */
const PUBLISH_WORKER = `
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { createSqliteOfflineStore, fromSyncSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
const [file, documentFile] = process.argv.slice(1);
const artifact = JSON.parse(readFileSync(documentFile, 'utf8'));
const store = await createSqliteOfflineStore(fromSyncSqlite(new DatabaseSync(file, { timeout: 5000 })));
const outcome = await store.publish({ artifact, expectedSha256: canonicalHash(artifact) });
process.stdout.write(JSON.stringify(outcome.kind === 'published' ? 'published' : outcome.reason));
await store.close();
`;

const runNode = promisify(execFile);

async function runWorker(script: string, args: readonly string[]): Promise<unknown> {
  const { stdout } = await runNode(
    process.execPath,
    ['--input-type=module', '-e', script, ...args],
    {
      cwd: repoRoot,
      timeout: 20_000,
    },
  );
  return JSON.parse(stdout);
}

describe('the SQLite adapter across OS processes', () => {
  it('lets exactly one process claim one queued submission', { timeout: 60_000 }, async () => {
    const file = nextDatabasePath('process-claim');
    const { store } = await openStore(file);
    expect(await store.enqueue(envelopeOf('sub_process', { queuedAt: AT }))).toBe('queued');

    const [left, right] = await Promise.all([
      runWorker(CLAIM_WORKER, [file, 'process-a', 'token-process-a']),
      runWorker(CLAIM_WORKER, [file, 'process-b', 'token-process-b']),
    ]);
    expect([left, right].filter((claimed) => claimed !== null)).toEqual(['sub_process']);

    // The parent's connection sees the winner's committed claim, so the queue is empty for it.
    await expect(
      store.claimNext({ claimant: 'parent', claimToken: 'token-parent', claimedAt: AT }),
    ).resolves.toBeUndefined();
  });

  it('lets exactly one process publish one artifact version', { timeout: 60_000 }, async () => {
    const file = nextDatabasePath('process-publish');
    // Same artifact id and version, different bytes.
    const first = artifactOf(1, [TABLE]);
    const changed = artifactOf(1, []);
    const firstFile = path.join(scratchRoot, 'artifact-first.json');
    const changedFile = path.join(scratchRoot, 'artifact-changed.json');
    writeFileSync(firstFile, JSON.stringify(first));
    writeFileSync(changedFile, JSON.stringify(changed));

    // Both processes also migrate the same brand-new file, which is the WAL header race.
    const outcomes = await Promise.all([
      runWorker(PUBLISH_WORKER, [file, firstFile]),
      runWorker(PUBLISH_WORKER, [file, changedFile]),
    ]);
    expect(outcomes.filter((outcome) => outcome === 'published')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome === 'artifact_conflict')).toHaveLength(1);

    const { store } = await openStore(file);
    const held = await Promise.all([
      store.readArtifact(artifactPinOf(first)),
      store.readArtifact(artifactPinOf(changed)),
    ]);
    expect(held.filter((artifact) => artifact !== undefined)).toHaveLength(1);
    await store.close();
  });
});

describe('the SQLite adapter under another writer', () => {
  it('waits for a write lock another process holds instead of failing', {
    timeout: 30_000,
  }, async () => {
    const file = nextDatabasePath('contended-publish');
    const raw = openHandle(file);
    const bridge = withExpoSemantics(raw);
    let observeTransactions = false;
    let holderCommittedBeforeLock: unknown;
    let holderCommittedWhenLockAcquired: unknown;
    let transactionBegan: (() => void) | undefined;
    let mayTakeLock: (() => void) | undefined;
    const began = new Promise<void>((resolve) => {
      transactionBegan = resolve;
    });
    const lockAllowed = new Promise<void>((resolve) => {
      mayTakeLock = resolve;
    });

    const store = await createSqliteOfflineStore(
      fromExpoSqlite({
        ...bridge,
        withExclusiveTransactionAsync: async (task) => {
          await bridge.withExclusiveTransactionAsync(async (transaction) => {
            await task({
              ...transaction,
              execAsync: async (source: string): Promise<void> => {
                if (observeTransactions && /^BEGIN\s+IMMEDIATE\b/iu.test(source.trim())) {
                  // Sample the holder's uncommitted row before the test releases it, then take the
                  // lock. A deferred transaction would read this snapshot and then fail its write
                  // with SQLITE_BUSY_SNAPSHOT once the holder commits.
                  holderCommittedBeforeLock = raw
                    .prepare(
                      "SELECT COUNT(*) AS held FROM draft WHERE draft_id = 'draft_from_holder'",
                    )
                    .get()?.['held'];
                  transactionBegan?.();
                  // Wait until the test has handed the release to the holder, so the busy wait
                  // this case observes is real rather than a lock that was already free.
                  await lockAllowed;
                  await transaction.execAsync(source);
                  holderCommittedWhenLockAcquired = (
                    await transaction.getFirstAsync(
                      "SELECT COUNT(*) AS held FROM draft WHERE draft_id = 'draft_from_holder'",
                    )
                  )?.['held'];
                  return;
                }
                await transaction.execAsync(source);
              },
            });
          });
        },
      }),
    );
    observeTransactions = true;

    // The holder is a real OS process: `node:sqlite` is synchronous, so a second connection in this
    // process could block the event loop instead of waiting inside SQLite's busy handler.
    const holderScript = `
import { DatabaseSync } from 'node:sqlite';
const [file, at] = process.argv.slice(1);
const db = new DatabaseSync(file, { timeout: 5000 });
db.exec('BEGIN IMMEDIATE');
db.prepare(
  \`INSERT INTO draft (draft_id, schema_id, schema_version, values_json, row_keys_json, updated_at)
   VALUES ('draft_from_holder', 's_offline_contract', 1, '{}', '{}', ?)\`,
).run(at);
process.stdout.write('held\\n');
await new Promise((resolve) => {
  process.stdin.resume();
  process.stdin.once('data', resolve);
  process.stdin.once('end', resolve);
});
// Widen the window in which the parent's BEGIN IMMEDIATE is waiting inside the busy handler, so
// the lock is genuinely contended rather than released a scheduler tick earlier.
await new Promise((resolve) => setTimeout(resolve, 50));
db.exec('COMMIT');
db.close();
`;
    const holder = spawn(process.execPath, ['--input-type=module', '-e', holderScript, file, AT], {
      cwd: repoRoot,
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    if (holder.stdin === null || holder.stdout === null) {
      throw new Error('the lock holder exposes no stdio streams');
    }
    const holderStdin = holder.stdin;
    const holderStdout = holder.stdout;
    const holderHeld = new Promise<void>((resolve, reject) => {
      let buffer = '';
      const onData = (chunk: Buffer | string): void => {
        buffer += String(chunk);
        if (!buffer.includes('held\n')) return;
        holderStdout.off('data', onData);
        holder.off('exit', onExit);
        resolve();
      };
      const onExit = (code: number | null): void => {
        holderStdout.off('data', onData);
        reject(new Error(`lock holder exited (${String(code)}) before taking the write lock`));
      };
      holderStdout.on('data', onData);
      holder.once('exit', onExit);
    });

    try {
      await holderHeld;
      const artifact = artifactOf(1, [TABLE]);
      const publishing = store.publish({
        artifact,
        expectedSha256: canonicalHash(artifact),
        datasets: [TABLE],
      });
      await began;
      // `write` reports completion through its callback, so the holder holds the lock for the
      // parent's BEGIN IMMEDIATE rather than receiving the release in the same tick.
      await new Promise<void>((resolve, reject) => {
        holderStdin.write('release\n', (error) =>
          error === null || error === undefined ? resolve() : reject(error),
        );
      });
      mayTakeLock?.();
      await expect(publishing).resolves.toMatchObject({ kind: 'published' });

      expect(holderCommittedBeforeLock).toBe(0);
      expect(holderCommittedWhenLockAcquired).toBe(1);
      await expect(store.readArtifact(artifactPinOf(artifact))).resolves.toBeDefined();
      await expect(store.readDatasets([datasetPinOf(TABLE)])).resolves.toHaveLength(1);
    } finally {
      holderStdin.end();
      if (holder.exitCode === null && holder.signalCode === null) {
        holder.kill();
        await once(holder, 'exit');
      }
    }
  });
});

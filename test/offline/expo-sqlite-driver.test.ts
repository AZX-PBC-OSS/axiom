import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { createSqliteOfflineStore, fromExpoSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
import type {
  ExpoSqliteDatabaseLike,
  SqliteOfflineStore,
} from '@azx-pbc/axiom-runtime/offline-sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { withExpoSemantics } from './expo-sqlite-semantics.js';

/**
 * The Expo driver path, where it differs from a synchronous one.
 *
 * `offline-store-conformance.ts` states the store contract over both drivers and
 * `sqlite-adapter.test.ts` states the schema lifecycle and the cross-process claims on the
 * synchronous driver, so those cases are not restated here. What only the Expo path can show is
 * that the bridge those suites share really models an exclusive transaction on a fresh
 * connection, that a seeded version 1 file migrates through that transaction, that a statement
 * which aborts its own transaction leaves its own error behind, that a failed open reports the
 * migration failure rather than the close failure behind it, and that two processes can migrate
 * one brand-new file at once.
 */

const AT = '2026-09-01T09:00:00.000Z';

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

/** A file holding the version 1 schema and one queued submission from before the v2 authority. */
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

async function openDeviceStoreOnNode(file = nextDatabasePath('device')): Promise<{
  readonly db: DatabaseSync;
  readonly store: SqliteOfflineStore;
}> {
  const db = new DatabaseSync(file, { timeout: 5_000 });
  openDatabases.push(db);
  const store = await createSqliteOfflineStore(fromExpoSqlite(withExpoSemantics(db)));
  return { db, store };
}

afterAll(() => {
  for (const db of openDatabases.splice(0)) {
    try {
      db.close();
    } catch {
      // The store closes the handle it opened, so a case that released it is expected.
    }
  }
  rmSync(scratchRoot, { recursive: true, force: true });
});

describe('the Expo driver path', () => {
  it('runs an exclusive transaction on a connection of its own, as expo-sqlite does', async () => {
    const { db, store } = await openDeviceStoreOnNode();
    try {
      // The bridge is the double every Expo case in the shared conformance suite runs through, so
      // this case proves it models the two facts those cases rely on: the transaction connection
      // inherits none of the opening connection's settings, and its uncommitted work is invisible.
      const bridge = withExpoSemantics(db);
      let busyTimeout: unknown;
      let foreignKeys: unknown;
      let visibleFromOpeningConnection: unknown;

      await bridge.withExclusiveTransactionAsync(async (txn) => {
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

      expect(busyTimeout).toBe(0);
      expect(foreignKeys).toBe(0);
      expect(visibleFromOpeningConnection).toBe(0);
      expect(
        db
          .prepare("SELECT COUNT(*) AS held FROM draft WHERE draft_id = 'draft_in_transaction'")
          .get()?.['held'],
      ).toBe(1);
    } finally {
      await store.close();
    }
  });

  it('migrates a seeded version 1 file through its exclusive transaction without inventing a principal', async () => {
    const file = nextDatabasePath('device-v1-v2');
    seedV1Database(file);

    const { db, store } = await openDeviceStoreOnNode(file);
    try {
      expect(db.prepare('PRAGMA user_version').get()?.['user_version']).toBe(2);

      // The pre-v2 row survives the `ALTER TABLE` with no recorded authority; a sender refuses to
      // flush such a row rather than adopting the device's ambient principal for it.
      const listed = await store.readSubmissions();
      expect(
        listed.map((entry) => [
          entry.submission.submissionId,
          entry.submission.principal,
          entry.status,
        ]),
      ).toEqual([['sub_legacy_v1', undefined, 'queued']]);
    } finally {
      await store.close();
    }
  });

  it('migrates a brand-new file concurrently from two processes without busy or duplicate-table errors', {
    timeout: 60_000,
  }, async () => {
    const file = nextDatabasePath('device-concurrent-open');
    const runWorker = promisify(execFile);
    const bridgeUrl = new URL('./expo-sqlite-semantics.ts', import.meta.url).href;
    const workerScript = `
import { DatabaseSync } from 'node:sqlite';
import { createSqliteOfflineStore, fromExpoSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
import { withExpoSemantics } from ${JSON.stringify(bridgeUrl)};
const [dbFile] = process.argv.slice(1);
// Bare connection without a JS timeout option proves opening the store configures PRAGMA
// busy_timeout itself.
const db = new DatabaseSync(dbFile);
const store = await createSqliteOfflineStore(fromExpoSqlite(withExpoSemantics(db)));
const version = db.prepare('PRAGMA user_version').get()?.user_version;
const busyTimeout = db.prepare('PRAGMA busy_timeout').get()?.timeout;
process.stdout.write(JSON.stringify({ version, busyTimeout }));
await store.close();
`;
    const spawnWorker = async (): Promise<string> => {
      const { stdout } = await runWorker(
        process.execPath,
        ['--input-type=module', '-e', workerScript, file],
        { timeout: 15_000 },
      );
      return stdout;
    };

    const [first, second] = await Promise.all([spawnWorker(), spawnWorker()]);
    expect(JSON.parse(first)).toEqual({ version: 2, busyTimeout: 5000 });
    expect(JSON.parse(second)).toEqual({ version: 2, busyTimeout: 5000 });
  });

  it('preserves the original SQLite error when a failing statement auto-rolls back the transaction', async () => {
    const db = new DatabaseSync(nextDatabasePath('device-auto-rollback'));
    openDatabases.push(db);
    try {
      db.exec('CREATE TABLE t_rollback (id INTEGER PRIMARY KEY ON CONFLICT ROLLBACK);');
      db.exec('INSERT INTO t_rollback (id) VALUES (1);');
      const wrapped = fromExpoSqlite(withExpoSemantics(db));

      await expect(
        wrapped.transaction(async (txn) => {
          await txn.run('INSERT INTO t_rollback (id) VALUES (1)');
        }),
      ).rejects.toThrow(/UNIQUE constraint failed/);
    } finally {
      db.close();
    }
  });

  it('reports the migration failure when the exclusive connection close also fails', async () => {
    const file = nextDatabasePath('device-newer-schema-transaction-close-failure');
    seedNewerSchema(file);

    const db = new DatabaseSync(file, { timeout: 5_000 });
    openDatabases.push(db);
    const bridge = withExpoSemantics(db);
    const unclosableTransaction: ExpoSqliteDatabaseLike = {
      ...bridge,
      withExclusiveTransactionAsync: async (task) => {
        await bridge.withExclusiveTransactionAsync(task).finally(() => {
          // Expo closes its transaction connection in `finally`, so this refusal replaces the
          // callback's rejection unless the adapter retains the failure its own task raised.
          throw new Error('the transaction connection could not be closed');
        });
      },
    };

    await expect(createSqliteOfflineStore(fromExpoSqlite(unclosableTransaction))).rejects.toThrow(
      /schema 99, newer than this build/,
    );
    expect(db.isOpen).toBe(false);
  });

  it('reports the migration failure when closing the failed handle also fails', async () => {
    const file = nextDatabasePath('device-newer-schema-close-failure');
    seedNewerSchema(file);

    const db = new DatabaseSync(file, { timeout: 5_000 });
    openDatabases.push(db);
    const bridge = withExpoSemantics(db);
    const unclosable = {
      ...bridge,
      closeAsync: async (): Promise<void> => {
        throw new Error('the connection could not be closed');
      },
    };

    // The migration refusal is the failure the caller can act on; the close behind it is cleanup.
    await expect(createSqliteOfflineStore(fromExpoSqlite(unclosable))).rejects.toThrow(
      /schema 99, newer than this build/,
    );
    db.close();
  });
});

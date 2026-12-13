/**
 * A portable SQLite `OfflineStore` for devices, browsers and Node services.
 *
 * `@azx-pbc/axiom-runtime/cache` states the storage contract; this door ships the durable
 * implementation of it. It imports no SQLite driver and carries no dependency: a host opens its own
 * database, wraps it with one of the two adapters, and gets the schema, the migrations, the two
 * atomic operations and the digest-verified reads stated once instead of copied per host.
 *
 * ```ts
 * import { DatabaseSync } from 'node:sqlite';
 * import { createSqliteOfflineStore, fromSyncSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
 *
 * const store = await createSqliteOfflineStore(fromSyncSqlite(new DatabaseSync('offline.db')));
 * ```
 *
 * On Expo, `fromExpoSqlite(await SQLite.openDatabaseAsync('offline.db'))` supplies the same store
 * over the platform's own driver.
 */
export { createSqliteOfflineStore } from './store.js';
export { fromExpoSqlite, fromSyncSqlite } from './drivers.js';
export type { SqliteOfflineStore } from './store.js';
export type {
  ExpoSqliteConnectionLike,
  ExpoSqliteDatabaseLike,
  SqliteBindValue,
  SqliteColumnValue,
  SqliteConnection,
  SqliteDatabase,
  SqliteRow,
  SqliteRunResult,
  SyncSqliteDatabaseLike,
  SyncSqliteStatementLike,
} from './drivers.js';

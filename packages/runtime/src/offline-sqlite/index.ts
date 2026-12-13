/**
 * A portable SQLite `OfflineStore` for devices, browsers and Node services.
 *
 * `@azx-pbc/axiom-runtime/cache` states the storage contract; this door ships the durable
 * implementation of it. It imports no SQLite driver and carries no dependency: a host opens its own
 * database, wraps it with one of the two adapters, and gets the schema, the migrations, the two
 * atomic operations and the digest-verified reads stated once instead of copied per host.
 *
 * The adapters take the host's own connection: `fromSyncSqlite` over a synchronous driver such as
 * Node's `DatabaseSync`, `fromExpoSqlite` over `expo-sqlite`'s database. Either one is the single
 * argument `createSqliteOfflineStore` migrates and returns. The wiring for both drivers is
 * `docs/integration/offline-sql.md`.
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

import { TRANSACTION_PRAGMAS } from './schema.js';

/**
 * The driver bridge: one small async surface two hosts can satisfy, and the two adapters that
 * translate it.
 *
 * A device has no stable SQLite API: `expo-sqlite` is asynchronous and runs a transaction on a
 * connection of its own, while Node's `node:sqlite` is synchronous and a single connection. The
 * store is written against `SqliteDatabase` so its SQL, its migrations and its two atomic
 * operations are stated once, and a host supplies the ten lines that start a transaction on its
 * driver.
 */

/**
 * One value a statement binds.
 *
 * SQL has no `undefined`, so the connection surfaces below accept it for an absent optional
 * member and a driver binds `NULL`.
 */
export type SqliteBindValue = string | number | Uint8Array | null;

/** One value a statement returns. A driver may report a 64-bit integer as a `bigint`. */
export type SqliteColumnValue = string | number | bigint | Uint8Array | null;

/** One result row, keyed by result column name. */
export type SqliteRow = Readonly<Record<string, SqliteColumnValue>>;

/** What one statement changed. */
export interface SqliteRunResult {
  /** The number of rows the statement inserted, updated or deleted. */
  readonly changes: number;
}

/**
 * The statements one connection can run.
 *
 * Every method is asynchronous even where the underlying driver is synchronous, because the store
 * is one implementation over both. Values are always parameters: a statement never carries a value
 * in its SQL text.
 */
export interface SqliteConnection {
  /** Runs one or more statements, none of which returns rows. */
  exec(source: string): Promise<void>;
  /** Runs a statement that changes rows and answers how many. */
  run(
    source: string,
    ...params: readonly (SqliteBindValue | undefined)[]
  ): Promise<SqliteRunResult>;
  /** Runs a statement and answers its first row, or `undefined` when it returns none. */
  get(
    source: string,
    ...params: readonly (SqliteBindValue | undefined)[]
  ): Promise<SqliteRow | undefined>;
  /** Runs a statement and answers every row it returns. */
  all(
    source: string,
    ...params: readonly (SqliteBindValue | undefined)[]
  ): Promise<readonly SqliteRow[]>;
}

/**
 * A database handle: a connection that can also run one write transaction and be released.
 *
 * `transaction` takes the write lock before its task reads, commits when the task returns and
 * rolls back when it throws. An implementation must serialise its callers, so two publications
 * started without awaiting never run a second `BEGIN` inside the first: `fromSyncSqlite` queues
 * them on the handle, while `fromExpoSqlite` runs each exclusive transaction on a fresh
 * connection so serialisation across concurrent writers comes from SQLite's write lock via
 * `BEGIN IMMEDIATE` and `busy_timeout`. The task must use the connection it is handed; calling the
 * database's own methods from inside a task waits behind the transaction that is waiting for it.
 */
export interface SqliteDatabase extends SqliteConnection {
  /** Runs `task` inside one immediate write transaction. */
  transaction<T>(task: (connection: SqliteConnection) => Promise<T>): Promise<T>;
  /** Releases the connection. Closing an already closed database is a no-op. */
  close(): Promise<void>;
}

/** The async connection surface `expo-sqlite`'s transaction handle satisfies. */
export interface ExpoSqliteConnectionLike {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, ...params: SqliteBindValue[]): Promise<SqliteRunResult>;
  getFirstAsync(source: string, ...params: SqliteBindValue[]): Promise<SqliteRow | null>;
  getAllAsync(source: string, ...params: SqliteBindValue[]): Promise<readonly SqliteRow[]>;
}

/**
 * The database surface `expo-sqlite`'s `SQLiteDatabase` satisfies.
 *
 * `withExclusiveTransactionAsync` runs `task` on a connection opened for the transaction alone,
 * started with a deferred `BEGIN`, and commits when the task returns. `fromExpoSqlite` reopens it
 * as `BEGIN IMMEDIATE` so the write lock is taken before the task reads.
 */
export interface ExpoSqliteDatabaseLike extends ExpoSqliteConnectionLike {
  /** The path Expo uses when it opens the exclusive transaction's separate connection. */
  readonly databasePath: string;
  withExclusiveTransactionAsync(
    task: (transaction: ExpoSqliteConnectionLike) => Promise<void>,
  ): Promise<void>;
  closeAsync(): Promise<void>;
}

/** A prepared statement from a synchronous driver such as `node:sqlite`. */
export interface SyncSqliteStatementLike {
  run(...params: SqliteBindValue[]): { readonly changes: number | bigint };
  get(...params: SqliteBindValue[]): SqliteRow | undefined;
  all(...params: SqliteBindValue[]): readonly SqliteRow[];
}

/** A synchronous database handle, as `node:sqlite`'s `DatabaseSync` is. */
export interface SyncSqliteDatabaseLike {
  exec(source: string): void;
  prepare(source: string): SyncSqliteStatementLike;
  close(): void;
}

/** One statement's parameters with `undefined` bound as `NULL`, which is what SQL has. */
function boundValues(params: readonly (SqliteBindValue | undefined)[]): SqliteBindValue[] {
  return params.map((value) => (value === undefined ? null : value));
}

/** The connection surface over Expo's transaction handle. */
function expoConnection(transaction: ExpoSqliteConnectionLike): SqliteConnection {
  return {
    async exec(source: string): Promise<void> {
      await transaction.execAsync(source);
    },
    async run(
      source: string,
      ...params: readonly (SqliteBindValue | undefined)[]
    ): Promise<SqliteRunResult> {
      const result = await transaction.runAsync(source, ...boundValues(params));
      return { changes: Number(result.changes) };
    },
    async get(
      source: string,
      ...params: readonly (SqliteBindValue | undefined)[]
    ): Promise<SqliteRow | undefined> {
      const row = await transaction.getFirstAsync(source, ...boundValues(params));
      return row ?? undefined;
    },
    async all(
      source: string,
      ...params: readonly (SqliteBindValue | undefined)[]
    ): Promise<readonly SqliteRow[]> {
      return transaction.getAllAsync(source, ...boundValues(params));
    },
  };
}

/**
 * Wraps an `expo-sqlite` database in the store's connection surface.
 *
 * Expo opens `withExclusiveTransactionAsync` with a deferred `BEGIN` on a connection of its own, so
 * a transaction that reads and then writes is an upgrade: a commit from another process in between
 * supersedes the read snapshot and SQLite answers `SQLITE_BUSY_SNAPSHOT`, which no busy handler can
 * absorb. Closing that empty transaction and reopening it as `BEGIN IMMEDIATE` makes the lock
 * acquisition the first thing the transaction does, where contention is what the busy timeout
 * waits out. Expo still commits or rolls back the reopened transaction when the task returns, so a
 * publication or a migration remains one transaction.
 */
export function fromExpoSqlite(database: ExpoSqliteDatabaseLike): SqliteDatabase {
  if (database.databasePath === ':memory:') {
    throw new Error(
      'fromExpoSqlite requires a file-backed database because an Expo exclusive transaction opens a separate connection',
    );
  }
  const connection = expoConnection(database);
  let closing: Promise<void> | undefined;
  return {
    ...connection,
    async transaction<T>(task: (transaction: SqliteConnection) => Promise<T>): Promise<T> {
      let outcome: { readonly value: T } | undefined;
      let taskFailure: { readonly error: unknown } | undefined;
      try {
        await database.withExclusiveTransactionAsync(async (transaction) => {
          try {
            await transaction.execAsync('COMMIT;');
            await transaction.execAsync(TRANSACTION_PRAGMAS);
            await transaction.execAsync('BEGIN IMMEDIATE;');
            outcome = { value: await task(expoConnection(transaction)) };
          } catch (error) {
            taskFailure = { error };
            throw error;
          }
        });
      } catch (error) {
        // Expo closes the transaction connection in `finally`; a close refusal must not replace
        // the statement or migration failure that already explains why the task did not commit.
        if (taskFailure !== undefined) throw taskFailure.error;
        throw error;
      }
      if (outcome === undefined) {
        throw new Error('the exclusive transaction did not run its task');
      }
      return outcome.value;
    },
    async close(): Promise<void> {
      // One promise is the whole lifecycle: simultaneous callers share the release, later callers
      // await the completed no-op, and a refusal clears it so a retry reaches the connection.
      closing ??= database.closeAsync().catch((error: unknown) => {
        closing = undefined;
        throw error;
      });
      await closing;
    },
  };
}

/** Runs `task` inside one immediate transaction on a synchronous driver. */
async function runImmediateTransaction<T>(
  database: SyncSqliteDatabaseLike,
  connection: SqliteConnection,
  task: (connection: SqliteConnection) => Promise<T>,
): Promise<T> {
  database.exec('BEGIN IMMEDIATE');
  try {
    const value = await task(connection);
    database.exec('COMMIT');
    return value;
  } catch (error) {
    try {
      database.exec('ROLLBACK');
    } catch {
      // A statement that aborts its own transaction (`ON CONFLICT ROLLBACK`) has already rolled
      // back, and SQLite then reports that no transaction is active. The failure that caused it is
      // the one the caller must see.
    }
    throw error;
  }
}

/**
 * Wraps a synchronous database, such as Node's `DatabaseSync`, in the store's connection surface.
 *
 * The driver is synchronous, so every statement completes before it returns; what needs ordering
 * is the async interface above it. Each call is queued behind the previous one, which is what keeps
 * two concurrent publications from nesting `BEGIN` on the one handle. A transaction holds the
 * handle for its whole task, so a caller that starts a second write waits rather than interleaving.
 */
export function fromSyncSqlite(database: SyncSqliteDatabaseLike): SqliteDatabase {
  let tail: Promise<unknown> = Promise.resolve();
  let closed = false;
  const connection: SqliteConnection = {
    async exec(source: string): Promise<void> {
      database.exec(source);
    },
    async run(
      source: string,
      ...params: readonly (SqliteBindValue | undefined)[]
    ): Promise<SqliteRunResult> {
      const result = database.prepare(source).run(...boundValues(params));
      return { changes: Number(result.changes) };
    },
    async get(
      source: string,
      ...params: readonly (SqliteBindValue | undefined)[]
    ): Promise<SqliteRow | undefined> {
      return database.prepare(source).get(...boundValues(params));
    },
    async all(
      source: string,
      ...params: readonly (SqliteBindValue | undefined)[]
    ): Promise<readonly SqliteRow[]> {
      return database.prepare(source).all(...boundValues(params));
    },
  };
  const ignoreFailure = (): undefined => undefined;
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const settled = tail.then(ignoreFailure, ignoreFailure);
    const next = settled.then(task);
    tail = next.then(ignoreFailure, ignoreFailure);
    return next;
  };
  return {
    exec: (source: string): Promise<void> => enqueue(async () => connection.exec(source)),
    run: (
      source: string,
      ...params: readonly (SqliteBindValue | undefined)[]
    ): Promise<SqliteRunResult> => enqueue(async () => connection.run(source, ...params)),
    get: (
      source: string,
      ...params: readonly (SqliteBindValue | undefined)[]
    ): Promise<SqliteRow | undefined> => enqueue(async () => connection.get(source, ...params)),
    all: (
      source: string,
      ...params: readonly (SqliteBindValue | undefined)[]
    ): Promise<readonly SqliteRow[]> => enqueue(async () => connection.all(source, ...params)),
    transaction: <T>(task: (transaction: SqliteConnection) => Promise<T>): Promise<T> =>
      enqueue(async () => runImmediateTransaction(database, connection, task)),
    close: async (): Promise<void> => {
      await enqueue(async () => {
        // The flag follows a successful close, never precedes it: a close that failed must reach
        // the caller as a failure, and a retry must actually reach the connection again rather than
        // be answered as though the handle had been released.
        if (closed) return;
        database.close();
        closed = true;
      });
    },
  };
}

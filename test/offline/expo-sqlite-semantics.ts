import { DatabaseSync } from 'node:sqlite';
import type {
  ExpoSqliteConnectionLike,
  ExpoSqliteDatabaseLike,
  SqliteBindValue,
  SqliteRow,
  SqliteRunResult,
} from '@azx-pbc/axiom-runtime/offline-sqlite';

/**
 * `expo-sqlite`'s connection semantics over Node's built-in SQLite, for tests only.
 *
 * This module is a driver bridge: it contains no store SQL and no schema. It exists so the
 * published adapter's Expo path is executed against a real SQLite file on a machine that has no
 * native `expo-sqlite` binary, and it models the two facts the adapter depends on:
 *
 * - `withExclusiveTransactionAsync` runs its task on a **fresh connection to the same file**,
 *   started with a deferred `BEGIN` and committed or rolled back when the task returns. The fresh
 *   connection inherits none of the opening connection's pragmas, exactly as on a device.
 * - The opening handle supports the async statement surface and `closeAsync`.
 *
 * Node enables foreign-key enforcement by default and Expo's vendored SQLite leaves it disabled,
 * so the transaction connection is opened with `enableForeignKeyConstraints: false`; the adapter
 * is then the only thing that turns it on, and a test can observe that it did.
 */

/** The async connection surface over one synchronous SQLite handle. */
function connectionOf(database: DatabaseSync): ExpoSqliteConnectionLike {
  return {
    async execAsync(source: string): Promise<void> {
      database.exec(source);
    },
    async runAsync(source: string, ...params: SqliteBindValue[]): Promise<SqliteRunResult> {
      const result = database.prepare(source).run(...params);
      return { changes: Number(result.changes) };
    },
    async getFirstAsync(source: string, ...params: SqliteBindValue[]): Promise<SqliteRow | null> {
      return database.prepare(source).get(...params) ?? null;
    },
    async getAllAsync(source: string, ...params: SqliteBindValue[]): Promise<readonly SqliteRow[]> {
      return database.prepare(source).all(...params);
    },
  };
}

/**
 * Wraps a file-backed `DatabaseSync` in `ExpoSqliteDatabaseLike`.
 *
 * A second connection can only be opened to a file, so an in-memory handle is refused: sharing one
 * in-memory database between two connections is not something the platform offers.
 */
export function withExpoSemantics(database: DatabaseSync): ExpoSqliteDatabaseLike {
  const file = database.location();
  if (file === null) {
    throw new Error(
      'the Expo semantics bridge opens a second connection to the database file; an in-memory handle cannot be shared that way',
    );
  }
  return {
    databasePath: file,
    ...connectionOf(database),
    async withExclusiveTransactionAsync(
      task: (transaction: ExpoSqliteConnectionLike) => Promise<void>,
    ): Promise<void> {
      const transaction = new DatabaseSync(file, { enableForeignKeyConstraints: false });
      try {
        transaction.exec('BEGIN');
        await task(connectionOf(transaction));
        transaction.exec('COMMIT');
      } catch (error) {
        try {
          if (transaction.isTransaction) transaction.exec('ROLLBACK');
        } catch {
          // A statement that aborts its own transaction has already rolled back; the failure that
          // caused it is the one the caller must see.
        }
        throw error;
      } finally {
        transaction.close();
      }
    },
    async closeAsync(): Promise<void> {
      database.close();
    },
  };
}

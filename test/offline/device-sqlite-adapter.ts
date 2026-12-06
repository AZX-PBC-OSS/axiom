import { DatabaseSync } from 'node:sqlite';
import type {
  DeviceSqliteBindValue,
  DeviceSqliteDatabase,
  DeviceSqliteHandle,
  DeviceSqliteRow,
  DeviceSqliteRunResult,
} from '../../examples/mobile-rn-expo/src/offline/store.js';

/** The async connection surface over one Node `DatabaseSync` handle. */
function connectionOf(db: DatabaseSync): DeviceSqliteHandle {
  return {
    async execAsync(source: string): Promise<void> {
      db.exec(source);
    },
    async runAsync(
      source: string,
      ...params: DeviceSqliteBindValue[]
    ): Promise<DeviceSqliteRunResult> {
      const result = db.prepare(source).run(...params);
      return { changes: Number(result.changes) };
    },
    async getFirstAsync(
      source: string,
      ...params: DeviceSqliteBindValue[]
    ): Promise<DeviceSqliteRow | null> {
      const row = db.prepare(source).get(...params);
      return row ?? null;
    },
    async getAllAsync(
      source: string,
      ...params: DeviceSqliteBindValue[]
    ): Promise<readonly DeviceSqliteRow[]> {
      return db.prepare(source).all(...params);
    },
  };
}

/**
 * Wraps Node's built-in `DatabaseSync` in the async `DeviceSqliteDatabase` surface that
 * `SqliteDeviceStore` consumes on Expo, with Expo's transaction semantics.
 *
 * This lets Node suites execute the exact SQL statements, migrations, and transaction boundaries
 * of `examples/mobile-rn-expo/src/offline/store.ts` against real SQLite files without loading the
 * native `expo-sqlite` binary.
 *
 * `expo-sqlite` runs `withExclusiveTransactionAsync` on a connection it opens for the transaction
 * alone, started with a deferred `BEGIN`. The adapter does the same, so the store is exercised
 * against a transaction connection that inherits none of the pragmas or the JavaScript-level
 * timeout of the handle that opened the file, exactly as on a device. Two consequences follow for
 * the store under test: it must configure the transaction connection itself, and a commit from
 * another connection between the transaction's read and its write makes that write fail with
 * `SQLITE_BUSY_SNAPSHOT`, which no busy handler can absorb.
 */
export function wrapNodeSqliteForDeviceStore(db: DatabaseSync): DeviceSqliteDatabase {
  const file = db.location();
  if (file === null) {
    throw new Error(
      'the device store adapter models expo-sqlite, which opens a second connection to the database file; an in-memory handle cannot be shared that way',
    );
  }
  return {
    ...connectionOf(db),
    async withExclusiveTransactionAsync(
      task: (txn: DeviceSqliteHandle) => Promise<void>,
    ): Promise<void> {
      // Node enables foreign keys by default; Expo's vendored SQLite starts with them disabled.
      const transaction = new DatabaseSync(file, { enableForeignKeyConstraints: false });
      try {
        transaction.exec('BEGIN');
        await task(connectionOf(transaction));
        transaction.exec('COMMIT');
      } catch (error) {
        try {
          if (transaction.isTransaction) transaction.exec('ROLLBACK');
        } catch {
          // SQLite may already have rolled back automatically on the failing statement.
        }
        throw error;
      } finally {
        transaction.close();
      }
    },
    async closeAsync(): Promise<void> {
      db.close();
    },
  };
}

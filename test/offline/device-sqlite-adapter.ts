import type { DatabaseSync } from 'node:sqlite';
import type {
  DeviceSqliteBindValue,
  DeviceSqliteDatabase,
  DeviceSqliteHandle,
  DeviceSqliteRow,
  DeviceSqliteRunResult,
} from '../../examples/mobile-rn-expo/src/offline/store.js';

/**
 * Wraps Node's built-in `DatabaseSync` in the async `DeviceSqliteDatabase` surface that
 * `SqliteDeviceStore` consumes on Expo.
 *
 * This lets Node suites execute the exact SQL statements, migrations, and transaction boundaries
 * of `examples/mobile-rn-expo/src/offline/store.ts` against real SQLite files without loading the
 * native `expo-sqlite` binary.
 */
export function wrapNodeSqliteForDeviceStore(db: DatabaseSync): DeviceSqliteDatabase {
  const handle: DeviceSqliteHandle = {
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

  return {
    ...handle,
    async withExclusiveTransactionAsync(
      task: (txn: DeviceSqliteHandle) => Promise<void>,
    ): Promise<void> {
      db.exec('BEGIN IMMEDIATE');
      try {
        await task(handle);
        db.exec('COMMIT');
      } catch (error) {
        try {
          if (db.isTransaction) db.exec('ROLLBACK');
        } catch {
          // SQLite may already have rolled back automatically on the failing statement.
        }
        throw error;
      }
    },
    async closeAsync(): Promise<void> {
      db.close();
    },
  };
}

import { createSqliteOfflineStore, fromExpoSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
import type { SqliteDatabase, SqliteOfflineStore } from '@azx-pbc/axiom-runtime/offline-sqlite';

/**
 * Opens the device's offline cache over `expo-sqlite`.
 *
 * The schema, the migrations and the two atomic transactions come from
 * `@azx-pbc/axiom-runtime/offline-sqlite`; this module is the host wiring the adapter cannot state
 * for itself, because only the application knows which file it opens on the device. The driver is
 * imported when a store is first opened rather than at module load: `expo-sqlite` binds to a native
 * module, so a screen that only renders, and every test that supplies its own store, must not load
 * it.
 */
export async function openDeviceStore(fileName = 'axiom-offline.db'): Promise<SqliteOfflineStore> {
  const { openDatabaseAsync } = await import('expo-sqlite');
  const database = await openDatabaseAsync(fileName);
  let driver: SqliteDatabase;
  try {
    driver = fromExpoSqlite(database);
  } catch (error) {
    try {
      await database.closeAsync();
    } catch {
      // The adapter refusal explains why no store was returned; cleanup must not replace it.
    }
    throw error;
  }
  return createSqliteOfflineStore(driver);
}

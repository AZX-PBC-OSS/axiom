import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MemoryOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import type { ArtifactPin, DatasetPin } from '@azx-pbc/axiom-runtime/cache';
import {
  createSqliteOfflineStore,
  fromExpoSqlite,
  fromSyncSqlite,
} from '@azx-pbc/axiom-runtime/offline-sqlite';
import type { SqliteDatabase } from '@azx-pbc/axiom-runtime/offline-sqlite';
import { afterAll } from 'vitest';
import { withExpoSemantics } from './expo-sqlite-semantics.js';
import {
  describeOfflineStoreContract,
  describeOfflineStoreCorruptionContract,
  describeOfflineStoreRestartContract,
} from './offline-store-conformance.js';
import type {
  DurableOfflineStoreFixture,
  OpenOfflineStore,
  StoredBytesEditor,
} from './offline-store-conformance.js';

/**
 * The shared `OfflineStore` contract, registered over every store this repository ships: the
 * in-memory reference, the published SQLite adapter over Node's synchronous driver, and the same
 * adapter over the Expo-semantics bridge.
 *
 * Registering a store here is the claim that it means what the contract says. A host that adds a
 * store registers it in this file rather than restating the cases.
 */

const scratchRoot = mkdtempSync(path.join(tmpdir(), 'axiom-offline-contract-'));
let databaseCount = 0;

afterAll(() => {
  rmSync(scratchRoot, { recursive: true, force: true });
});

function nextDatabasePath(prefix: string): string {
  databaseCount += 1;
  return path.join(scratchRoot, `${prefix}-${String(databaseCount)}.db`);
}

/** The writes a corruption case makes through the raw handle, past the store's own checks. */
function sqliteEditorOf(database: DatabaseSync): StoredBytesEditor {
  return {
    async replaceArtifactDocument(pin: ArtifactPin, document: string): Promise<void> {
      database
        .prepare('UPDATE artifact SET document = ? WHERE artifact_id = ? AND artifact_version = ?')
        .run(document, pin.artifactId, pin.artifactVersion);
    },
    async replaceDatasetDocument(pin: DatasetPin, document: string): Promise<void> {
      database
        .prepare('UPDATE dataset SET document = ? WHERE table_id = ? AND table_version = ?')
        .run(document, pin.tableId, pin.tableVersion);
    },
    async replaceDraftValues(draftId: string, values: string): Promise<void> {
      database.prepare('UPDATE draft SET values_json = ? WHERE draft_id = ?').run(values, draftId);
    },
    async replaceDraftRowKeys(draftId: string, rowKeys: string): Promise<void> {
      database
        .prepare('UPDATE draft SET row_keys_json = ? WHERE draft_id = ?')
        .run(rowKeys, draftId);
    },
    async replaceReportBody(reportId: string, report: string): Promise<void> {
      database
        .prepare('UPDATE report SET report_json = ? WHERE report_id = ?')
        .run(report, reportId);
    },
    async replaceReportHash(reportId: string, reportHash: string): Promise<void> {
      database
        .prepare('UPDATE report SET report_hash = ? WHERE report_id = ?')
        .run(reportHash, reportId);
    },
  };
}

/** A durable fixture over one file, reopened over the same bytes by `restart`. */
function openDurableStore(
  file: string,
  adapt: (database: DatabaseSync) => SqliteDatabase,
): Promise<DurableOfflineStoreFixture> {
  const database = new DatabaseSync(file, { timeout: 5_000 });
  return createSqliteOfflineStore(adapt(database)).then((store) => ({
    store,
    close: async (): Promise<void> => {
      await store.close();
    },
    restart: async (): Promise<DurableOfflineStoreFixture> => {
      await store.close();
      return openDurableStore(file, adapt);
    },
    editor: sqliteEditorOf(database),
  }));
}

const openMemory: OpenOfflineStore = () =>
  Promise.resolve({
    store: new MemoryOfflineStore(),
    close: () => Promise.resolve(),
  });

const openSync = (): Promise<DurableOfflineStoreFixture> =>
  openDurableStore(nextDatabasePath('sync'), (database) => fromSyncSqlite(database));

const openExpo = (): Promise<DurableOfflineStoreFixture> =>
  openDurableStore(nextDatabasePath('expo'), (database) =>
    fromExpoSqlite(withExpoSemantics(database)),
  );

describeOfflineStoreContract('MemoryOfflineStore', openMemory);
describeOfflineStoreContract('the SQLite adapter over a synchronous driver', openSync);
describeOfflineStoreContract('the SQLite adapter over Expo semantics', openExpo);

describeOfflineStoreRestartContract('the SQLite adapter over a synchronous driver', openSync);
describeOfflineStoreRestartContract('the SQLite adapter over Expo semantics', openExpo);

describeOfflineStoreCorruptionContract('the SQLite adapter over a synchronous driver', openSync);
describeOfflineStoreCorruptionContract('the SQLite adapter over Expo semantics', openExpo);

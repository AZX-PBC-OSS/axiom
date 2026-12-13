import type { ClosableOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import { DEFAULT_DATABASE_NAME, openDatabase } from './schema.js';
import { IndexedDbOfflineStore } from './store.js';

/**
 * A durable `OfflineStore` over a browser's IndexedDB.
 *
 * `@azx-pbc/axiom-runtime/cache` states the storage contract; this door ships the browser
 * implementation of it, with no React, renderer, stylesheet or locale dependency in the graph.
 * A host hands the open function the browser's `IDBFactory` rather than this module reaching for
 * the ambient `indexedDB`, so the store works in a worker, under a test's own factory, and in a
 * browser that installed the factory somewhere else.
 *
 * ```ts
 * import { openIndexedDbOfflineStore } from '@azx-pbc/axiom-web/offline';
 *
 * const store = await openIndexedDbOfflineStore({ factory: indexedDB });
 * ```
 *
 * The schema and transaction model are `docs/integration/offline-indexeddb.md`; the open refusal
 * cases are `test/offline/offline-idb.test.ts`.
 */
export interface OpenIndexedDbOfflineStoreOptions {
  /** The browser's IndexedDB factory. The store never reaches for the ambient global. */
  readonly factory: IDBFactory;
  /** The database this host owns. Defaults to `axiom.offline`. */
  readonly databaseName?: string | undefined;
  /**
   * Invoked when another connection requests an upgrade, after this store releases its connection.
   *
   * Every later call on the store refuses. The host can use this notification to replace the
   * store or reload the application rather than discovering the closure on its next write.
   */
  readonly onVersionChange?: (() => void) | undefined;
}

/** Opens the durable browser store over the supplied factory. */
export async function openIndexedDbOfflineStore(
  options: OpenIndexedDbOfflineStoreOptions,
): Promise<ClosableOfflineStore> {
  const database = await openDatabase(
    options.factory,
    options.databaseName ?? DEFAULT_DATABASE_NAME,
  );
  return new IndexedDbOfflineStore(database, options.onVersionChange);
}

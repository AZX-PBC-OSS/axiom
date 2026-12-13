/**
 * The shape this build gives a browser's IndexedDB database, and the checks an opened connection
 * must pass before the store trusts it.
 *
 * The version is greenfield. A database written by a newer build is refused rather than opened:
 * a later release may have added a store or a column this one would silently ignore, and a store
 * that reads a schema it does not understand is a wrong answer rather than a diagnosable refusal.
 */

/** The schema version this build writes. */
const INDEXEDDB_SCHEMA_VERSION = 1;

/** The database name a host gets when it supplies none. */
export const DEFAULT_DATABASE_NAME = 'axiom.offline';

/** The object stores the store reads and writes. */
export const ARTIFACT_STORE = 'artifact';
export const DATASET_STORE = 'dataset';
export const DRAFT_STORE = 'draft';
export const REPORT_STORE = 'report';
export const SUBMISSION_STORE = 'submission_queue';

interface ObjectStoreDefinition {
  readonly name: string;
  readonly keyPath: string | string[];
}

const OBJECT_STORES: readonly ObjectStoreDefinition[] = [
  { name: ARTIFACT_STORE, keyPath: ['artifactId', 'artifactVersion'] },
  { name: DATASET_STORE, keyPath: ['tableId', 'tableVersion'] },
  { name: DRAFT_STORE, keyPath: 'draftId' },
  { name: REPORT_STORE, keyPath: 'reportId' },
  { name: SUBMISSION_STORE, keyPath: 'submissionId' },
];

/**
 * The queue indexes, named for the question each answers.
 *
 * `by_pending` orders every row by `(status, queuedAt, submissionId)`, so a cursor can seek to the
 * queued prefix without a key range. `by_queue_order` lists the whole queue in the contract's
 * order. `by_claim_token` is unique and sparse: it is the schema invariant that one claim token
 * owns at most one row, and a row without a claim is not in it. `by_status_claimed_at` is sparse
 * over claimed rows with a claim time, which is exactly what a stale-claim sweep walks.
 */
const SUBMISSION_INDEXES: readonly {
  readonly name: string;
  readonly keyPath: string | readonly string[];
  readonly unique: boolean;
}[] = [
  { name: 'by_pending', keyPath: ['status', 'queuedAt', 'submissionId'], unique: false },
  { name: 'by_queue_order', keyPath: ['queuedAt', 'submissionId'], unique: false },
  { name: 'by_claim_token', keyPath: 'claimToken', unique: true },
  { name: 'by_status_claimed_at', keyPath: ['status', 'claimedAt'], unique: false },
];

/**
 * Writes the version-1 schema.
 *
 * The artifact and dataset documents are stored as the canonical restricted JSON text the pinned
 * digest covers, so the bytes a host reads back are the bytes admission verifies.
 */
function createSchema(database: IDBDatabase): void {
  for (const definition of OBJECT_STORES) {
    const store = database.createObjectStore(definition.name, { keyPath: definition.keyPath });
    if (definition.name !== SUBMISSION_STORE) continue;
    for (const index of SUBMISSION_INDEXES) {
      store.createIndex(index.name, index.keyPath, { unique: index.unique });
    }
  }
}

/** Whether an opened key path is exactly the one this build's reads and writes use. */
function sameKeyPath(
  actual: string | string[] | null,
  expected: string | readonly string[],
): boolean {
  if (typeof expected === 'string') return actual === expected;
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    expected.every((part, index) => actual[index] === part)
  );
}

/** Every fact about an opened connection that this build's schema states. */
function schemaProblems(database: IDBDatabase): readonly string[] {
  const problems: string[] = [];
  if (database.version !== INDEXEDDB_SCHEMA_VERSION) {
    problems.push(
      `the database is at version ${String(database.version)}, not ${String(INDEXEDDB_SCHEMA_VERSION)}`,
    );
  }
  for (const definition of OBJECT_STORES) {
    if (!database.objectStoreNames.contains(definition.name)) {
      problems.push(`the database has no ${definition.name} store`);
    }
  }
  if (problems.length > 0) return problems;

  const transaction = database.transaction(
    OBJECT_STORES.map((definition) => definition.name),
    'readonly',
  );
  for (const definition of OBJECT_STORES) {
    const store = transaction.objectStore(definition.name);
    if (!sameKeyPath(store.keyPath, definition.keyPath)) {
      problems.push(`the ${definition.name} store has a different key path`);
    }
    if (store.autoIncrement) {
      problems.push(`the ${definition.name} store auto-increments its keys`);
    }
  }
  const submissions = transaction.objectStore(SUBMISSION_STORE);
  for (const definition of SUBMISSION_INDEXES) {
    if (!submissions.indexNames.contains(definition.name)) {
      problems.push(`the ${SUBMISSION_STORE} store has no ${definition.name} index`);
      continue;
    }
    const index = submissions.index(definition.name);
    if (!sameKeyPath(index.keyPath, definition.keyPath)) {
      problems.push(`the ${SUBMISSION_STORE} index ${definition.name} has a different key path`);
    }
    if (index.unique !== definition.unique) {
      problems.push(
        `the ${SUBMISSION_STORE} index ${definition.name} has the wrong unique constraint`,
      );
    }
    if (index.multiEntry) {
      problems.push(`the ${SUBMISSION_STORE} index ${definition.name} is multi-entry`);
    }
  }
  return problems;
}

/**
 * Opens the named database at this build's schema version.
 *
 * Three refusals are possible before a connection is handed back, and each closes the connection
 * it would otherwise leak:
 *
 * - The upgrade itself failed. The error that caused it is captured, the version-change
 *   transaction is aborted, and that error is reported instead of the abort it produced.
 * - Another connection holds an older schema open, so the upgrade is blocked. The caller is
 *   answered immediately rather than left waiting on a person to close a tab, and the connection
 *   that eventually succeeds is closed because nobody is left holding it.
 * - The connection opened at a version and shape this build cannot use. The connection is closed
 *   and the missing or mismatched stores and indexes are named.
 */
export function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let blocked = false;
    let refused: unknown;
    let upgradeFailed = false;
    const recordUpgradeFailure = (error: unknown): void => {
      if (!upgradeFailed) {
        upgradeFailed = true;
        refused = error;
      }
    };
    let open: IDBOpenDBRequest;
    try {
      open = factory.open(name, INDEXEDDB_SCHEMA_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    open.onupgradeneeded = () => {
      try {
        createSchema(open.result);
      } catch (error) {
        recordUpgradeFailure(error);
        try {
          open.transaction?.abort();
        } catch {
          // Nothing to abort; the failure below is the one the caller needs.
        }
      }
    };
    open.onblocked = () => {
      blocked = true;
      reject(
        new Error(
          `the IndexedDB database ${name} is held open by an older connection, so this build cannot upgrade it`,
        ),
      );
    };
    open.onerror = () => {
      reject(
        (upgradeFailed ? refused : open.error) ??
          new Error(`the IndexedDB database ${name} could not be opened`),
      );
    };
    open.onsuccess = () => {
      const database = open.result;
      if (blocked) {
        // This call has already been refused, so no store owns this connection.
        database.close();
        return;
      }
      if (upgradeFailed) {
        database.close();
        reject(refused);
        return;
      }
      const problems = schemaProblems(database);
      if (problems.length > 0) {
        database.close();
        reject(
          new Error(
            `the IndexedDB database ${name} is not one this build can use:\n${problems.join('\n')}`,
          ),
        );
        return;
      }
      resolve(database);
    };
  });
}

/**
 * A callback-chained IndexedDB transaction, and the two constraints that keep it hand-rolled.
 *
 * An IndexedDB transaction commits as soon as it has no request outstanding, and a promise's
 * continuation runs after the current task. An `await` between two statements therefore lets the
 * transaction auto-commit while the caller believes it is still open, and the second statement
 * runs in a fresh transaction with none of the first's guarantees. Every step below reports
 * through a callback, and the next request is issued from the previous request's own `onsuccess`
 * handler, so a whole read or write sequence stays inside one transaction.
 *
 * `idb` was evaluated and ruled out by two hard constraints: (1) structural zero-`await` callback
 * chaining so multi-request IndexedDB transactions cannot auto-commit across microtasks, and
 * (2) zero ambient `IDB*` global lookups so this door runs over any injected `IDBFactory`
 * (including hermetic tests with no browser globals).
 */

/** One step of work inside an open transaction. */
export type Step<T> = (resolve: (value: T) => void, reject: (error: unknown) => void) => void;

/** A step that reports a value it already holds. */
export function succeeded<T>(value: T): Step<T> {
  return (resolve) => resolve(value);
}

/** Runs `next` with the first step's value, from inside that step's own success callback. */
export function chain<A, B>(step: Step<A>, next: (value: A) => Step<B>): Step<B> {
  return (resolve, reject) => {
    step((value) => {
      let following: Step<B>;
      try {
        following = next(value);
      } catch (error) {
        reject(error);
        return;
      }
      following(resolve, reject);
    }, reject);
  };
}

/**
 * Runs one step per item in order, still inside the open transaction.
 *
 * A step that starts an IndexedDB request resolves in a later task, and the loop resumes from that
 * callback. A step that is already settled (a filtered row reports `succeeded`) is handled by the
 * loop rather than by re-entering it, so a sweep over many rows keeps a constant stack depth.
 */
export function forEach<A>(items: readonly A[], visit: (item: A) => Step<unknown>): Step<void> {
  return (resolve, reject) => {
    let index = 0;
    let inVisit = true;
    const advance = (): void => {
      while (index < items.length) {
        const item = items[index];
        index += 1;
        if (item === undefined) continue;
        let settled = false;
        let failed = false;
        let failure: unknown;
        inVisit = true;
        try {
          visit(item)(
            () => {
              settled = true;
              if (!inVisit) advance();
            },
            (error) => {
              failed = true;
              failure = error;
              if (!inVisit) reject(error);
            },
          );
        } catch (error) {
          reject(error);
          return;
        } finally {
          inVisit = false;
        }
        if (failed) {
          reject(failure);
          return;
        }
        if (!settled) return;
      }
      resolve();
    };
    advance();
  };
}

/** The members of a request this store reads, without its result's type parameter. */
interface PendingRequest {
  onsuccess: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  readonly error: DOMException | null;
  readonly result: unknown;
}

/** The result of one request, unread: every caller narrows it itself. */
export function request(source: PendingRequest): Step<unknown> {
  return (resolve, reject) => {
    source.onsuccess = () => {
      resolve(source.result);
    };
    source.onerror = () => {
      reject(source.error ?? new Error('an IndexedDB request failed'));
    };
  };
}

/** Every row a cursor visits, collected in the cursor's own key order. */
export function cursorValues(
  source: IDBRequest<IDBCursorWithValue | null>,
): Step<readonly unknown[]> {
  return (resolve, reject) => {
    const values: unknown[] = [];
    source.onsuccess = () => {
      const cursor = source.result;
      if (cursor === null) {
        resolve(values);
        return;
      }
      values.push(cursor.value);
      cursor.continue();
    };
    source.onerror = () => {
      reject(source.error ?? new Error('an IndexedDB cursor failed'));
    };
  };
}

/** The transaction modes this store uses. */
export type TransactionMode = 'readonly' | 'readwrite';

/**
 * Runs `body` in one transaction and answers what it reported once the transaction committed.
 *
 * A write transaction states `durability: 'strict'`, because a queued submission or a published
 * artifact is the record a person's device is holding for them; the browser's default relaxation
 * is not a trade this store makes. A readonly statement states the default, which has no
 * durability meaning.
 *
 * The body's failure is the failure the caller sees: the transaction is aborted, the original
 * error is kept, and the abort event's own refusal never replaces it.
 */
export function runTransaction<T>(
  database: IDBDatabase,
  storeNames: readonly string[],
  mode: TransactionMode,
  body: (transaction: IDBTransaction) => Step<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let transaction: IDBTransaction;
    try {
      transaction = database.transaction([...storeNames], mode, {
        durability: mode === 'readwrite' ? 'strict' : 'default',
      });
    } catch (error) {
      reject(error);
      return;
    }
    let hasResult = false;
    let result: T;
    let failure: unknown;
    let failed = false;
    const fail = (error: unknown): void => {
      if (!failed) {
        failed = true;
        failure = error;
      }
      try {
        transaction.abort();
      } catch {
        // The transaction already committed or aborted, so the abort event will not carry this
        // failure; the caller still receives the cause the body reported.
        reject(error);
      }
    };
    transaction.oncomplete = () => {
      if (failed) {
        reject(failure);
        return;
      }
      if (!hasResult) {
        reject(new Error('the IndexedDB transaction committed without reporting a result'));
        return;
      }
      resolve(result);
    };
    transaction.onerror = () => {
      if (!failed) {
        failed = true;
        failure = transaction.error ?? new Error('the IndexedDB transaction failed');
      }
    };
    transaction.onabort = () => {
      reject(
        failed ? failure : (transaction.error ?? new Error('the IndexedDB transaction aborted')),
      );
    };
    try {
      body(transaction)((value) => {
        hasResult = true;
        result = value;
      }, fail);
    } catch (error) {
      fail(error);
    }
  });
}

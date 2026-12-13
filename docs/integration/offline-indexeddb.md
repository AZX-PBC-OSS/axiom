# Offline IndexedDB: a browser store for artifacts, drafts, and submissions

`@azx-pbc/axiom-runtime/cache` states the `OfflineStore` contract: artifact and dataset pins,
drafts, sealed reports, and a claim-safe submission queue. Two durable implementations of it ship
from this repository:

| Door                                    | Medium    | For                                                                            |
| --------------------------------------- | --------- | ------------------------------------------------------------------------------ |
| `@azx-pbc/axiom-runtime/offline-sqlite` | SQLite    | Expo devices, Node services, and any host that can open a SQLite connection.   |
| `@azx-pbc/axiom-web/offline`            | IndexedDB | A browser tab, worker, or installed web app with no native storage dependency. |

`@azx-pbc/axiom-web/offline` publishes one runtime export, `openIndexedDbOfflineStore`. It imports
no React, no renderer, no stylesheet, and no locale table, so a host that only persists offline
bytes does not pay for a form renderer. The SQLite guide,
[Offline SQL device store](./offline-sql.md), covers the alternative.

## 1. Opening the store

The store takes the browser's `IDBFactory` as an argument rather than reaching for the ambient
`indexedDB`, so it works in a worker, in a tab, and under a test's own factory:

```ts
import { openIndexedDbOfflineStore } from '@azx-pbc/axiom-web/offline';

export async function openDeviceQueue(): Promise<void> {
  const store = await openIndexedDbOfflineStore({
    factory: indexedDB,
    databaseName: 'my-app.offline',
    onVersionChange: () => {
      // Another tab requested an upgrade and this store released the database. Replace the store
      // or reload the application; this build refuses a newer schema.
    },
  });
  try {
    const claim = await store.claimNext({
      claimant: 'tab-1',
      claimToken: crypto.randomUUID(),
      claimedAt: new Date().toISOString(),
    });
    if (claim !== undefined) {
      // Send claim.submission.payload as claim.submission.principal, then record the outcome:
      await store.markSent(claim.claimToken, new Date().toISOString());
    }
  } finally {
    await store.close();
  }
}
```

| Option            | Required | Meaning                                                                            |
| ----------------- | -------- | ---------------------------------------------------------------------------------- |
| `factory`         | yes      | The `IDBFactory` that owns the database. The store never reads the ambient global. |
| `databaseName`    | no       | The database this host owns. Defaults to `axiom.offline`.                          |
| `onVersionChange` | no       | Called when another connection requests an upgrade, after this store releases it.  |

Opening answers a promise that resolves only after the connection is at this build's schema. It
refuses, and closes the connection it would otherwise leak, in these cases:

- The schema upgrade itself fails. The original failure is reported rather than the abort it
  caused, and a connection that later succeeds is closed because no store owns it.
- The existing database is at a newer version. The browser's own `VersionError` is reported,
  because a later build may have written a store or an index this one would ignore.
- Another connection holds an older schema open, so the upgrade is blocked. The caller is answered
  promptly rather than left waiting for a person to close a tab; if that connection later opens,
  the opener closes it because no store owns it.
- The database is at this version but its shape is not this build's. The refusal names the missing
  or mismatched stores and indexes.

## 2. Schema

Version 1 is greenfield. `artifact` is keyed by `(artifactId, artifactVersion)`, `dataset` by
`(tableId, tableVersion)`, and `draft` and `report` by their host ids. Artifact and dataset
documents are filed as the canonical restricted-JSON text their pinned SHA-256 covers, so the bytes
read back are the bytes admission verifies.

`submission_queue` is keyed by `submissionId` and carries four indexes:

| Index                  | Key path                           | Used for                                                         |
| ---------------------- | ---------------------------------- | ---------------------------------------------------------------- |
| `by_pending`           | `(status, queuedAt, submissionId)` | Finding the oldest queued row by seeking to the `queued` prefix. |
| `by_queue_order`       | `(queuedAt, submissionId)`         | Listing the whole queue in the contract's order.                 |
| `by_claim_token`       | `claimToken` (unique, sparse)      | The invariant that one claim token owns at most one row.         |
| `by_status_claimed_at` | `(status, claimedAt)` (sparse)     | Walking claimed rows to reopen the ones whose lease has expired. |

A row omits `claimToken`, `claimedAt`, `claimedBy`, `sentAt`, and `principal` when it does not hold
them rather than writing `undefined`. That is what makes the two sparse indexes mean "this row has
a claim" and "this row has a claim time", so a sweep never visits a queued row and a token lookup
never matches a row that never had one.

The schema is read without `IDBKeyRange`: a cursor seeks the pending index with
`continue(['queued'])`, and the stale sweep walks the sparse index without a range. A host that
adds a store or a migration raises the version; this build refuses a database whose version or
required schema does not match.

## 3. Transactions

IndexedDB commits a transaction as soon as it has no request outstanding, and an `await` between
two statements yields to the microtask queue, letting the transaction commit while the caller
believes it is still open. The adapter therefore chains requests through callbacks, issuing the
next request from the previous request's `onsuccess` handler:

- `publish` computes the canonical digests and text before opening its write transaction, then
  checks the held artifact and datasets and writes the artifact and its datasets in one
  read-write transaction. A refusal returns before any write.
- `claimNext` reads the active token and the oldest queued row and writes the claim in one
  read-write transaction. IndexedDB serialises read-write transactions that share a store scope, so
  two tabs racing for the next submission cannot both observe the same claim.
- Write transactions state `durability: 'strict'`. A queued submission or a published artifact is a
  record the device is holding for its person, and the browser's default relaxation is not a trade
  this store makes.
- A transaction promise settles on `oncomplete`, `onerror`, or `onabort`, and the failure the body
  reported is preserved: a refused request aborts the transaction, and every write before it is
  rolled back.

Authoritative reads validate after the transaction settles. `readArtifact` re-reads the stored
document through the runtime's artifact reader and recomputes its digest, `readDatasets` parses
each table with `parseLookupTableDocument` and checks the pinned digest, `readReport` recomputes
the seal with `readSealedReport`, and `readDraft` reports a draft row it cannot decode as
`UnreadableDraftError`, with the parse failure attached as `cause` when JSON parsing fails (parsed
non-draft shapes throw `UnreadableDraftError` without a parse `cause`). Storage edited behind the
store is refused rather than evaluated.

## 4. Lifecycle

`ClosableOfflineStore.close()` releases the database and is idempotent. When another connection
requests a schema upgrade the browser requires this connection to close, so the store closes,
invalidates itself, and invokes `onVersionChange`; every later call refuses with a clear error
instead of reporting a write that did not happen. The notification arrives before the upgrade
completes, so a host uses it to replace the store or reload rather than immediately reopening the
same older build.

## 5. Shared devices and host responsibilities

`readSubmissions()` returns rows queued under every principal. Filter that list by the signed-in
principal, excluding absent and mismatched values, before rendering a user's queue. When flushing
a claim, authenticate strictly as `claim.submission.principal`; if it is absent or blank, block the
flush rather than adopting the ambient session.

Draft and report rows carry no principal. On a shared device, use a separate per-user database or
delete those rows on sign-out so one user cannot read another user's work. Because `reclaimStale()`
reopens expired claims after a tab closes or stalls mid-flush, crash recovery yields at-least-once
delivery: the receiving server must deduplicate submissions on `submissionId` and verify
`reportHash`. Encryption at rest, key management, secure deletion, retries, and transport remain
host responsibilities.

## 6. Verification

The executable contract is `test/offline/offline-store-conformance.ts`. Its base suite runs over
`MemoryOfflineStore` plus the three durable registrations (both SQLite bridges and this IndexedDB
adapter with a fresh `IDBFactory` per fixture), while its restart and corruption suites run over
those three durable registrations. `test/offline/offline-idb.test.ts` adds
what only a browser engine shows: a newer database being refused, a schema at this version that is
not this build's, a blocked upgrade whose late connection is released, the version-change release,
the unique sparse token index, and a write that fails after the artifact was written.
`examples/web/e2e/offline-store.spec.ts` drives the built door in Chromium across two tabs; the
packed-consumer proof separately exercises the published tarball.

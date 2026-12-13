# Offline SQL: a device store for artifacts, drafts, and submissions

`@azx-pbc/axiom-runtime/cache` verifies whether a device may evaluate the bytes it holds, while
leaving durable persistence, crash recovery, and submission leasing to your storage layer. This
guide documents the `OfflineStore` contract, its reference SQLite schema and transactions, and the
boundary between Axiom guarantees and host responsibilities.

`OfflineStore`, `ClosableOfflineStore`, and a reference `MemoryOfflineStore` (for tests) are
exported from `@azx-pbc/axiom-runtime/cache`. Two durable implementations ship from this
repository: `@azx-pbc/axiom-runtime/offline-sqlite` for SQLite and
`@azx-pbc/axiom-web/offline` for browsers ([Offline IndexedDB store](./offline-indexeddb.md)).
This guide covers the SQLite one: `createSqliteOfflineStore` writes this schema and runs these
transactions over any SQLite driver a host bridges with `fromSyncSqlite` (Node's `node:sqlite`
and other synchronous drivers) or `fromExpoSqlite` (`expo-sqlite`). A store that owns a
connection releases it through `ClosableOfflineStore.close()`, and a draft row the store read but
cannot decode is reported as `UnreadableDraftError`, with the parse failure attached as `cause`
when JSON parsing fails (parsed non-draft shapes throw `UnreadableDraftError` without a parse
`cause`).

`test/offline/offline-store-conformance.ts` is the executable contract: its base suite runs over
`MemoryOfflineStore` plus the three durable registrations (the SQLite adapter on a synchronous
driver, the SQLite adapter with Expo semantics, and the IndexedDB adapter with a fresh browser
factory), while its restart and corruption suites run over those three durable registrations. A
host that adds a store registers it in the test module for that medium rather than restating the
cases. `test/offline/sqlite-adapter.test.ts` covers what only a SQLite
file can show: the append-only v1 to v2 migration, a database from a newer release being refused,
handle release on setup failure, one handle serialising its writers, and claims and publications
across OS processes.

## 1. The `OfflineStore` contract

```text
store.publish({ artifact, expectedSha256, datasets })        // artifact + datasets, or neither
store.readArtifact({ artifactId, artifactVersion, sha256 })  // exact identity and verified digest
store.readDatasets(pins)                                     // exact identity and digest, in pins' order

store.saveDraft(draft)                                       // values and row keys, under a version
store.readDraft(draftId)                                     // saved draft, or undefined
store.deleteDraft(draftId)                                   // forgets one draft

store.saveReport({ reportId, schemaId, schemaVersion, reportHash, report, sealedAt })
store.readReport(reportId)                                   // verified sealed report, or undefined

store.enqueue(submission)                                    // idempotent by submissionId; persists principal
store.readSubmissions()                                      // all rows in (queuedAt, submissionId) order; no claimToken
store.claimNext({ claimant, claimToken, claimedAt })         // exactly one caller observes a claim
store.markSent(claim.claimToken, sentAt)                     // the token owns the claim or nothing happens
store.requeue(claim.claimToken)                              // active worker returns its own claim to queued
store.reclaimStale({ staleBefore, submissionId? })           // host reopens dead claims with claimedAt < staleBefore
store.deleteSubmission(submissionId)                         // removes one submission in any state

store.close()                                               // ClosableOfflineStore: release the connection
```

Your application supplies every timestamp and claim token. No store method reads the system clock,
makes network calls, or implements retry backoff. Expected domain failures (such as a digest
mismatch on publish or a failed seal check in `readSealedReport`) are returned as typed values so
you can separate admission failures from database I/O errors.

## 2. SQLite schema and migrations

The schema uses five tables and one index. `artifact` and `dataset` are keyed by ID and version so a
device can store multiple versions concurrently, and both store their canonical SHA-256 digest in a
dedicated column for fast pin matching.

```sql
PRAGMA busy_timeout = 5000;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA foreign_keys = ON;

-- Migration 1 (PRAGMA user_version = 1)
CREATE TABLE IF NOT EXISTS artifact (
  artifact_id      TEXT    NOT NULL,
  artifact_version INTEGER NOT NULL,
  sha256           TEXT    NOT NULL,
  document         TEXT    NOT NULL, -- restricted canonical JSON
  PRIMARY KEY (artifact_id, artifact_version)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS dataset (
  table_id      TEXT    NOT NULL,
  table_version INTEGER NOT NULL,
  sha256        TEXT    NOT NULL,
  document      TEXT    NOT NULL, -- restricted canonical JSON
  PRIMARY KEY (table_id, table_version)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS draft (
  draft_id       TEXT    PRIMARY KEY,
  schema_id      TEXT    NOT NULL,
  schema_version INTEGER NOT NULL,
  values_json    TEXT    NOT NULL, -- restricted canonical JSON
  row_keys_json  TEXT    NOT NULL, -- restricted canonical JSON
  updated_at     TEXT    NOT NULL  -- host-supplied UTC ISO-8601 timestamp
);

CREATE TABLE IF NOT EXISTS report (
  report_id      TEXT    PRIMARY KEY,
  schema_id      TEXT    NOT NULL,
  schema_version INTEGER NOT NULL,
  report_hash    TEXT    NOT NULL, -- the seal's digest
  report_json    TEXT    NOT NULL, -- restricted canonical JSON
  sealed_at      TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS submission_queue (
  submission_id   TEXT    PRIMARY KEY,
  schema_id       TEXT    NOT NULL,
  schema_version  INTEGER NOT NULL,
  artifact_sha256 TEXT    NOT NULL,
  report_id       TEXT    NOT NULL,
  report_hash     TEXT    NOT NULL,
  payload_json    TEXT    NOT NULL, -- the exported submission
  status          TEXT    NOT NULL CHECK (status IN ('queued', 'claimed', 'sent')),
  queued_at       TEXT    NOT NULL,
  claimed_at      TEXT,
  claimed_by      TEXT,
  claim_token     TEXT    UNIQUE,
  sent_at         TEXT
);

CREATE INDEX IF NOT EXISTS submission_queue_pending
  ON submission_queue (status, queued_at, submission_id);

-- Migration 2 (PRAGMA user_version = 2): persisted principal authority
ALTER TABLE submission_queue ADD COLUMN principal TEXT;
```

Two schema choices are intentional:

- **Store canonical restricted JSON instead of `JSON.stringify`.** Offline admission checks the
  SHA-256 of canonical restricted JSON. Storing canonical text directly keeps the persisted bytes
  identical to the bytes the pinned digest covers and prevents formatting differences from
  altering digests.
- **Use `WITHOUT ROWID` on `artifact` and `dataset`.** Both tables are always queried by their
  composite primary key, so an extra hidden rowid column adds overhead without value.

Migrations are strictly append-only. The published adapter applies migration 1
(`PRAGMA user_version = 1`) followed by migration 2 (`PRAGMA user_version = 2`) without modifying
earlier migrations, and refuses to open any database whose `user_version` is newer than the running
code supports. There is no down migration, and the adapter never tries to read a schema it does not
know. What a host then does is its own recovery: the artifact and dataset tables hold bytes the
server can serve again, but drafts and the submission queue are the device's own unsent work, so a
host that meets a newer schema exports or asks the person before it discards that file.

### Migration 2 backfill policy (`principal`)

Rows written under schema v1 did not record which user queued the submission, and the migration
cannot fabricate a principal for them. Migration 2 leaves `principal` as `NULL` on pre-v2 rows,
which reads back as `principal: undefined` on `SubmissionEnvelope`.

When flushing a claimed submission, authenticate strictly as `claim.submission.principal` and never
fall back to whoever happens to be signed in. If `principal` is missing or blank, block the flush
safely (for example, prompt for explicit re-authentication or user discard).

!!! warning "Shared devices: isolate or wipe `draft` and `report` on sign-out"

    Unlike `submission_queue`, the `draft` and `report` tables have no `principal` column. On
    shared devices, store each user's data in a separate per-user encrypted SQLite file (keyed by
    principal), or delete all `draft` and `report` rows on sign-out so the next user cannot read
    another user's drafts or sealed reports.

    A host that shares one file scopes the draft id instead: `draftIdOf` in
    [`examples/mobile-rn-expo/src/offline/drafts.ts`](../../examples/mobile-rn-expo/src/offline/drafts.ts)
    percent-encodes both parts into the row's primary key, so one principal's key cannot spell
    another's and the cached screen neither reads nor replaces a draft it did not write. Report
    ids remain the host's, since nothing lists them: a host that offers a saved-report view scopes
    or wipes them on sign-out itself.

## 3. Atomic publishing

`publish()` writes the artifact and its supplied datasets inside a single write transaction so a
crash or conflict cannot leave partial state behind:

```sql
BEGIN IMMEDIATE; -- acquire the write lock before running conflict checks
  SELECT sha256 FROM artifact WHERE artifact_id = ? AND artifact_version = ?;
  SELECT sha256 FROM dataset  WHERE table_id = ? AND table_version = ?;
  -- verify every supplied dataset is pinned by the artifact and matches its pin digest
  INSERT INTO artifact (artifact_id, artifact_version, sha256, document)
  VALUES (?, ?, ?, ?)
  ON CONFLICT (artifact_id, artifact_version) DO NOTHING;
  INSERT INTO dataset (table_id, table_version, sha256, document)
  VALUES (?, ?, ?, ?)
  ON CONFLICT (table_id, table_version) DO NOTHING;
COMMIT;
```

Running the digest checks inside the write transaction prevents concurrent writers from passing the
same check and inserting conflicting bytes. Any mismatch rolls back the entire transaction.
Republishing identical bytes is idempotent, so retrying after a crash succeeds cleanly.

- In Node, wrap the transaction in `BEGIN IMMEDIATE` with a busy timeout.
- In Expo, `withExclusiveTransactionAsync` runs the transaction on a connection of its own, but
  it opens that connection with a deferred `BEGIN`: the transaction holds no lock until its first
  write, and a publication that read before it wrote can lose its read snapshot to another
  process's commit. SQLite answers that with `SQLITE_BUSY_SNAPSHOT`, which the busy handler cannot
  absorb. The device adapter therefore states its connection pragmas on the transaction
  connection, closes the empty transaction, and reopens it as `BEGIN IMMEDIATE` before the first
  read. The write lock is then held for the conflict checks, and `busy_timeout` gives another
  writer up to five seconds to release it. Longer contention still fails with "database is locked"
  and remains subject to the host's retry policy.

`publish()` does **not** require every dataset pin in the artifact to be passed at once. Rule
reachability is already checked by `admitOfflineArtifact()`; publishing an artifact without a
needed dataset results in `table_missing` at admission time.

## 4. Claiming, retrying, and recovering stale leases

`claimNext()` uses a single conditional `UPDATE ... RETURNING` statement so only one worker can
claim the oldest queued submission:

```sql
UPDATE submission_queue
   SET status = 'claimed', claimed_at = ?, claimed_by = ?, claim_token = ?
 WHERE submission_id = (
   SELECT submission_id FROM submission_queue
    WHERE status = 'queued'
    ORDER BY queued_at, submission_id
    LIMIT 1
 )
   AND status = 'queued'
   AND NOT EXISTS (
     SELECT 1 FROM submission_queue WHERE claim_token = ?
   )
RETURNING submission_id, schema_id, schema_version, artifact_sha256,
          report_id, report_hash, payload_json, queued_at, principal;
```

SQLite's write lock serializes concurrent connections and OS processes: if two workers run
`claimNext()` simultaneously, the second sees `status = 'claimed'` and receives no row. Checking
`NOT EXISTS` for `claim_token` inside the same query ensures that passing an already-active token
returns `undefined` cleanly instead of throwing a `UNIQUE` constraint error (while
`claim_token TEXT UNIQUE` remains in place as defense in depth).

### Completing or retrying a claim

Both `markSent()` and `requeue()` require the caller to present the active `claim_token`:

```sql
-- Mark a submission sent after the backend accepts it
UPDATE submission_queue
   SET status = 'sent', sent_at = ?, claim_token = NULL
 WHERE claim_token = ? AND status = 'claimed';

-- Return a claimed submission to the queue for retry
UPDATE submission_queue
   SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
 WHERE claim_token = ? AND status = 'claimed';
```

### Inspecting the queue and recovering dead workers

`readSubmissions()` returns all rows in `(queued_at, submission_id)` order without exposing
`claim_token`:

```sql
SELECT submission_id, schema_id, schema_version, artifact_sha256,
       report_id, report_hash, payload_json, queued_at, principal,
       status, claimed_at, claimed_by, sent_at
  FROM submission_queue
 ORDER BY queued_at, submission_id;
```

If a worker crashes mid-flush and loses its `claimToken`, call `reclaimStale()` with a UTC ISO-8601
`staleBefore` cutoff timestamp (and an optional `submissionId`) to reopen expired claims:

```sql
-- Bulk stale-claim recovery (all claims older than staleBefore)
UPDATE submission_queue
   SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
 WHERE status = 'claimed'
   AND claimed_at < ?
RETURNING submission_id;

-- Targeted stale-claim recovery for one submission
UPDATE submission_queue
   SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
 WHERE submission_id = ?
   AND status = 'claimed'
   AND claimed_at < ?
RETURNING submission_id;
```

Clearing `claim_token = NULL` ensures a stalled worker that wakes up later cannot complete or
requeue the reopened submission: its `markSent(oldToken, sentAt)` and `requeue(oldToken)` both
return `false`. Because a worker can stall or crash after transmitting to the server and before
`markSent()` runs, stale-lease recovery yields at-least-once delivery: the receiving server must
deduplicate on `submissionId` and verify `reportHash`. `reclaimStale()` ignores `queued` and `sent`
rows and never reads the clock. Always supply UTC ISO-8601 timestamps (such as
`2026-09-01T09:00:00.000Z`) so SQLite lexicographical text ordering matches `MemoryOfflineStore`.

The Node test suite opens two `DatabaseSync` connections and two OS processes against the same
SQLite file to verify single-winner claiming, stale-token rejection, and crash recovery across
process restarts.

## 5. What Axiom guarantees

- **Digest-verified admission:** `admitOfflineArtifact()` recomputes canonical digests for the
  artifact and all reachable pinned datasets. A republished dataset under the same version fails
  with `table_digest_mismatch`.
- **Deterministic evaluation:** Identical admitted artifacts, tables, and records produce identical
  report bytes and `reportHash` without relying on clocks, networks, or global state.
- **Tamper-evident sealed reports:** `readSealedReport()` validates required top-level fields and
  recomputes `reportHash` over the body, rejecting externally modified rows.
- **Corrupt-read detection:** `readArtifact()` and `readDatasets()` verify stored bytes against
  their `sha256` column and fail immediately on mismatch before data reaches evaluation.
- **Atomic publishing:** An artifact and its supplied datasets commit together or roll back cleanly.

## 6. What your application owns

- **Synchronization:** Deciding which artifacts and dataset versions to fetch, when, and from where.
- **Conflict resolution:** Choosing how to resolve conflicting draft edits or differing bytes for
  the same version.
- **Retry, lease policy, and server-side idempotency:** Setting lease timeouts, polling intervals
  with `readSubmissions()`, when to call `requeue()`, and what `staleBefore` cutoff to pass to
  `reclaimStale()`. Because stale-claim recovery produces at-least-once delivery, the receiving
  server must deduplicate submissions by `submissionId` and verify `reportHash`.
- **Encryption at rest:** Database encryption (such as SQLCipher), key management, secure deletion,
  and backups. Page-level or file-level encryption does not alter canonical JSON digests.
- **Clock and timestamps:** Supplying `updatedAt`, `sealedAt`, `queuedAt`, `claimedAt`,
  `staleBefore`, and `sentAt`. The store never calls `Date.now()`.
- **Principal identity and IDs:** Minting `claimToken`, `submissionId`, and `reportId`, recording
  `principal` on `SubmissionEnvelope`, and ensuring shared-device flushes authenticate strictly as
  `claim.submission.principal` (failing safely if missing or blank).
- **Access enforcement:** Resolving and enforcing the runtime access projection for drafts and
  submissions.

## 7. The published SQLite adapter

`@azx-pbc/axiom-runtime/offline-sqlite` implements `OfflineStore` and `ClosableOfflineStore` over
the exact schema and transactions above, for Node services and Expo devices. A host opens its own
database, wraps it in the adapter for its driver, and receives a configured, migrated store:

```ts no-extract
import { DatabaseSync } from 'node:sqlite';
import { createSqliteOfflineStore, fromSyncSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';

const store = await createSqliteOfflineStore(fromSyncSqlite(new DatabaseSync('axiom-offline.db')));
```

```ts no-extract
import * as SQLite from 'expo-sqlite';
import { createSqliteOfflineStore, fromExpoSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
import type { SqliteDatabase } from '@azx-pbc/axiom-runtime/offline-sqlite';

const database = await SQLite.openDatabaseAsync('axiom-offline.db');
let adapted: SqliteDatabase;
try {
  adapted = fromExpoSqlite(database);
} catch (error) {
  await database.closeAsync();
  throw error;
}
const store = await createSqliteOfflineStore(adapted);
```

Ownership of the opened handle transfers when `createSqliteOfflineStore` is called: if
`fromExpoSqlite` refuses synchronously (for example, on a `:memory:` database), the caller closes
`database`, and once `createSqliteOfflineStore` receives the adapted handle it closes that handle on
any setup or migration failure.

`createSqliteOfflineStore` states the connection settings, retries the one-time WAL header write
that races a second process opening the same new file, applies the append-only migrations inside one
`BEGIN IMMEDIATE`, and refuses a database whose `user_version` is newer than the build. If setup or
migration fails it closes the handle it was given before rethrowing, so a persistent refusal does
not leak a connection per retry, and the original failure is the one the caller sees. The returned
store closes idempotently.

Four device-specific facts are worth knowing:

- **The exclusive transaction has its own connection.** `withExclusiveTransactionAsync` opens a
  fresh native connection, so the pragmas applied to the store's connection do not reach it.
  `fromExpoSqlite` sets `busy_timeout`, `synchronous`, and `foreign_keys` again on the transaction
  connection, and takes the write lock (see section 3) before reading. Use a file-backed Expo
  database: a `:memory:` handle cannot share its bytes with that separate connection, so the
  adapter refuses it when wrapped rather than migrating an empty database.
- **A synchronous driver is serialised per handle.** `fromSyncSqlite` queues every call behind the
  previous one, so two concurrent `publish()` calls on one handle cannot nest `BEGIN` and each one
  runs its conflict checks under the write lock. A rollback after a statement that already aborted
  its transaction is best-effort; the failing statement's error is what reaches the caller.
- **Submit writes the queue entry last.** `commitSubmission()` (`src/offline/submit.ts`) writes the
  draft, then the sealed report, then the queue entry. Every interruption short of the last write
  leaves a state no sender can claim, so a queued row never names a report that was not already
  durable. A stop after the report write can leave a sealed report no queue row references; the
  host's retention policy owns its eventual cleanup.
- **A read failure is not a missing draft.** A draft row the store read but cannot decode is
  reported as `UnreadableDraftError` (from `@azx-pbc/axiom-runtime/cache`), with the parse failure
  attached as `cause` when JSON parsing fails (parsed non-draft shapes throw `UnreadableDraftError`
  without a parse `cause`), so a caller discards that one draft; a store that could not read at all
  states its own error instead, and that one is worth a retry. The cached screen separates the two: a draft it
  could not read stops the screen with a retry, because opening an empty form would overwrite
  answers nobody has read, while a draft that was read and cannot seed this version of the form is
  passed over and reported through the screen's `onDiagnostic` channel. A resume replays the saved
  row ids as the provider's `rowManifest`, and a submit reads the live manifest directly from
  `form.getRowManifest()` and reconciles it against the submitted projection in the example's
  draft-key helper (keeping an assigned field's ids when their count matches the submitted rows,
  and omitting that field's manifest entry if a filtered projection dropped rows rather than
  pairing an id with the wrong row), so a row that survives a removal keeps its identity and a row
  added since keeps the one it was minted.

The Expo path is executed on Node by `test/offline/expo-sqlite-semantics.ts`, a test-only bridge
that wraps `node:sqlite` in `expo-sqlite`'s async surface: `withExclusiveTransactionAsync` runs its
task on a fresh connection to the same file, started with a deferred `BEGIN`, so the adapter is the
only thing that configures that connection and takes the write lock. The bridge contains no store
SQL.

`examples/mobile-rn-expo/src/offline/CacheScreen.tsx` demonstrates the whole journey: publishing a
fixture, admitting it, rendering the form, offering the saved answers one principal kept, sealing
the report, and enqueueing the submission. `examples/mobile-rn-expo/src/__tests__/cache-screen-submit.mount.tsx`
mounts that screen over an Expo-semantics bridge, so the journey is one test against a real database file:
publish the cached artifact, admit it, offer the saved answers its principal kept, answer the
timeslot the host source offers, submit through `commitSubmission`, read the queue row, the sealed
report and the draft back, reopen to resume, and open as a second principal to find a fresh record.

Because `expo-sqlite` is a native module, the Expo example lazy-loads the cache screen via `React.lazy`
so the jsdom test lane mounts the app without importing native bindings. The example's store module
is compiled by the native lane's `tsc -p tsconfig.native.json` and exercised by the native render
suite (`pnpm --dir examples/mobile-rn-expo run test:native`).

## 8. Performance benchmarks

`test/performance/offline.smoke.test.ts` persists a 300-field artifact and a dataset, then times a
cold start: opening a new connection, checking migrations, reading the artifact and dataset rows,
running admission, and evaluating once. It logs p50, p95, and max latency and guards against
complexity regressions.

Because those measurements run on developer/CI hardware, benchmark the same cold path on your
target mobile devices (where flash storage and SQLite page faults dominate). The repository's target
budget (`test/performance/fixtures.ts`) is under 100 ms for field errors and under 50 ms for 500
fields and 300 rules on a four-year-old tablet.

## 9. Running the verification suite

```sh
pnpm exec vitest run test/offline                  # conformance, restart, stale-claim, and multi-process contention tests
pnpm exec tsc -b                                   # typecheck workspace, adapter, and tests
pnpm --dir examples/mobile-rn-expo run test:native # device render lane
```

Root test suites import workspace packages through their `exports` maps (`dist/`, not `src/`).
`pretest` rebuilds packages before `pnpm test`, `test/packaging/dist-freshness.test.ts` fails if any
built file is stale relative to source, and `pnpm dist:check` runs the freshness check standalone.

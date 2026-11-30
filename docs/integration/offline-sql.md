# Offline SQL: a device store for artifacts, drafts and submissions

`@azx-pbc/axiom-runtime/cache` answers whether a device may evaluate the bytes it holds. It does
not answer where those bytes live, whether a draft survives a restart, or which worker may send a
queued submission. Those are storage questions, and this page states the store contract, the SQL
that implements it, and the line between what Axiom proves and what the host owns.

The contract is `OfflineStore`, exported from `@azx-pbc/axiom-runtime/cache` together with a
reference `MemoryOfflineStore` for tests. The executable proof is
[`test/offline/offline-sql.test.ts`](../../test/offline/offline-sql.test.ts), which uses
`node:sqlite` and the platform's own SQLite rather than a second dependency. The device adapter is
[`examples/mobile-rn-expo/src/offline/store.ts`](../../examples/mobile-rn-expo/src/offline/store.ts),
which implements the same contract with `expo-sqlite`.

## 1. The contract in one screen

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
```

Every timestamp and token is supplied by the host. No method reads a clock, fetches or decides a
retry policy. Expected refusals are values (`PublishResult`, `readSealedReport`), never throws: a
store that threw for a digest mismatch would put an admission refusal in the same channel as a
corrupt database.

## 2. The schema

The schema is deliberately narrow: five tables and one index. `artifact` and `dataset` are keyed by
the version, because a device may hold v1 beside the v2 it downloaded later. The canonical digest
is a column on both, so every read can be matched to the artifact's pin without re-reading a JSON
field to discover identity.

```sql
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
  updated_at     TEXT    NOT NULL  -- the host's clock, as the host spells it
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

Two choices are load-bearing:

- **Canonical restricted JSON, not `JSON.stringify`.** The digest admission checks is the digest of
  the canonical text. Storing a pretty-printed copy would make every read pay a re-canonicalise,
  and a spelling change would move the digest without changing the document's meaning.
- **`WITHOUT ROWID` on the two byte tables.** Their primary key is the whole identity and the
  lookup is always by that key; a rowid would be a second identity nothing reads.

Migrations are append-only. The reference stores run migration 1 (`PRAGMA user_version = 1`) and
migration 2 (`PRAGMA user_version = 2`), never rewriting an earlier migration because a device may
hold rows written by a previous release. The store refuses to open a file whose `user_version` is
newer than the build understands.

**Migration 2 backfill policy (`principal`).** Rows written under schema version 1 recorded no
queuing principal, and there is no honest authority value to invent for them. Migration 2 leaves
`principal` as `NULL` on pre-v2 rows, which reads back as `principal` omitted (`undefined`) on
`SubmissionEnvelope`. A host flushing a claimed row must execute strictly under the recorded
`claim.submission.principal` and never adopt an ambient session; when `principal` is missing or
blank, the host must refuse safely (for example, requiring explicit re-authentication or user
discard) rather than sending under whoever happens to be signed in.

!!! warning "Shared devices: isolate or wipe `draft` and `report` on sign-out"

    Unlike `submission_queue`, the `draft` and `report` tables carry no `principal` column. On a
    device shared between multiple users, store each user's data in a separate per-user encrypted
    SQLite file (keyed per principal), or explicitly wipe `draft` and `report` rows on sign-out so
    the next user cannot read a previous user's unsubmitted answers or sealed reports.

## 3. Publish: one transaction, or nothing

`publish` is the only operation that may leave a version with an artifact but no datasets, or a
dataset under a version another artifact pins. Both are prevented inside one write transaction:

```sql
BEGIN IMMEDIATE; -- take the write lock before any check
  SELECT sha256 FROM artifact WHERE artifact_id = ? AND artifact_version = ?;
  SELECT sha256 FROM dataset  WHERE table_id = ? AND table_version = ?;
  -- every supplied dataset must be pinned by the artifact and hash to the pin
  INSERT INTO artifact (artifact_id, artifact_version, sha256, document)
  VALUES (?, ?, ?, ?)
  ON CONFLICT (artifact_id, artifact_version) DO NOTHING;
  INSERT INTO dataset (table_id, table_version, sha256, document)
  VALUES (?, ?, ?, ?)
  ON CONFLICT (table_id, table_version) DO NOTHING;
COMMIT;
```

The checks are inside the transaction, not before it, so two publications cannot both pass the
same check and then write different bytes. A refusal rolls back; an interrupted publication is
never observable. The same bytes are idempotent: a host that retries after a crash finds the rows
already there rather than a conflict.

The Node proof wraps this in `BEGIN IMMEDIATE` with a busy timeout. The Expo adapter uses
`withExclusiveTransactionAsync`, which is the native transaction that cannot interleave with
another async writer on the same connection.

`publish` does **not** require every pin in the artifact to be supplied. Reachability is a
property of the artifact's rules, and `admitOfflineArtifact` already walks them; duplicating that
walk in the store would give a second definition of "required". A host that publishes an artifact
without one of its tables gets `table_missing` at admission, which names the table and version.

## 4. Claim, retry and lease recovery

`claimNext` is one conditional update. The subselect chooses the oldest queued row by
`(queued_at, submission_id)`; the outer `UPDATE` requires the row to still be `queued` and guards
against an already-active `claim_token` with `NOT EXISTS`; `RETURNING` answers the row this caller
owns.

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

A read followed by an unconditional write would let both workers see `queued` and both send the
record. The conditional update makes the second statement's subselect see `claimed` and return no
row. SQLite's write lock serialises the two statements even when they come from separate
connections or processes. Because `NOT EXISTS` checks for an active token inside the same
statement, calling `claimNext` with a `claimToken` that already owns a claimed row returns
`undefined` rather than throwing a SQLite `UNIQUE` constraint error; `claim_token TEXT UNIQUE`
remains on the table as a defense-in-depth schema invariant.

`markSent` and `requeue` are guarded by the active claim token:

```sql
-- Complete a claim after the server accepts the record
UPDATE submission_queue
   SET status = 'sent', sent_at = ?, claim_token = NULL
 WHERE claim_token = ? AND status = 'claimed';

-- Active worker retry: return the row owned by this token to queued
UPDATE submission_queue
   SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
 WHERE claim_token = ? AND status = 'claimed';
```

To inspect the queue (for status lines, reconciliation, or stale-lease checks), `readSubmissions`
lists every row in `(queued_at, submission_id)` order without returning `claim_token`:

```sql
SELECT submission_id, schema_id, schema_version, artifact_sha256,
       report_id, report_hash, payload_json, queued_at, principal,
       status, claimed_at, claimed_by, sent_at
  FROM submission_queue
 ORDER BY queued_at, submission_id;
```

When a worker crashes or is killed mid-flush, its `claimToken` is lost. A recovered host supplies a
UTC ISO-8601 `staleBefore` cutoff timestamp (and optionally a specific `submissionId`) to
`reclaimStale`, which atomically reopens claimed rows with `claimed_at < ?` and clears their claim
tokens:

```sql
-- Bulk stale-claim recovery (all claims earlier than staleBefore)
UPDATE submission_queue
   SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
 WHERE status = 'claimed'
   AND claimed_at < ?
RETURNING submission_id;

-- Targeted stale-claim recovery by identity
UPDATE submission_queue
   SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
 WHERE submission_id = ?
   AND status = 'claimed'
   AND claimed_at < ?
RETURNING submission_id;
```

Clearing `claim_token = NULL` guarantees that a stalled worker that wakes up later cannot complete
or requeue the reopened row: its `markSent(oldToken, sentAt)` and `requeue(oldToken)` both answer
`false`. `reclaimStale` never touches `queued` or `sent` rows and reads no clock; hosts should
supply UTC ISO-8601 timestamps (such as `2026-09-01T09:00:00.000Z`) so SQLite text ordering and
`MemoryOfflineStore` agree on every comparison.

The Node proof opens two `DatabaseSync` connections and two OS processes against one file and
races them; exactly one claim is returned, the loser's `markSent` answers `false`, and a dead
claimant's row is recovered after close and reopen via `readSubmissions` and `reclaimStale`.

## 5. What Axiom guarantees

- **Admission is by digest.** `admitOfflineArtifact` recomputes the artifact's canonical digest
  and each pinned table's canonical digest, and compares them with the pins the artifact names.
  A republished table under the same version is `table_digest_mismatch`, not a resolution.
- **Evaluation is deterministic.** The same admitted artifact, tables and record produce the same
  report bytes and the same `reportHash`. The store adds no clock, no network and no
  process-global state to that path.
- **The sealed report is reproducible.** `readSealedReport` checks the report's required
  top-level members and recomputes the seal over the body without `reportHash`. A row edited
  outside the store is refused rather than read as an unsealed report.
- **A corrupt read is refused.** `readArtifact` and `readDatasets` verify the stored bytes against
  the digest column they were filed under. A row edited with a SQL browser throws at read; it does
  not travel into an evaluation and get refused later.
- **A publication is all-or-nothing.** The artifact and its supplied datasets appear together, or
  neither appears.

## 6. What the host owns

- **Sync.** Which artifacts and table versions to fetch, when, and from whom. The store has no
  fetch method and no URL.
- **Conflict.** Which version wins when two edits of a draft or two publications arrive. The store
  refuses a version whose bytes disagree; choosing a winner is the host's.
- **Retry and lease policy.** How long a lease lives, when to inspect the queue with
  `readSubmissions`, when an active worker calls `requeue`, and what `staleBefore` cutoff a
  recovered worker passes to `reclaimStale`. The store provides the atomic primitives; the policy
  and clock are the host's.
- **Encryption.** SQLite encryption, key custody, secure deletion and backups. The schema stores
  canonical text so a host can encrypt at the page or file layer without changing the digest.
- **The clock.** Every timestamp in the schema (`updatedAt`, `sealedAt`, `queuedAt`, `claimedAt`,
  `staleBefore`, `sentAt`) is supplied by the host. The store never calls `Date.now`; a device
  with a wrong clock produces wrong timestamps, and that is visible.
- **Identity and principal authority.** The host mints each `claimToken`, `submissionId`, and
  `reportId`, and records the queuing `principal` on `SubmissionEnvelope`. On a shared device,
  every flush must authenticate strictly under `claim.submission.principal` (never inheriting an
  ambient session) and refuse safely when recorded authority is missing or blank (such as a row
  migrated from schema v1).
- **Access.** The store is not an access decision. A host that grants a read of a draft still owes
  the access projection the runtime defines.

## 7. The device adapter

`examples/mobile-rn-expo/src/offline/store.ts` implements `OfflineStore` over `expo-sqlite` with
the same tables and transactions. `openDeviceStore()` opens the file and applies the migration
before returning. `src/offline/CacheScreen.tsx` publishes one committed fixture into that store,
reads it back, admits it, renders the form and, on submit, seals the report into the same file and
queues the submission.

`expo-sqlite` is a native module. The workspace's jsdom lane mounts the app without importing it:
the cache screen is a `React.lazy` route, so the native module is instantiated only when a device
chooses the cache. The adapter is typechecked against `OfflineStore` by the app's own project
(`pnpm exec tsc -b examples/mobile-rn-expo`) and the native lane
(`pnpm --dir examples/mobile-rn-expo run test:native`). The native runtime exercise is the
existing device lane; this page does not claim a second native runtime test.

## 8. The measurements

`test/performance/offline.smoke.test.ts` stores a 300-field artifact and one dataset, then measures
the path a cold process pays: a new connection, the migration check, the artifact row, the dataset
rows, admission and one evaluation. It prints p50, p95 and max and asserts a hang/complexity
ceiling, not a latency budget.

The recorded numbers are desktop numbers. The repository's acceptance shape is a 100 ms field
error and under 50 ms for 500 fields and 300 rules on a four-year-old tablet
(`test/performance/fixtures.ts`). A desktop run can show a 300-field artifact is well inside
that budget on this host; it cannot show that any device is. A host must measure the same path on
the target hardware, including SQLite's page faults and the device's storage, and assert its own
budget.

## 9. Running the proof

```sh
pnpm exec vitest run test/offline     # the restart, stale-refusal and two-claimant proof
pnpm exec tsc -b                     # the whole workspace, including the adapter and tests
pnpm --dir examples/mobile-rn-expo run test:native  # the device render lane
```

The root suite imports each package through its `exports` map, so it runs the built `dist`, not
`src`. `pretest` rebuilds packages before `pnpm test`, `test/packaging/dist-freshness.test.ts` fails
by package and file name inside the suite when a package's recorded source no longer matches the
source on disk, and `pnpm dist:check` runs the same gate as a standalone script.

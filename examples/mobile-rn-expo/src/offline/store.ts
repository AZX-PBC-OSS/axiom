import {
  canonicalHash,
  canonicalizeRestricted,
  isRecord,
  parseRestrictedJson,
  readArtifact as readRuntimeArtifact,
} from '@azx-pbc/axiom-runtime';
import type {
  HitPolicy,
  LookupTableDocument,
  TableBinding,
  TableKind,
} from '@azx-pbc/axiom-runtime';
import { readSealedReport } from '@azx-pbc/axiom-runtime/cache';
import type {
  ArtifactPin,
  ClaimRequest,
  DatasetPin,
  EnqueueOutcome,
  OfflineStore,
  PublishRequest,
  PublishResult,
  ReclaimStaleRequest,
  StoredArtifact,
  StoredDataset,
  StoredDraft,
  StoredReport,
  StoredSubmission,
  SubmissionClaim,
  SubmissionEnvelope,
} from '@azx-pbc/axiom-runtime/cache';

/**
 * The device's `OfflineStore`: the same contract the Node proof executes, over `expo-sqlite`.
 *
 * The schema and the two transactions are the ones `docs/integration/offline-sql.md` states, so
 * a row a Node service wrote is a row this device reads and the reverse. The file is the
 * device's own: it survives a process exit, and nothing here fetches, reads a clock or chooses a
 * sync policy. The one thing it does decide is how its transactions meet another writer: the
 * write lock is taken before the first read, so contention waits up to the configured busy timeout
 * instead of failing immediately.
 *
 * `withExclusiveTransactionAsync` is the publish boundary because it is the one Expo transaction
 * whose queries cannot interleave with another async writer. `claimNext` is a single conditional
 * `UPDATE ... RETURNING`, so a second process (a share extension or a background task) sees the
 * row already claimed rather than claiming it again.
 */

/** How long a connection waits for another writer's lock before SQLite reports the database busy. */
const BUSY_TIMEOUT_MS = 5000;

/**
 * The connection settings the exclusive transaction needs on its own connection.
 *
 * Expo runs `withExclusiveTransactionAsync` on a fresh native connection, so nothing applied to
 * the store's connection reaches it; the same durability and lock-wait settings are stated again
 * where the transaction's work actually runs.
 */
const TRANSACTION_PRAGMAS = `PRAGMA busy_timeout = ${String(BUSY_TIMEOUT_MS)}; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;`;

export type DeviceSqliteBindValue = string | number | null;
export type DeviceSqliteColumnValue = string | number | bigint | Uint8Array | null;
export type DeviceSqliteRow = Readonly<Record<string, DeviceSqliteColumnValue>>;

export interface DeviceSqliteRunResult {
  readonly changes: number;
}

/** The narrow async SQLite connection surface satisfied by `expo-sqlite`'s `SQLiteDatabase`. */
export interface DeviceSqliteHandle {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, ...params: DeviceSqliteBindValue[]): Promise<DeviceSqliteRunResult>;
  getFirstAsync(
    source: string,
    ...params: DeviceSqliteBindValue[]
  ): Promise<DeviceSqliteRow | null>;
  getAllAsync(
    source: string,
    ...params: DeviceSqliteBindValue[]
  ): Promise<readonly DeviceSqliteRow[]>;
}

/** Connection surface with exclusive transactions and close, satisfied by `SQLiteDatabase`. */
export interface DeviceSqliteDatabase extends DeviceSqliteHandle {
  /**
   * Runs `task` in a transaction on a connection of its own, committing when it returns and
   * rolling back when it throws, with a deferred `BEGIN` already open, as `expo-sqlite` does.
   *
   * `SqliteDeviceStore` closes that `BEGIN` and reopens the transaction as `BEGIN IMMEDIATE`, so
   * an implementation that does not start a transaction makes the store's first statement fail
   * rather than run unprotected.
   */
  withExclusiveTransactionAsync(task: (txn: DeviceSqliteHandle) => Promise<void>): Promise<void>;
  closeAsync(): Promise<void>;
}

const SCHEMA_VERSION = 2;

const MIGRATION_1 = `
  CREATE TABLE IF NOT EXISTS artifact (
    artifact_id TEXT NOT NULL,
    artifact_version INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    document TEXT NOT NULL,
    PRIMARY KEY (artifact_id, artifact_version)
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS dataset (
    table_id TEXT NOT NULL,
    table_version INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    document TEXT NOT NULL,
    PRIMARY KEY (table_id, table_version)
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS draft (
    draft_id TEXT PRIMARY KEY,
    schema_id TEXT NOT NULL,
    schema_version INTEGER NOT NULL,
    values_json TEXT NOT NULL,
    row_keys_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS report (
    report_id TEXT PRIMARY KEY,
    schema_id TEXT NOT NULL,
    schema_version INTEGER NOT NULL,
    report_hash TEXT NOT NULL,
    report_json TEXT NOT NULL,
    sealed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS submission_queue (
    submission_id TEXT PRIMARY KEY,
    schema_id TEXT NOT NULL,
    schema_version INTEGER NOT NULL,
    artifact_sha256 TEXT NOT NULL,
    report_id TEXT NOT NULL,
    report_hash TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued', 'claimed', 'sent')),
    queued_at TEXT NOT NULL,
    claimed_at TEXT,
    claimed_by TEXT,
    claim_token TEXT UNIQUE,
    sent_at TEXT
  );

  CREATE INDEX IF NOT EXISTS submission_queue_pending
    ON submission_queue (status, queued_at, submission_id);
`;

/**
 * Version 2 records the queuing principal authority on `submission_queue`.
 *
 * Pre-v2 rows have no recorded principal, so `principal` stays `NULL` rather than fabricating an
 * authority; hosts flushing rows with absent `principal` must refuse to adopt an ambient session.
 */
const MIGRATION_2 = `
  ALTER TABLE submission_queue ADD COLUMN principal TEXT;
`;

function textColumn(row: DeviceSqliteRow, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') throw new Error(`column ${column} is not text`);
  return value;
}

function optionalTextColumn(row: DeviceSqliteRow, column: string): string | undefined {
  const value = row[column];
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`column ${column} is not nullable text`);
  return value;
}

function integerColumn(row: DeviceSqliteRow, column: string): number {
  const value = row[column];
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  throw new Error(`column ${column} is not an integer`);
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function datasetKey(tableId: string, tableVersion: number): string {
  return `${tableId}\u0000${String(tableVersion)}`;
}

function isBinding(value: unknown): value is TableBinding {
  return value === 'behavior' || value === 'data';
}

function isTableKind(value: unknown): value is TableKind {
  return value === 'set' || value === 'lookup' || value === 'decision_table';
}

function isHitPolicy(value: unknown): value is HitPolicy {
  return value === 'UNIQUE' || value === 'FIRST' || value === 'COLLECT';
}

/**
 * A stored table document, read back into the runtime's declaration.
 *
 * The top-level shape is checked here; the nested rows are not re-validated. They cannot be
 * arbitrary bytes: the artifact pins this document's canonical digest, `readDatasets` verifies
 * that digest before returning it, and the document was written from a compiler's own output.
 * The predicate states what those two receipts prove, not a second installation walk.
 */
function isTableDocument(value: unknown): value is LookupTableDocument {
  if (!isRecord(value)) return false;
  const tableId = value['tableId'];
  const version = value['tableVersion'];
  if (typeof tableId !== 'string') return false;
  if (typeof version !== 'number' || !Number.isInteger(version)) return false;
  if (!isBinding(value['binding']) || !isTableKind(value['kind'])) return false;
  for (const member of ['values', 'columns', 'rows'] as const) {
    const held = value[member];
    if (held !== undefined && !Array.isArray(held)) return false;
  }
  for (const member of ['effectiveFrom', 'effectiveTo'] as const) {
    const held = value[member];
    if (held !== undefined && typeof held !== 'string') return false;
  }
  const hitPolicy = value['hitPolicy'];
  if (hitPolicy !== undefined && !isHitPolicy(hitPolicy)) return false;
  const limit = value['collectLimit'];
  if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit))) return false;
  return true;
}

function rowKeysOf(
  value: unknown,
): Readonly<Record<string, readonly (string | number)[]>> | undefined {
  if (!isRecord(value)) return undefined;
  const keys: Record<string, readonly (string | number)[]> = {};
  for (const [fieldId, entries] of Object.entries(value)) {
    if (!Array.isArray(entries)) return undefined;
    if (!entries.every((entry) => typeof entry === 'string' || typeof entry === 'number')) {
      return undefined;
    }
    keys[fieldId] = entries;
  }
  return keys;
}

function tableDocumentOf(text: string, expected: string): LookupTableDocument {
  const parsed = parseRestrictedJson(text);
  if (!isTableDocument(parsed)) {
    throw new Error('the stored dataset is not a table this build can read');
  }
  if (canonicalHash(parsed) !== expected) {
    throw new Error('the stored dataset does not hash to its recorded digest');
  }
  return parsed;
}

/**
 * An offline store handle with explicit release, satisfied by `SqliteDeviceStore`.
 *
 * The release stays off `OfflineStore`: the screen that opens the device's cache owns the
 * connection, and a `close` on the store contract itself would let every reader of that contract
 * close a handle it never opened.
 */
export interface ClosableOfflineStore extends OfflineStore {
  close(): Promise<void>;
}

/**
 * The bytes one draft id holds are not a draft this build can read.
 *
 * A caller answers this one by discarding the draft: the row was read, so retrying the same read
 * can only find the same bytes. A store that could not read at all states its own error instead,
 * and that one is worth a retry because the draft behind it may still be a person's work.
 */
export class UnreadableDraftError extends Error {
  constructor(draftId: string, options?: ErrorOptions) {
    super(`the stored draft ${draftId} is not one this build can read`, options);
    this.name = 'UnreadableDraftError';
  }
}

/**
 * Whether a SQLite failure is a transient lock refusal (`SQLITE_BUSY` / `database is locked`).
 *
 * When two connections open a brand-new file at once and both run `PRAGMA journal_mode = WAL`,
 * SQLite can detect a SHARED-to-EXCLUSIVE upgrade deadlock and return `SQLITE_BUSY` immediately
 * without waiting on `busy_timeout`. Retrying after the failed statement unwinds its lock lets
 * SQLite's native `busy_timeout` wait for the winner's header write (or see WAL already active).
 */
function isSqliteBusyError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (
    'errstr' in error &&
    typeof error.errstr === 'string' &&
    /database is locked|busy/iu.test(error.errstr)
  ) {
    return true;
  }
  return /database is locked|SQLITE_BUSY/iu.test(error.message);
}

/** Maximum retries for the one-time brand-new-file `DELETE -> WAL` header transition race. */
const WAL_INIT_MAX_ATTEMPTS = 8;

/**
 * The device's SQLite store.
 *
 * A host opens one through `openDeviceStore`; the class is exported so a test or a host that
 * already owns a connection can wrap it without opening a second file handle.
 */
export class SqliteDeviceStore implements ClosableOfflineStore {
  private readonly db: DeviceSqliteDatabase;

  constructor(db: DeviceSqliteDatabase) {
    this.db = db;
  }

  /** Applies every pending migration. Idempotent, so a reopen is the normal path. */
  async migrate(): Promise<void> {
    await this.db.execAsync(`PRAGMA busy_timeout = ${String(BUSY_TIMEOUT_MS)};`);
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.db.execAsync('PRAGMA journal_mode = WAL;');
        break;
      } catch (error) {
        if (!isSqliteBusyError(error) || attempt >= WAL_INIT_MAX_ATTEMPTS) throw error;
      }
    }
    await this.db.execAsync('PRAGMA synchronous = FULL;');
    await this.db.execAsync('PRAGMA foreign_keys = ON;');
    await this.inWriteTransaction(async (txn) => {
      const row = await txn.getFirstAsync('PRAGMA user_version');
      const version = row === null ? 0 : integerColumn(row, 'user_version');
      if (version > SCHEMA_VERSION) {
        throw new Error(`the database is at schema ${String(version)}, newer than this build`);
      }
      if (version < 1) {
        await txn.execAsync(MIGRATION_1);
        await txn.execAsync('PRAGMA user_version = 1;');
      }
      if (version < 2) {
        await txn.execAsync(MIGRATION_2);
        await txn.execAsync('PRAGMA user_version = 2;');
      }
    });
  }

  async close(): Promise<void> {
    await this.db.closeAsync();
  }

  /**
   * Runs one exclusive transaction that takes the write lock before it reads.
   *
   * Expo opens `withExclusiveTransactionAsync` with a deferred `BEGIN` on a connection of its
   * own, so a transaction that reads and then writes is an upgrade: a commit from another
   * process in between supersedes the read snapshot, and SQLite answers `SQLITE_BUSY_SNAPSHOT`
   * without consulting the busy handler, so waiting cannot rescue it. Closing the empty
   * transaction and reopening it as `BEGIN IMMEDIATE` makes the lock acquisition the first thing
   * that happens, where contention is what the busy timeout waits out. Expo still commits or
   * rolls back this transaction when the task returns, so a publication or a migration remains
   * one transaction.
   */
  private async inWriteTransaction(
    task: (txn: DeviceSqliteHandle) => Promise<void>,
  ): Promise<void> {
    await this.db.withExclusiveTransactionAsync(async (txn) => {
      await txn.execAsync('COMMIT;');
      await txn.execAsync(TRANSACTION_PRAGMAS);
      await txn.execAsync('BEGIN IMMEDIATE;');
      await task(txn);
    });
  }

  async readArtifact(pin: ArtifactPin): Promise<StoredArtifact | undefined> {
    const row = await this.db.getFirstAsync(
      `SELECT document FROM artifact
        WHERE artifact_id = ? AND artifact_version = ? AND sha256 = ?`,
      pin.artifactId,
      pin.artifactVersion,
      pin.sha256,
    );
    if (row === null) return undefined;
    const admission = readRuntimeArtifact(parseRestrictedJson(textColumn(row, 'document')));
    if (!admission.ok) {
      throw new Error(`the stored artifact is not readable: ${admission.refusal.detail}`);
    }
    if (canonicalHash(admission.artifact) !== pin.sha256) {
      throw new Error('the stored artifact does not hash to its recorded digest');
    }
    return {
      artifactId: pin.artifactId,
      artifactVersion: pin.artifactVersion,
      sha256: pin.sha256,
      document: admission.artifact,
    };
  }

  async readDatasets(pins: readonly DatasetPin[]): Promise<readonly StoredDataset[]> {
    const found: StoredDataset[] = [];
    for (const pin of pins) {
      const row = await this.db.getFirstAsync(
        `SELECT document FROM dataset
          WHERE table_id = ? AND table_version = ? AND sha256 = ?`,
        pin.tableId,
        pin.tableVersion,
        pin.sha256,
      );
      if (row === null) continue;
      found.push({
        tableId: pin.tableId,
        tableVersion: pin.tableVersion,
        sha256: pin.sha256,
        document: tableDocumentOf(textColumn(row, 'document'), pin.sha256),
      });
    }
    return found;
  }

  async publish(request: PublishRequest): Promise<PublishResult> {
    const actual = canonicalHash(request.artifact);
    if (actual !== request.expectedSha256) {
      return {
        kind: 'refused',
        reason: 'artifact_digest_mismatch',
        expected: request.expectedSha256,
        actual,
      };
    }
    let outcome: PublishResult | undefined;
    await this.inWriteTransaction(async (txn) => {
      outcome = await this.publishIn(txn, request, actual);
    });
    if (outcome === undefined) throw new Error('the publication produced no outcome');
    return outcome;
  }

  /** The publication's checks and writes, all on the exclusive transaction's connection. */
  private async publishIn(
    txn: DeviceSqliteHandle,
    request: PublishRequest,
    actual: string,
  ): Promise<PublishResult> {
    const heldArtifact = await txn.getFirstAsync(
      'SELECT sha256 FROM artifact WHERE artifact_id = ? AND artifact_version = ?',
      request.artifact.schemaId,
      request.artifact.schemaVersion,
    );
    if (heldArtifact !== null) {
      const heldDigest = textColumn(heldArtifact, 'sha256');
      if (heldDigest !== actual) {
        return {
          kind: 'refused',
          reason: 'artifact_conflict',
          artifactId: request.artifact.schemaId,
          artifactVersion: request.artifact.schemaVersion,
          held: heldDigest,
          offered: actual,
        };
      }
    }
    const pins = new Map<string, DatasetPin>();
    for (const ref of request.artifact.datasets ?? []) {
      pins.set(datasetKey(ref.tableId, ref.tableVersion), {
        tableId: ref.tableId,
        tableVersion: ref.tableVersion,
        sha256: ref.sha256,
      });
    }
    const unpinned: { tableId: string; tableVersion: number }[] = [];
    const mismatched: {
      tableId: string;
      tableVersion: number;
      expected: string;
      actual: string;
    }[] = [];
    const conflicts: {
      tableId: string;
      tableVersion: number;
      expected: string;
      actual: string;
    }[] = [];
    const datasets: StoredDataset[] = [];
    for (const document of request.datasets ?? []) {
      const pin = pins.get(datasetKey(document.tableId, document.tableVersion));
      const digest = canonicalHash(document);
      if (pin === undefined) {
        unpinned.push({ tableId: document.tableId, tableVersion: document.tableVersion });
        continue;
      }
      if (pin.sha256 !== digest) {
        mismatched.push({
          tableId: document.tableId,
          tableVersion: document.tableVersion,
          expected: pin.sha256,
          actual: digest,
        });
        continue;
      }
      const heldDataset = await txn.getFirstAsync(
        'SELECT sha256 FROM dataset WHERE table_id = ? AND table_version = ?',
        document.tableId,
        document.tableVersion,
      );
      if (heldDataset !== null) {
        const heldDigest = textColumn(heldDataset, 'sha256');
        if (heldDigest !== digest) {
          conflicts.push({
            tableId: document.tableId,
            tableVersion: document.tableVersion,
            expected: heldDigest,
            actual: digest,
          });
          continue;
        }
      }
      datasets.push({
        tableId: document.tableId,
        tableVersion: document.tableVersion,
        sha256: digest,
        document,
      });
    }
    if (unpinned.length > 0)
      return { kind: 'refused', reason: 'dataset_unpinned', tables: unpinned };
    if (mismatched.length > 0) {
      return { kind: 'refused', reason: 'dataset_digest_mismatch', tables: mismatched };
    }
    if (conflicts.length > 0)
      return { kind: 'refused', reason: 'dataset_conflict', tables: conflicts };

    await txn.runAsync(
      `INSERT INTO artifact (artifact_id, artifact_version, sha256, document)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (artifact_id, artifact_version) DO NOTHING`,
      request.artifact.schemaId,
      request.artifact.schemaVersion,
      actual,
      canonicalizeRestricted(request.artifact),
    );
    for (const dataset of datasets) {
      await txn.runAsync(
        `INSERT INTO dataset (table_id, table_version, sha256, document)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (table_id, table_version) DO NOTHING`,
        dataset.tableId,
        dataset.tableVersion,
        dataset.sha256,
        canonicalizeRestricted(dataset.document),
      );
    }
    return {
      kind: 'published',
      artifact: {
        artifactId: request.artifact.schemaId,
        artifactVersion: request.artifact.schemaVersion,
        sha256: actual,
        document: request.artifact,
      },
      datasets,
    };
  }

  async saveDraft(draft: StoredDraft): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO draft (draft_id, schema_id, schema_version, values_json, row_keys_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (draft_id) DO UPDATE SET
         schema_id = excluded.schema_id,
         schema_version = excluded.schema_version,
         values_json = excluded.values_json,
         row_keys_json = excluded.row_keys_json,
         updated_at = excluded.updated_at`,
      draft.draftId,
      draft.schemaId,
      draft.schemaVersion,
      canonicalizeRestricted(draft.values),
      canonicalizeRestricted(draft.rowKeys),
      draft.updatedAt,
    );
  }

  async readDraft(draftId: string): Promise<StoredDraft | undefined> {
    const row = await this.db.getFirstAsync(
      `SELECT schema_id, schema_version, values_json, row_keys_json, updated_at
         FROM draft WHERE draft_id = ?`,
      draftId,
    );
    if (row === null) return undefined;
    try {
      const values = parseRestrictedJson(textColumn(row, 'values_json'));
      const rowKeys = rowKeysOf(parseRestrictedJson(textColumn(row, 'row_keys_json')));
      if (!isRecord(values) || rowKeys === undefined) throw new UnreadableDraftError(draftId);
      return {
        draftId,
        schemaId: textColumn(row, 'schema_id'),
        schemaVersion: integerColumn(row, 'schema_version'),
        values,
        rowKeys,
        updatedAt: textColumn(row, 'updated_at'),
      };
    } catch (error) {
      // The row was read and its bytes are not a draft, which is a different answer from a store
      // that could not read at all: the caller discards this one and retries that one.
      throw error instanceof UnreadableDraftError
        ? error
        : new UnreadableDraftError(draftId, { cause: error });
    }
  }

  async deleteDraft(draftId: string): Promise<boolean> {
    const result = await this.db.runAsync('DELETE FROM draft WHERE draft_id = ?', draftId);
    return result.changes > 0;
  }

  async saveReport(report: StoredReport): Promise<boolean> {
    const admission = readSealedReport(report.report);
    if (!admission.ok || admission.report.reportHash !== report.reportHash) return false;
    const result = await this.db.runAsync(
      `INSERT INTO report (report_id, schema_id, schema_version, report_hash, report_json, sealed_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (report_id) DO NOTHING`,
      report.reportId,
      report.schemaId,
      report.schemaVersion,
      report.reportHash,
      canonicalizeRestricted(report.report),
      report.sealedAt,
    );
    if (result.changes > 0) return true;
    const held = await this.db.getFirstAsync(
      'SELECT report_hash FROM report WHERE report_id = ?',
      report.reportId,
    );
    return held !== null && textColumn(held, 'report_hash') === report.reportHash;
  }

  async readReport(reportId: string): Promise<StoredReport | undefined> {
    const row = await this.db.getFirstAsync(
      `SELECT schema_id, schema_version, report_hash, report_json, sealed_at
         FROM report WHERE report_id = ?`,
      reportId,
    );
    if (row === null) return undefined;
    const admission = readSealedReport(parseRestrictedJson(textColumn(row, 'report_json')));
    if (!admission.ok) {
      throw new Error(`the stored report ${reportId} is not sealed: ${admission.refusal.detail}`);
    }
    const reportHash = textColumn(row, 'report_hash');
    if (admission.report.reportHash !== reportHash) {
      throw new Error(`the stored report ${reportId} does not match its recorded digest`);
    }
    return {
      reportId,
      schemaId: textColumn(row, 'schema_id'),
      schemaVersion: integerColumn(row, 'schema_version'),
      reportHash,
      report: admission.report,
      sealedAt: textColumn(row, 'sealed_at'),
    };
  }

  async enqueue(submission: SubmissionEnvelope): Promise<EnqueueOutcome> {
    const result = await this.db.runAsync(
      `INSERT INTO submission_queue (
         submission_id, schema_id, schema_version, artifact_sha256, report_id, report_hash,
         payload_json, status, queued_at, principal
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)
       ON CONFLICT (submission_id) DO NOTHING`,
      submission.submissionId,
      submission.schemaId,
      submission.schemaVersion,
      submission.artifactSha256,
      submission.reportId,
      submission.reportHash,
      canonicalizeRestricted(submission.payload),
      submission.queuedAt,
      submission.principal ?? null,
    );
    return result.changes > 0 ? 'queued' : 'existing';
  }

  async readSubmissions(): Promise<readonly StoredSubmission[]> {
    const rows = await this.db.getAllAsync(
      `SELECT submission_id, schema_id, schema_version, artifact_sha256,
              report_id, report_hash, payload_json, queued_at, principal,
              status, claimed_at, claimed_by, sent_at
         FROM submission_queue
        ORDER BY queued_at, submission_id`,
    );
    return rows.map((row): StoredSubmission => {
      const submission = this.envelopeOf(row);
      const status = textColumn(row, 'status');
      switch (status) {
        case 'queued':
          return { status: 'queued', submission };
        case 'claimed':
          return {
            status: 'claimed',
            submission,
            claimant: textColumn(row, 'claimed_by'),
            claimedAt: textColumn(row, 'claimed_at'),
          };
        case 'sent':
          return {
            status: 'sent',
            submission,
            sentAt: textColumn(row, 'sent_at'),
          };
        default:
          throw new Error(`unknown submission status ${status}`);
      }
    });
  }

  async claimNext(request: ClaimRequest): Promise<SubmissionClaim | undefined> {
    const row = await this.db.getFirstAsync(
      `UPDATE submission_queue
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
                report_id, report_hash, payload_json, queued_at, principal`,
      request.claimedAt,
      request.claimant,
      request.claimToken,
      request.claimToken,
    );
    if (row === null) return undefined;
    return {
      submission: this.envelopeOf(row),
      claimant: request.claimant,
      claimToken: request.claimToken,
      claimedAt: request.claimedAt,
    };
  }

  async markSent(claimToken: string, sentAt: string): Promise<boolean> {
    const result = await this.db.runAsync(
      `UPDATE submission_queue
          SET status = 'sent', sent_at = ?, claim_token = NULL
        WHERE claim_token = ? AND status = 'claimed'`,
      sentAt,
      claimToken,
    );
    return result.changes > 0;
  }

  async deleteSubmission(submissionId: string): Promise<boolean> {
    const result = await this.db.runAsync(
      'DELETE FROM submission_queue WHERE submission_id = ?',
      submissionId,
    );
    return result.changes > 0;
  }

  async requeue(claimToken: string): Promise<boolean> {
    const result = await this.db.runAsync(
      `UPDATE submission_queue
          SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
        WHERE claim_token = ? AND status = 'claimed'`,
      claimToken,
    );
    return result.changes > 0;
  }

  async reclaimStale(request: ReclaimStaleRequest): Promise<readonly string[]> {
    const rows =
      request.submissionId === undefined
        ? await this.db.getAllAsync(
            `UPDATE submission_queue
                SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
              WHERE status = 'claimed'
                AND claimed_at < ?
            RETURNING submission_id`,
            request.staleBefore,
          )
        : await this.db.getAllAsync(
            `UPDATE submission_queue
                SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
              WHERE submission_id = ?
                AND status = 'claimed'
                AND claimed_at < ?
            RETURNING submission_id`,
            request.submissionId,
            request.staleBefore,
          );
    return rows.map((row) => textColumn(row, 'submission_id')).sort(compareText);
  }

  private envelopeOf(row: DeviceSqliteRow): SubmissionEnvelope {
    const payload = parseRestrictedJson(textColumn(row, 'payload_json'));
    if (!isRecord(payload)) throw new Error('the stored submission payload is not an object');
    const principal = optionalTextColumn(row, 'principal');
    return {
      submissionId: textColumn(row, 'submission_id'),
      schemaId: textColumn(row, 'schema_id'),
      schemaVersion: integerColumn(row, 'schema_version'),
      artifactSha256: textColumn(row, 'artifact_sha256'),
      reportId: textColumn(row, 'report_id'),
      reportHash: textColumn(row, 'report_hash'),
      payload,
      queuedAt: textColumn(row, 'queued_at'),
      ...(principal === undefined ? {} : { principal }),
    };
  }
}

/**
 * Opens a database, applies its migrations, and hands back the store.
 *
 * A migration failure closes the handle this call opened before the error propagates: the caller
 * never receives the store, so nothing else can release it, and a persistent schema refusal would
 * otherwise leak one native connection per retry. A failure while closing is swallowed, because
 * the migration error is the one that explains why the cache did not open.
 */
export async function openMigratedStore(
  open: () => Promise<DeviceSqliteDatabase>,
): Promise<SqliteDeviceStore> {
  const store = new SqliteDeviceStore(await open());
  try {
    await store.migrate();
  } catch (error) {
    try {
      await store.close();
    } catch {
      // The migration failure is the cause to report; a failed close must not replace it.
    }
    throw error;
  }
  return store;
}

/** Opens the device database and applies its migrations. */
export async function openDeviceStore(fileName = 'axiom-offline.db'): Promise<SqliteDeviceStore> {
  const { openDatabaseAsync } = await import('expo-sqlite');
  return openMigratedStore(() => openDatabaseAsync(fileName));
}

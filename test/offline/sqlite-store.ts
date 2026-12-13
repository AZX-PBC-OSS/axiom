import { compileDataset } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  canonicalizeRestricted,
  parseRestrictedJson,
  readArtifact as readRuntimeArtifact,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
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
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';

/**
 * The Node proof's `OfflineStore`: a real SQLite file through `node:sqlite`, no new dependency.
 *
 * The class is a host implementation, not part of the package. It exists so the contract's two
 * concurrency statements are executed by a database rather than asserted in prose: `publish`
 * runs inside `BEGIN IMMEDIATE`, and `claimNext` is one conditional `UPDATE ... RETURNING`, so a
 * second connection can never claim the row the first one claimed.
 *
 * Documents are stored as canonical restricted JSON. That is deliberate: the digest the offline
 * gate matches is the digest of that text, so the bytes a host reads back are the bytes admission
 * verifies, and a row edited outside the store is caught at `readArtifact` rather than evaluated.
 */

/** The schema version this store writes. A future migration appends a version, never rewrites one. */
const SCHEMA_VERSION = 2;

/** The DDL for version 1, in one statement batch so a first open is atomic. */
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
 * Rows written under version 1 had no recorded principal; there is no honest value to backfill,
 * so the column remains `NULL` for pre-v2 rows. A host flushing a claimed row with absent
 * `principal` must refuse to adopt the ambient session.
 */
const MIGRATION_2 = `
  ALTER TABLE submission_queue ADD COLUMN principal TEXT;
`;

function textColumn(row: Readonly<Record<string, SQLOutputValue>>, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') throw new Error(`column ${column} is not text`);
  return value;
}

function optionalTextColumn(
  row: Readonly<Record<string, SQLOutputValue>>,
  column: string,
): string | undefined {
  const value = row[column];
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`column ${column} is not nullable text`);
  return value;
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function integerColumn(row: Readonly<Record<string, SQLOutputValue>>, column: string): number {
  const value = row[column];
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  throw new Error(`column ${column} is not an integer`);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRowKey(value: unknown): value is string | number {
  return typeof value === 'string' || typeof value === 'number';
}

function rowKeysOf(
  value: unknown,
): Readonly<Record<string, readonly (string | number)[]>> | undefined {
  if (!isRecord(value)) return undefined;
  const keys: Record<string, readonly (string | number)[]> = {};
  for (const [fieldId, entries] of Object.entries(value)) {
    if (!Array.isArray(entries) || !entries.every(isRowKey)) return undefined;
    keys[fieldId] = entries;
  }
  return keys;
}

function datasetKey(tableId: string, tableVersion: number): string {
  return `${tableId}\u0000${String(tableVersion)}`;
}

/** Maximum attempts for the one-time brand-new-file `DELETE -> WAL` header transition race. */
const WAL_INIT_MAX_ATTEMPTS = 8;

/**
 * Whether a SQLite failure is a transient lock refusal (`SQLITE_BUSY` / `database is locked`).
 *
 * Two connections opening a brand-new file at once can both run `PRAGMA journal_mode = WAL`, and
 * SQLite may detect the SHARED-to-EXCLUSIVE upgrade deadlock and answer `SQLITE_BUSY` immediately
 * instead of waiting on `busy_timeout`. Retrying the failed statement unwinds its lock so the
 * loser sees WAL already active, or waits for the winner's header write.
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

export class SqliteOfflineStore implements OfflineStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /**
   * Applies every pending migration. Idempotent, so reopening the same file is the normal path
   * and the restart test does not need a special case.
   */
  migrate(): void {
    this.db.exec('PRAGMA busy_timeout = 5000;');
    for (let attempt = 1; ; attempt += 1) {
      try {
        this.db.exec('PRAGMA journal_mode = WAL;');
        break;
      } catch (error) {
        if (!isSqliteBusyError(error) || attempt >= WAL_INIT_MAX_ATTEMPTS) throw error;
      }
    }
    this.db.exec('PRAGMA synchronous = FULL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const row = this.db.prepare('PRAGMA user_version').get();
      const version = row === undefined ? 0 : integerColumn(row, 'user_version');
      if (version > SCHEMA_VERSION) {
        throw new Error(`the database is at schema ${String(version)}, newer than this build`);
      }
      if (version < 1) {
        this.db.exec(`${MIGRATION_1}PRAGMA user_version = 1;`);
      }
      if (version < 2) {
        this.db.exec(`${MIGRATION_2}PRAGMA user_version = 2;`);
      }
      this.db.exec('COMMIT;');
    } catch (error) {
      try {
        if (this.db.isTransaction) this.db.exec('ROLLBACK;');
      } catch {
        // SQLite may already have rolled back automatically on the failing statement.
      }
      throw error;
    }
  }

  async readArtifact(pin: ArtifactPin): Promise<StoredArtifact | undefined> {
    const row = this.db
      .prepare(
        `SELECT document FROM artifact
          WHERE artifact_id = ? AND artifact_version = ? AND sha256 = ?`,
      )
      .get(pin.artifactId, pin.artifactVersion, pin.sha256);
    if (row === undefined) return undefined;
    const document = this.documentOf(textColumn(row, 'document'), pin.sha256, 'artifact');
    return {
      artifactId: pin.artifactId,
      artifactVersion: pin.artifactVersion,
      sha256: pin.sha256,
      document,
    };
  }

  async readDatasets(pins: readonly DatasetPin[]): Promise<readonly StoredDataset[]> {
    const statement = this.db.prepare(
      `SELECT document FROM dataset
        WHERE table_id = ? AND table_version = ? AND sha256 = ?`,
    );
    const found: StoredDataset[] = [];
    for (const pin of pins) {
      const row = statement.get(pin.tableId, pin.tableVersion, pin.sha256);
      if (row === undefined) continue;
      const text = textColumn(row, 'document');
      const compiled = compileDataset({ format: 'json', text });
      if (!compiled.ok) {
        throw new Error(
          `the stored dataset ${pin.tableId} v${String(pin.tableVersion)} is not one`,
        );
      }
      if (compiled.dataset.declaration.sha256 !== pin.sha256) {
        throw new Error(
          `the stored dataset ${pin.tableId} v${String(pin.tableVersion)} does not hash to its digest`,
        );
      }
      found.push({
        tableId: pin.tableId,
        tableVersion: pin.tableVersion,
        sha256: pin.sha256,
        document: compiled.dataset.document,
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
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const refusal = this.publishRefusal(request, actual);
      if (refusal !== undefined) {
        this.db.exec('ROLLBACK');
        return refusal;
      }
      const document = canonicalizeRestricted(request.artifact);
      this.db
        .prepare(
          `INSERT INTO artifact (artifact_id, artifact_version, sha256, document)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (artifact_id, artifact_version) DO NOTHING`,
        )
        .run(request.artifact.schemaId, request.artifact.schemaVersion, actual, document);
      const datasets: StoredDataset[] = [];
      const insertDataset = this.db.prepare(
        `INSERT INTO dataset (table_id, table_version, sha256, document)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (table_id, table_version) DO NOTHING`,
      );
      for (const document of request.datasets ?? []) {
        const digest = canonicalHash(document);
        insertDataset.run(
          document.tableId,
          document.tableVersion,
          digest,
          canonicalizeRestricted(document),
        );
        datasets.push({
          tableId: document.tableId,
          tableVersion: document.tableVersion,
          sha256: digest,
          document,
        });
      }
      this.db.exec('COMMIT');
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
    } catch (error) {
      try {
        if (this.db.isTransaction) this.db.exec('ROLLBACK');
      } catch {
        // SQLite may already have rolled back automatically on the failing statement.
      }
      throw error;
    }
  }

  /** The checks `publish` makes inside its transaction; `undefined` means the write may proceed. */
  private publishRefusal(request: PublishRequest, actual: string): PublishResult | undefined {
    const heldArtifact = this.db
      .prepare('SELECT sha256 FROM artifact WHERE artifact_id = ? AND artifact_version = ?')
      .get(request.artifact.schemaId, request.artifact.schemaVersion);
    if (heldArtifact !== undefined) {
      const held = textColumn(heldArtifact, 'sha256');
      if (held !== actual) {
        return {
          kind: 'refused',
          reason: 'artifact_conflict',
          artifactId: request.artifact.schemaId,
          artifactVersion: request.artifact.schemaVersion,
          held,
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
    const selectDataset = this.db.prepare(
      'SELECT sha256 FROM dataset WHERE table_id = ? AND table_version = ?',
    );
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
      const held = selectDataset.get(document.tableId, document.tableVersion);
      if (held !== undefined) {
        const stored = textColumn(held, 'sha256');
        if (stored !== digest) {
          conflicts.push({
            tableId: document.tableId,
            tableVersion: document.tableVersion,
            expected: stored,
            actual: digest,
          });
        }
      }
    }
    if (unpinned.length > 0)
      return { kind: 'refused', reason: 'dataset_unpinned', tables: unpinned };
    if (mismatched.length > 0) {
      return { kind: 'refused', reason: 'dataset_digest_mismatch', tables: mismatched };
    }
    if (conflicts.length > 0)
      return { kind: 'refused', reason: 'dataset_conflict', tables: conflicts };
    return undefined;
  }

  async saveDraft(draft: StoredDraft): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO draft (draft_id, schema_id, schema_version, values_json, row_keys_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (draft_id) DO UPDATE SET
           schema_id = excluded.schema_id,
           schema_version = excluded.schema_version,
           values_json = excluded.values_json,
           row_keys_json = excluded.row_keys_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        draft.draftId,
        draft.schemaId,
        draft.schemaVersion,
        canonicalizeRestricted(draft.values),
        canonicalizeRestricted(draft.rowKeys),
        draft.updatedAt,
      );
  }

  async readDraft(draftId: string): Promise<StoredDraft | undefined> {
    const row = this.db
      .prepare(
        `SELECT schema_id, schema_version, values_json, row_keys_json, updated_at
           FROM draft WHERE draft_id = ?`,
      )
      .get(draftId);
    if (row === undefined) return undefined;
    const values = parseRestrictedJson(textColumn(row, 'values_json'));
    const rowKeys = rowKeysOf(parseRestrictedJson(textColumn(row, 'row_keys_json')));
    if (!isRecord(values) || rowKeys === undefined) {
      throw new Error(`the stored draft ${draftId} is not one this build can read`);
    }
    return {
      draftId,
      schemaId: textColumn(row, 'schema_id'),
      schemaVersion: integerColumn(row, 'schema_version'),
      values,
      rowKeys,
      updatedAt: textColumn(row, 'updated_at'),
    };
  }

  async deleteDraft(draftId: string): Promise<boolean> {
    return this.db.prepare('DELETE FROM draft WHERE draft_id = ?').run(draftId).changes > 0;
  }

  async saveReport(report: StoredReport): Promise<boolean> {
    const admission = readSealedReport(report.report);
    if (!admission.ok || admission.report.reportHash !== report.reportHash) return false;
    const result = this.db
      .prepare(
        `INSERT INTO report (report_id, schema_id, schema_version, report_hash, report_json, sealed_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (report_id) DO NOTHING`,
      )
      .run(
        report.reportId,
        report.schemaId,
        report.schemaVersion,
        report.reportHash,
        canonicalizeRestricted(report.report),
        report.sealedAt,
      );
    if (result.changes > 0) return true;
    const held = this.db
      .prepare('SELECT report_hash FROM report WHERE report_id = ?')
      .get(report.reportId);
    return held !== undefined && textColumn(held, 'report_hash') === report.reportHash;
  }

  async readReport(reportId: string): Promise<StoredReport | undefined> {
    const row = this.db
      .prepare(
        `SELECT schema_id, schema_version, report_hash, report_json, sealed_at
           FROM report WHERE report_id = ?`,
      )
      .get(reportId);
    if (row === undefined) return undefined;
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
    const result = this.db
      .prepare(
        `INSERT INTO submission_queue (
           submission_id, schema_id, schema_version, artifact_sha256, report_id, report_hash,
           payload_json, status, queued_at, principal
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)
         ON CONFLICT (submission_id) DO NOTHING`,
      )
      .run(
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
    const rows = this.db
      .prepare(
        `SELECT submission_id, schema_id, schema_version, artifact_sha256,
                report_id, report_hash, payload_json, queued_at, principal,
                status, claimed_at, claimed_by, sent_at
           FROM submission_queue
          ORDER BY queued_at, submission_id`,
      )
      .all();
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
    // One conditional update: the row this statement returns is the row this caller owns. Two
    // connections racing here are serialised by SQLite's write lock, so the second statement's
    // subselect sees `status = 'claimed'` and returns no row. The `NOT EXISTS` guard ensures an
    // already-active claim token answers `undefined` rather than raising a UNIQUE constraint error.
    const row = this.db
      .prepare(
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
      )
      .get(request.claimedAt, request.claimant, request.claimToken, request.claimToken);
    if (row === undefined) return undefined;
    return {
      submission: this.envelopeOf(row),
      claimant: request.claimant,
      claimToken: request.claimToken,
      claimedAt: request.claimedAt,
    };
  }

  async markSent(claimToken: string, sentAt: string): Promise<boolean> {
    const result = this.db
      .prepare(
        `UPDATE submission_queue
            SET status = 'sent', sent_at = ?, claim_token = NULL
          WHERE claim_token = ? AND status = 'claimed'`,
      )
      .run(sentAt, claimToken);
    return result.changes > 0;
  }

  async deleteSubmission(submissionId: string): Promise<boolean> {
    const result = this.db
      .prepare('DELETE FROM submission_queue WHERE submission_id = ?')
      .run(submissionId);
    return result.changes > 0;
  }

  async requeue(claimToken: string): Promise<boolean> {
    const result = this.db
      .prepare(
        `UPDATE submission_queue
            SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
          WHERE claim_token = ? AND status = 'claimed'`,
      )
      .run(claimToken);
    return result.changes > 0;
  }

  async reclaimStale(request: ReclaimStaleRequest): Promise<readonly string[]> {
    const rows =
      request.submissionId === undefined
        ? this.db
            .prepare(
              `UPDATE submission_queue
                  SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
                WHERE status = 'claimed'
                  AND claimed_at < ?
              RETURNING submission_id`,
            )
            .all(request.staleBefore)
        : this.db
            .prepare(
              `UPDATE submission_queue
                  SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
                WHERE submission_id = ?
                  AND status = 'claimed'
                  AND claimed_at < ?
              RETURNING submission_id`,
            )
            .all(request.submissionId, request.staleBefore);
    return rows.map((row) => textColumn(row, 'submission_id')).sort(compareText);
  }

  private envelopeOf(row: Readonly<Record<string, SQLOutputValue>>): SubmissionEnvelope {
    const principal = optionalTextColumn(row, 'principal');
    return {
      submissionId: textColumn(row, 'submission_id'),
      schemaId: textColumn(row, 'schema_id'),
      schemaVersion: integerColumn(row, 'schema_version'),
      artifactSha256: textColumn(row, 'artifact_sha256'),
      reportId: textColumn(row, 'report_id'),
      reportHash: textColumn(row, 'report_hash'),
      payload: this.payloadOf(textColumn(row, 'payload_json')),
      queuedAt: textColumn(row, 'queued_at'),
      ...(principal === undefined ? {} : { principal }),
    };
  }

  /** A stored artifact document, `readArtifact`'s one boundary. */
  private documentOf(text: string, expected: string, label: string): CompiledSchema {
    const parsed = parseRestrictedJson(text);
    const admission = readRuntimeArtifact(parsed);
    if (!admission.ok) {
      throw new Error(`the stored ${label} is not readable: ${admission.refusal.detail}`);
    }
    if (canonicalHash(admission.artifact) !== expected) {
      throw new Error(`the stored ${label} does not hash to its digest`);
    }
    return admission.artifact;
  }

  private payloadOf(text: string): Readonly<Record<string, unknown>> {
    const parsed = parseRestrictedJson(text);
    if (!isRecord(parsed)) throw new Error('the stored submission payload is not an object');
    return parsed;
  }
}

import { canonicalHash, canonicalizeRestricted, parseRestrictedJson } from '../canonical/jcs.js';
import { parseLookupTableDocument } from '../lookup/document.js';
import type { DatasetDigestMismatch } from '../lookup/digest.js';
import { isRecord } from '../model/guards.js';
import type { CompiledSchema } from '../model/schema.js';
import type { LookupTableDocument } from '../model/types.js';
import { readArtifact as readCompiledArtifact } from '../model/wire.js';
import { UnreadableDraftError, readSealedReport } from '../offline/index.js';
import type {
  ArtifactPin,
  ClaimRequest,
  ClosableOfflineStore,
  DatasetPin,
  EnqueueOutcome,
  PublishRefusal,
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
  UnpinnedDataset,
} from '../offline/index.js';
import type { SqliteConnection, SqliteDatabase, SqliteRow } from './drivers.js';
import { BUSY_TIMEOUT_MS, MIGRATION_1, MIGRATION_2, SCHEMA_VERSION } from './schema.js';

/**
 * The portable `OfflineStore` over SQLite.
 *
 * The schema and the two transactions are the ones `docs/integration/offline-sql.md` states, so a
 * row a Node service wrote is a row a device reads and the reverse. Documents are stored as
 * canonical restricted JSON, which is the text the pinned digest covers: the bytes a host reads
 * back are the bytes admission verifies, and a row edited outside the store is caught at
 * `readArtifact` rather than evaluated.
 *
 * The store reads no clock, fetches nothing and chooses no sync policy. Every timestamp and claim
 * token is supplied by the host, every expected failure is a value, and the two operations with
 * concurrency in their statement (`publish`, `claimNext`) are one transaction each.
 */

/** An offline store holding one SQLite connection. */
export type SqliteOfflineStore = ClosableOfflineStore;

/** Maximum attempts for the one-time brand-new-file `DELETE -> WAL` header transition race. */
const WAL_INIT_MAX_ATTEMPTS = 8;

/**
 * Whether a SQLite failure is a transient lock refusal (`SQLITE_BUSY` / `database is locked`).
 *
 * When two connections open a brand-new file at once and both run `PRAGMA journal_mode = WAL`,
 * SQLite can detect a SHARED-to-EXCLUSIVE upgrade deadlock and return `SQLITE_BUSY` immediately
 * without waiting on `busy_timeout`. Retrying after the failed statement unwinds its lock lets
 * SQLite's native `busy_timeout` wait for the winner's header write, or see that WAL is active.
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

/**
 * States the connection settings the store needs on the connection it was handed.
 *
 * The WAL header is written once per file and races with a second process opening the same new
 * file, so that statement alone is retried while SQLite reports itself busy.
 */
async function configureConnection(connection: SqliteConnection): Promise<void> {
  await connection.exec(`PRAGMA busy_timeout = ${String(BUSY_TIMEOUT_MS)};`);
  for (let attempt = 1; ; attempt += 1) {
    try {
      await connection.exec('PRAGMA journal_mode = WAL;');
      break;
    } catch (error) {
      if (!isSqliteBusyError(error) || attempt >= WAL_INIT_MAX_ATTEMPTS) throw error;
    }
  }
  await connection.exec('PRAGMA synchronous = FULL;');
  await connection.exec('PRAGMA foreign_keys = ON;');
}

/**
 * Applies every pending migration in one write transaction, so a first open is all of its tables
 * or none of them.
 *
 * A database newer than this build is refused rather than opened: a later release may have added a
 * column this one would silently ignore, which is a wrong answer rather than a diagnosable
 * refusal.
 */
async function migrate(database: SqliteDatabase): Promise<void> {
  await database.transaction(async (connection) => {
    const row = await connection.get('PRAGMA user_version');
    const version = row === undefined ? 0 : integerColumn(row, 'user_version');
    if (version > SCHEMA_VERSION) {
      throw new Error(`the database is at schema ${String(version)}, newer than this build`);
    }
    if (version < 1) {
      await connection.exec(MIGRATION_1);
      await connection.exec('PRAGMA user_version = 1;');
    }
    if (version < 2) {
      await connection.exec(MIGRATION_2);
      await connection.exec('PRAGMA user_version = 2;');
    }
  });
}

/**
 * Opens the offline store over an already-opened SQLite database.
 *
 * The database is configured and migrated before the store is returned, and a failure while doing
 * either closes the handle this call was given: the caller never receives a store, so nothing else
 * can release it, and a persistent schema refusal would otherwise leak one connection per retry. A
 * failure while closing is discarded, because the setup failure is the one that explains why the
 * cache did not open.
 */
export async function createSqliteOfflineStore(
  database: SqliteDatabase,
): Promise<SqliteOfflineStore> {
  try {
    await configureConnection(database);
    await migrate(database);
  } catch (error) {
    try {
      await database.close();
    } catch {
      // The setup failure is the cause to report; a failed close must not replace it.
    }
    throw error;
  }
  return new SqliteStore(database);
}

/** The text a stored column holds, or a refusal that names the column. */
function textColumn(row: SqliteRow, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') throw new Error(`column ${column} is not text`);
  return value;
}

/** The text a nullable stored column holds, `undefined` for `NULL`. */
function optionalTextColumn(row: SqliteRow, column: string): string | undefined {
  const value = row[column];
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`column ${column} is not nullable text`);
  return value;
}

/** The integer a stored column holds, whether the driver reported it as a `number` or `bigint`. */
function integerColumn(row: SqliteRow, column: string): number {
  const value = row[column];
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  throw new Error(`column ${column} is not an integer`);
}

/** The key one dataset version is filed under. */
function datasetKey(tableId: string, tableVersion: number): string {
  return `${tableId}\u0000${String(tableVersion)}`;
}

/** One supplied dataset with the digest and text computed before the write lock is taken. */
interface OfferedDataset {
  readonly document: LookupTableDocument;
  readonly sha256: string;
  readonly text: string;
}

/** Lexicographic code-unit ordering, matching SQLite's default BINARY collation for this text. */
function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** A stored artifact document, read back through the runtime's artifact reader. */
function artifactDocumentOf(text: string, expected: string): CompiledSchema {
  const admission = readCompiledArtifact(parseRestrictedJson(text));
  if (!admission.ok) {
    throw new Error(`the stored artifact is not readable: ${admission.refusal.detail}`);
  }
  if (canonicalHash(admission.artifact) !== expected) {
    throw new Error('the stored artifact does not hash to its recorded digest');
  }
  return admission.artifact;
}

/**
 * A stored table document, read back through the dataset reader.
 *
 * The reader is the same one a host uses on table text it received, and the digest check is what
 * the artifact pinned, so a dataset row edited outside the store is refused here rather than
 * handed to admission as if it were the pinned bytes.
 */
function datasetDocumentOf(text: string, pin: DatasetPin): LookupTableDocument {
  const parsed = parseLookupTableDocument(text);
  if (!parsed.ok) {
    throw new Error(
      `the stored dataset ${pin.tableId} v${String(pin.tableVersion)} is not one this build can read: ${parsed.reason}`,
    );
  }
  if (canonicalHash(parsed.document) !== pin.sha256) {
    throw new Error(
      `the stored dataset ${pin.tableId} v${String(pin.tableVersion)} does not hash to its recorded digest`,
    );
  }
  return parsed.document;
}

/** The row keys a stored draft holds, or `undefined` when the value is not that shape. */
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

/** The answer one publication's checks reached inside the write transaction. */
async function publishRefusal(
  connection: SqliteConnection,
  artifact: CompiledSchema,
  offered: readonly OfferedDataset[],
  actual: string,
): Promise<PublishRefusal | undefined> {
  const heldArtifact = await connection.get(
    'SELECT sha256 FROM artifact WHERE artifact_id = ? AND artifact_version = ?',
    artifact.schemaId,
    artifact.schemaVersion,
  );
  if (heldArtifact !== undefined) {
    const held = textColumn(heldArtifact, 'sha256');
    if (held !== actual) {
      return {
        kind: 'refused',
        reason: 'artifact_conflict',
        artifactId: artifact.schemaId,
        artifactVersion: artifact.schemaVersion,
        held,
        offered: actual,
      };
    }
  }
  const pins = new Map<string, string>();
  for (const ref of artifact.datasets ?? []) {
    pins.set(datasetKey(ref.tableId, ref.tableVersion), ref.sha256);
  }
  const unpinned: UnpinnedDataset[] = [];
  const mismatched: DatasetDigestMismatch[] = [];
  const conflicts: DatasetDigestMismatch[] = [];
  for (const document of offered) {
    const pin = pins.get(datasetKey(document.document.tableId, document.document.tableVersion));
    if (pin === undefined) {
      unpinned.push({
        tableId: document.document.tableId,
        tableVersion: document.document.tableVersion,
      });
      continue;
    }
    if (pin !== document.sha256) {
      mismatched.push({
        tableId: document.document.tableId,
        tableVersion: document.document.tableVersion,
        expected: pin,
        actual: document.sha256,
      });
      continue;
    }
    const heldDataset = await connection.get(
      'SELECT sha256 FROM dataset WHERE table_id = ? AND table_version = ?',
      document.document.tableId,
      document.document.tableVersion,
    );
    if (heldDataset !== undefined) {
      const stored = textColumn(heldDataset, 'sha256');
      if (stored !== document.sha256) {
        conflicts.push({
          tableId: document.document.tableId,
          tableVersion: document.document.tableVersion,
          expected: stored,
          actual: document.sha256,
        });
      }
    }
  }
  if (unpinned.length > 0) return { kind: 'refused', reason: 'dataset_unpinned', tables: unpinned };
  if (mismatched.length > 0) {
    return { kind: 'refused', reason: 'dataset_digest_mismatch', tables: mismatched };
  }
  if (conflicts.length > 0) {
    return { kind: 'refused', reason: 'dataset_conflict', tables: conflicts };
  }
  return undefined;
}

/** The store over one configured, migrated connection. */
class SqliteStore implements SqliteOfflineStore {
  private readonly database: SqliteDatabase;
  private closed = false;

  constructor(database: SqliteDatabase) {
    this.database = database;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    // The flag follows the release: a close the medium refused stays retryable instead of being
    // reported once and then answered as though it had succeeded.
    await this.database.close();
    this.closed = true;
  }

  async readArtifact(pin: ArtifactPin): Promise<StoredArtifact | undefined> {
    const row = await this.database.get(
      `SELECT document FROM artifact
        WHERE artifact_id = ? AND artifact_version = ? AND sha256 = ?`,
      pin.artifactId,
      pin.artifactVersion,
      pin.sha256,
    );
    if (row === undefined) return undefined;
    return {
      artifactId: pin.artifactId,
      artifactVersion: pin.artifactVersion,
      sha256: pin.sha256,
      document: artifactDocumentOf(textColumn(row, 'document'), pin.sha256),
    };
  }

  async readDatasets(pins: readonly DatasetPin[]): Promise<readonly StoredDataset[]> {
    const found: StoredDataset[] = [];
    for (const pin of pins) {
      const row = await this.database.get(
        `SELECT document FROM dataset
          WHERE table_id = ? AND table_version = ? AND sha256 = ?`,
        pin.tableId,
        pin.tableVersion,
        pin.sha256,
      );
      if (row === undefined) continue;
      found.push({
        tableId: pin.tableId,
        tableVersion: pin.tableVersion,
        sha256: pin.sha256,
        document: datasetDocumentOf(textColumn(row, 'document'), pin),
      });
    }
    return found;
  }

  async publish(request: PublishRequest): Promise<PublishResult> {
    // The digests and the stored text are computed before the write lock: they are pure work over
    // the caller's documents, and holding the lock for them would lengthen every other writer's
    // wait for no gain.
    const actual = canonicalHash(request.artifact);
    if (actual !== request.expectedSha256) {
      return {
        kind: 'refused',
        reason: 'artifact_digest_mismatch',
        expected: request.expectedSha256,
        actual,
      };
    }
    const offered: readonly OfferedDataset[] = (request.datasets ?? []).map((document) => ({
      document,
      sha256: canonicalHash(document),
      text: canonicalizeRestricted(document),
    }));
    const artifactText = canonicalizeRestricted(request.artifact);
    return this.database.transaction(async (connection) => {
      const refusal = await publishRefusal(connection, request.artifact, offered, actual);
      if (refusal !== undefined) return refusal;
      await connection.run(
        `INSERT INTO artifact (artifact_id, artifact_version, sha256, document)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (artifact_id, artifact_version) DO NOTHING`,
        request.artifact.schemaId,
        request.artifact.schemaVersion,
        actual,
        artifactText,
      );
      for (const dataset of offered) {
        await connection.run(
          `INSERT INTO dataset (table_id, table_version, sha256, document)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (table_id, table_version) DO NOTHING`,
          dataset.document.tableId,
          dataset.document.tableVersion,
          dataset.sha256,
          dataset.text,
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
        datasets: offered.map(
          (dataset): StoredDataset => ({
            tableId: dataset.document.tableId,
            tableVersion: dataset.document.tableVersion,
            sha256: dataset.sha256,
            document: dataset.document,
          }),
        ),
      };
    });
  }

  async saveDraft(draft: StoredDraft): Promise<void> {
    await this.database.run(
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
    const row = await this.database.get(
      `SELECT schema_id, schema_version, values_json, row_keys_json, updated_at
         FROM draft WHERE draft_id = ?`,
      draftId,
    );
    if (row === undefined) return undefined;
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
    const result = await this.database.run('DELETE FROM draft WHERE draft_id = ?', draftId);
    return result.changes > 0;
  }

  async saveReport(report: StoredReport): Promise<boolean> {
    const admission = readSealedReport(report.report);
    if (!admission.ok || admission.report.reportHash !== report.reportHash) return false;
    const result = await this.database.run(
      `INSERT INTO report (report_id, schema_id, schema_version, report_hash, report_json, sealed_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (report_id) DO NOTHING`,
      report.reportId,
      report.schemaId,
      report.schemaVersion,
      report.reportHash,
      canonicalizeRestricted(admission.report),
      report.sealedAt,
    );
    if (result.changes > 0) return true;
    const held = await this.database.get(
      'SELECT report_hash FROM report WHERE report_id = ?',
      report.reportId,
    );
    return held !== undefined && textColumn(held, 'report_hash') === report.reportHash;
  }

  async readReport(reportId: string): Promise<StoredReport | undefined> {
    const row = await this.database.get(
      `SELECT schema_id, schema_version, report_hash, report_json, sealed_at
         FROM report WHERE report_id = ?`,
      reportId,
    );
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
    const result = await this.database.run(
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
      // A submission queued before the envelope carried an authority has no principal to record,
      // and the driver binds that absent member as `NULL` rather than inventing one.
      submission.principal,
    );
    return result.changes > 0 ? 'queued' : 'existing';
  }

  async readSubmissions(): Promise<readonly StoredSubmission[]> {
    const rows = await this.database.all(
      `SELECT submission_id, schema_id, schema_version, artifact_sha256,
              report_id, report_hash, payload_json, queued_at, principal,
              status, claimed_at, claimed_by, sent_at
         FROM submission_queue
        ORDER BY queued_at, submission_id`,
    );
    return rows.map((row): StoredSubmission => {
      const submission = envelopeOf(row);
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
    // subselect sees `status = 'claimed'` and returns no row. The `NOT EXISTS` guard answers
    // `undefined` for an already-active token rather than raising a UNIQUE constraint error, while
    // `claim_token TEXT UNIQUE` remains the schema invariant behind it.
    const row = await this.database.get(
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
    if (row === undefined) return undefined;
    return {
      submission: envelopeOf(row),
      claimant: request.claimant,
      claimToken: request.claimToken,
      claimedAt: request.claimedAt,
    };
  }

  async markSent(claimToken: string, sentAt: string): Promise<boolean> {
    const result = await this.database.run(
      `UPDATE submission_queue
          SET status = 'sent', sent_at = ?, claim_token = NULL
        WHERE claim_token = ? AND status = 'claimed'`,
      sentAt,
      claimToken,
    );
    return result.changes > 0;
  }

  async deleteSubmission(submissionId: string): Promise<boolean> {
    const result = await this.database.run(
      'DELETE FROM submission_queue WHERE submission_id = ?',
      submissionId,
    );
    return result.changes > 0;
  }

  async requeue(claimToken: string): Promise<boolean> {
    const result = await this.database.run(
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
        ? await this.database.all(
            `UPDATE submission_queue
                SET status = 'queued', claimed_at = NULL, claimed_by = NULL, claim_token = NULL
              WHERE status = 'claimed'
                AND claimed_at < ?
            RETURNING submission_id`,
            request.staleBefore,
          )
        : await this.database.all(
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
}

/** One queued row as the envelope the store contract states. */
function envelopeOf(row: SqliteRow): SubmissionEnvelope {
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

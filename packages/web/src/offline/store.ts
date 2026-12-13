import {
  assertNever,
  canonicalHash,
  canonicalizeRestricted,
  isRecord,
  parseLookupTableDocument,
  parseRestrictedJson,
  readArtifact as readCompiledArtifact,
} from '@azx-pbc/axiom-runtime';
import { UnreadableDraftError, readSealedReport } from '@azx-pbc/axiom-runtime/cache';
import type {
  ArtifactPin,
  ClaimRequest,
  ClosableOfflineStore,
  DatasetDigestMismatch,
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
  SubmissionStatus,
  UnpinnedDataset,
} from '@azx-pbc/axiom-runtime/cache';
import type { CompiledSchema, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import {
  ARTIFACT_STORE,
  DATASET_STORE,
  DRAFT_STORE,
  REPORT_STORE,
  SUBMISSION_STORE,
} from './schema.js';
import { chain, cursorValues, forEach, request, runTransaction, succeeded } from './transaction.js';
import type { Step } from './transaction.js';

/**
 * The portable `OfflineStore` over a browser's IndexedDB.
 *
 * The schema and the transaction model are `docs/integration/offline-indexeddb.md`; the semantic
 * contract is `@azx-pbc/axiom-runtime/cache`, and `test/offline/offline-store-conformance.ts` is
 * that contract executable. Documents are stored as the canonical restricted JSON text the pinned
 * digest covers, so a row edited outside this store is caught at the read that serves it rather
 * than evaluated as though it were the pinned bytes.
 *
 * Two operations carry the contract's concurrency: `publish` writes an artifact and its datasets
 * in one read-write transaction, and `claimNext` reads and claims in one. IndexedDB serialises
 * read-write transactions that share a store scope, so two tabs racing for the next queued
 * submission cannot both observe the same claim.
 */

/** The row one artifact version is filed under, keyed by `(artifactId, artifactVersion)`. */
interface ArtifactRow {
  readonly artifactId: string;
  readonly artifactVersion: number;
  readonly sha256: string;
  readonly document: string;
}

/** The row one dataset version is filed under, keyed by `(tableId, tableVersion)`. */
interface DatasetRow {
  readonly tableId: string;
  readonly tableVersion: number;
  readonly sha256: string;
  readonly document: string;
}

/** One draft, with its values and row keys kept as the canonical text they were written as. */
interface DraftRow {
  readonly draftId: string;
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly valuesJson: string;
  readonly rowKeysJson: string;
  readonly updatedAt: string;
}

/** One sealed report, with its body kept as the canonical text the seal covers. */
interface ReportRow {
  readonly reportId: string;
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly reportHash: string;
  readonly reportJson: string;
  readonly sealedAt: string;
}

/**
 * One queue row.
 *
 * Every field that describes a claim, a send or a principal is absent rather than `undefined`
 * when the row does not hold it: the sparse indexes read the key path, and a property present
 * with `undefined` is not a key IndexedDB will index.
 */
interface SubmissionRow {
  readonly submissionId: string;
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly artifactSha256: string;
  readonly reportId: string;
  readonly reportHash: string;
  readonly payloadJson: string;
  readonly status: SubmissionStatus;
  readonly queuedAt: string;
  readonly principal?: string;
  readonly claimedAt?: string;
  readonly claimedBy?: string;
  readonly claimToken?: string;
  readonly sentAt?: string;
}

/** A dataset whose digest and canonical text were computed before the write transaction opened. */
interface OfferedDataset {
  readonly document: LookupTableDocument;
  readonly sha256: string;
  readonly text: string;
}

/** The statuses in the order `by_pending` stores them, for seeking to the queued prefix. */
const STATUS_RANK: Readonly<Record<SubmissionStatus, number>> = {
  claimed: 0,
  queued: 1,
  sent: 2,
};

/** The key one dataset version is filed under. */
function datasetKey(tableId: string, tableVersion: number): string {
  return `${tableId}\u0000${String(tableVersion)}`;
}

/** Lexicographic code-unit ordering, matching the contract's `(queuedAt, submissionId)` order. */
function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** The text one stored member holds, or a refusal that names the member. */
function textMember(row: Readonly<Record<string, unknown>>, member: string): string {
  const value = row[member];
  if (typeof value !== 'string') throw new Error(`the stored ${member} is not text`);
  return value;
}

/** The integer one stored member holds. */
function integerMember(row: Readonly<Record<string, unknown>>, member: string): number {
  const value = row[member];
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(`the stored ${member} is not an integer`);
  }
  return value;
}

/** The optional text one stored member holds, absent for a row that did not record it. */
function optionalTextMember(
  row: Readonly<Record<string, unknown>>,
  member: string,
): string | undefined {
  const value = row[member];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`the stored ${member} is not text`);
  return value;
}

/** One stored artifact row. */
function artifactRowOf(value: unknown): ArtifactRow {
  if (!isRecord(value)) throw new Error('the stored artifact row is not an object');
  return {
    artifactId: textMember(value, 'artifactId'),
    artifactVersion: integerMember(value, 'artifactVersion'),
    sha256: textMember(value, 'sha256'),
    document: textMember(value, 'document'),
  };
}

/** One stored dataset row. */
function datasetRowOf(value: unknown): DatasetRow {
  if (!isRecord(value)) throw new Error('the stored dataset row is not an object');
  return {
    tableId: textMember(value, 'tableId'),
    tableVersion: integerMember(value, 'tableVersion'),
    sha256: textMember(value, 'sha256'),
    document: textMember(value, 'document'),
  };
}

/** The row keys one stored draft holds, or `undefined` when the value is not that shape. */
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

/** One stored draft row. */
function draftRowOf(value: unknown): DraftRow {
  if (!isRecord(value)) throw new Error('the stored draft row is not an object');
  return {
    draftId: textMember(value, 'draftId'),
    schemaId: textMember(value, 'schemaId'),
    schemaVersion: integerMember(value, 'schemaVersion'),
    valuesJson: textMember(value, 'valuesJson'),
    rowKeysJson: textMember(value, 'rowKeysJson'),
    updatedAt: textMember(value, 'updatedAt'),
  };
}

/** One stored report row. */
function reportRowOf(value: unknown): ReportRow {
  if (!isRecord(value)) throw new Error('the stored report row is not an object');
  return {
    reportId: textMember(value, 'reportId'),
    schemaId: textMember(value, 'schemaId'),
    schemaVersion: integerMember(value, 'schemaVersion'),
    reportHash: textMember(value, 'reportHash'),
    reportJson: textMember(value, 'reportJson'),
    sealedAt: textMember(value, 'sealedAt'),
  };
}

/** One stored queue row and the status it states. */
function submissionRowOf(value: unknown): SubmissionRow {
  if (!isRecord(value)) throw new Error('the stored submission row is not an object');
  const status = value['status'];
  if (status !== 'queued' && status !== 'claimed' && status !== 'sent') {
    throw new Error('the stored submission row states no known status');
  }
  const principal = optionalTextMember(value, 'principal');
  const claimedAt = optionalTextMember(value, 'claimedAt');
  const claimedBy = optionalTextMember(value, 'claimedBy');
  const claimToken = optionalTextMember(value, 'claimToken');
  const sentAt = optionalTextMember(value, 'sentAt');
  return {
    submissionId: textMember(value, 'submissionId'),
    schemaId: textMember(value, 'schemaId'),
    schemaVersion: integerMember(value, 'schemaVersion'),
    artifactSha256: textMember(value, 'artifactSha256'),
    reportId: textMember(value, 'reportId'),
    reportHash: textMember(value, 'reportHash'),
    payloadJson: textMember(value, 'payloadJson'),
    status,
    queuedAt: textMember(value, 'queuedAt'),
    ...(principal === undefined ? {} : { principal }),
    ...(claimedAt === undefined ? {} : { claimedAt }),
    ...(claimedBy === undefined ? {} : { claimedBy }),
    ...(claimToken === undefined ? {} : { claimToken }),
    ...(sentAt === undefined ? {} : { sentAt }),
  };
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
 * A stored table document, read back through the runtime's dataset reader.
 *
 * The reader is the same one a host uses on table text it received, and the compared digest is
 * the one the artifact pinned, so a dataset row edited outside the store is refused here rather
 * than handed to admission as though it were the pinned bytes.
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

/** The fields every queue row carries whatever its status. */
function envelopeFields(
  row: SubmissionRow,
): Omit<SubmissionRow, 'status' | 'claimedAt' | 'claimedBy' | 'claimToken' | 'sentAt'> {
  return {
    submissionId: row.submissionId,
    schemaId: row.schemaId,
    schemaVersion: row.schemaVersion,
    artifactSha256: row.artifactSha256,
    reportId: row.reportId,
    reportHash: row.reportHash,
    payloadJson: row.payloadJson,
    queuedAt: row.queuedAt,
    ...(row.principal === undefined ? {} : { principal: row.principal }),
  };
}

/** The envelope one queue row carries, with its payload parsed out of the stored text. */
function envelopeOfRow(row: SubmissionRow): SubmissionEnvelope {
  const payload = parseRestrictedJson(row.payloadJson);
  if (!isRecord(payload)) throw new Error('the stored submission payload is not an object');
  return {
    submissionId: row.submissionId,
    schemaId: row.schemaId,
    schemaVersion: row.schemaVersion,
    artifactSha256: row.artifactSha256,
    reportId: row.reportId,
    reportHash: row.reportHash,
    payload,
    queuedAt: row.queuedAt,
    ...(row.principal === undefined ? {} : { principal: row.principal }),
  };
}

/** The submission a queue row states, in the shape `readSubmissions` answers with. */
function storedSubmissionOf(row: SubmissionRow): StoredSubmission {
  const submission = envelopeOfRow(row);
  switch (row.status) {
    case 'queued':
      return { status: 'queued', submission };
    case 'claimed':
      if (row.claimedBy === undefined || row.claimedAt === undefined) {
        throw new Error(`the claimed submission ${row.submissionId} records no claimant`);
      }
      return {
        status: 'claimed',
        submission,
        claimant: row.claimedBy,
        claimedAt: row.claimedAt,
      };
    case 'sent':
      if (row.sentAt === undefined) {
        throw new Error(`the sent submission ${row.submissionId} records no send time`);
      }
      return { status: 'sent', submission, sentAt: row.sentAt };
    default:
      return assertNever(row.status);
  }
}

/** The refusal one publication's checks reached, in the contract's precedence order. */
function refusalOf(
  unpinned: readonly UnpinnedDataset[],
  mismatched: readonly DatasetDigestMismatch[],
  conflicts: readonly DatasetDigestMismatch[],
): PublishRefusal | undefined {
  if (unpinned.length > 0) return { kind: 'refused', reason: 'dataset_unpinned', tables: unpinned };
  if (mismatched.length > 0) {
    return { kind: 'refused', reason: 'dataset_digest_mismatch', tables: mismatched };
  }
  if (conflicts.length > 0) {
    return { kind: 'refused', reason: 'dataset_conflict', tables: conflicts };
  }
  return undefined;
}

/** The rank one `by_pending` key's status has, or `undefined` for a key this store did not write. */
function statusRank(key: IDBValidKey): number | undefined {
  const status = Array.isArray(key) ? key[0] : undefined;
  switch (status) {
    case 'claimed':
      return STATUS_RANK.claimed;
    case 'queued':
      return STATUS_RANK.queued;
    case 'sent':
      return STATUS_RANK.sent;
    default:
      return undefined;
  }
}

/**
 * The first queued row in `by_pending` order, without a key range.
 *
 * The index key begins with the status, and the three statuses have a fixed order, so a cursor
 * seeks past `claimed` with `continue` on the queued prefix and stops at the first queued row.
 */
function oldestQueuedRow(index: IDBIndex): Step<unknown> {
  return (resolve, reject) => {
    const open = index.openCursor();
    let seeking = true;
    open.onerror = () => {
      reject(open.error ?? new Error('the pending queue cursor failed'));
    };
    open.onsuccess = () => {
      const cursor = open.result;
      if (cursor === null) {
        resolve(undefined);
        return;
      }
      const rank = statusRank(cursor.key);
      if (rank === undefined) {
        // Corrupt queue state must not look like an empty queue to the worker.
        reject(new Error('the stored submission row states no known status'));
        return;
      }
      if (rank === STATUS_RANK.queued) {
        resolve(cursor.value);
        return;
      }
      if (seeking && rank < STATUS_RANK.queued) {
        seeking = false;
        cursor.continue(['queued']);
        return;
      }
      resolve(undefined);
    };
  };
}

/** An IndexedDB store holding one open database connection. */
export class IndexedDbOfflineStore implements ClosableOfflineStore {
  private readonly database: IDBDatabase;
  private readonly onVersionChange: (() => void) | undefined;
  private closed = false;

  constructor(database: IDBDatabase, onVersionChange?: () => void) {
    this.database = database;
    this.onVersionChange = onVersionChange;
    database.onversionchange = () => {
      // Another connection is upgrading the schema. This one must release the database or the
      // upgrade never completes, and no later call may report a successful write against it.
      database.close();
      this.closed = true;
      this.onVersionChange?.();
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.database.close();
  }

  async readArtifact(pin: ArtifactPin): Promise<StoredArtifact | undefined> {
    const row = await runTransaction(this.open(), [ARTIFACT_STORE], 'readonly', (transaction) =>
      request(transaction.objectStore(ARTIFACT_STORE).get([pin.artifactId, pin.artifactVersion])),
    );
    if (row === undefined) return undefined;
    const held = artifactRowOf(row);
    // The pin is the bytes: the same version under another digest is a miss, not a hit.
    if (held.sha256 !== pin.sha256) return undefined;
    return {
      artifactId: pin.artifactId,
      artifactVersion: pin.artifactVersion,
      sha256: pin.sha256,
      document: artifactDocumentOf(held.document, pin.sha256),
    };
  }

  async readDatasets(pins: readonly DatasetPin[]): Promise<readonly StoredDataset[]> {
    const found = await runTransaction(this.open(), [DATASET_STORE], 'readonly', (transaction) => {
      const store = transaction.objectStore(DATASET_STORE);
      const held: { readonly pin: DatasetPin; readonly text: string }[] = [];
      return chain(
        forEach(pins, (pin) =>
          chain(request(store.get([pin.tableId, pin.tableVersion])), (value) => {
            if (value !== undefined) {
              const row = datasetRowOf(value);
              if (row.sha256 === pin.sha256) held.push({ pin, text: row.document });
            }
            return succeeded(undefined);
          }),
        ),
        () => succeeded(held),
      );
    });
    return found.map(({ pin, text }) => ({ ...pin, document: datasetDocumentOf(text, pin) }));
  }

  async publish(publishRequest: PublishRequest): Promise<PublishResult> {
    // The digests and canonical text are computed before the write transaction: they are pure
    // work over the caller's documents, and holding the lock for them would lengthen every other
    // writer's wait for no gain.
    const actual = canonicalHash(publishRequest.artifact);
    if (actual !== publishRequest.expectedSha256) {
      return {
        kind: 'refused',
        reason: 'artifact_digest_mismatch',
        expected: publishRequest.expectedSha256,
        actual,
      };
    }
    const artifactText = canonicalizeRestricted(publishRequest.artifact);
    const offered: readonly OfferedDataset[] = (publishRequest.datasets ?? []).map((document) => ({
      document,
      sha256: canonicalHash(document),
      text: canonicalizeRestricted(document),
    }));
    const published: PublishResult = {
      kind: 'published',
      artifact: {
        artifactId: publishRequest.artifact.schemaId,
        artifactVersion: publishRequest.artifact.schemaVersion,
        sha256: actual,
        document: publishRequest.artifact,
      },
      datasets: offered.map((dataset) => ({
        tableId: dataset.document.tableId,
        tableVersion: dataset.document.tableVersion,
        sha256: dataset.sha256,
        document: dataset.document,
      })),
    };
    return runTransaction(
      this.open(),
      [ARTIFACT_STORE, DATASET_STORE],
      'readwrite',
      (transaction) => {
        const artifacts = transaction.objectStore(ARTIFACT_STORE);
        const datasets = transaction.objectStore(DATASET_STORE);
        return chain(
          request(
            artifacts.get([
              publishRequest.artifact.schemaId,
              publishRequest.artifact.schemaVersion,
            ]),
          ),
          (heldValue) => {
            if (heldValue !== undefined) {
              const held = artifactRowOf(heldValue);
              if (held.sha256 !== actual) {
                return succeeded<PublishResult>({
                  kind: 'refused',
                  reason: 'artifact_conflict',
                  artifactId: publishRequest.artifact.schemaId,
                  artifactVersion: publishRequest.artifact.schemaVersion,
                  held: held.sha256,
                  offered: actual,
                });
              }
            }
            const pins = new Map<string, string>();
            for (const ref of publishRequest.artifact.datasets ?? []) {
              pins.set(datasetKey(ref.tableId, ref.tableVersion), ref.sha256);
            }
            const unpinned: UnpinnedDataset[] = [];
            const mismatched: DatasetDigestMismatch[] = [];
            const conflicts: DatasetDigestMismatch[] = [];
            return chain(
              forEach(offered, (dataset) =>
                chain(
                  request(datasets.get([dataset.document.tableId, dataset.document.tableVersion])),
                  (storedValue) => {
                    const key = datasetKey(dataset.document.tableId, dataset.document.tableVersion);
                    const pin = pins.get(key);
                    if (pin === undefined) {
                      unpinned.push({
                        tableId: dataset.document.tableId,
                        tableVersion: dataset.document.tableVersion,
                      });
                      return succeeded(undefined);
                    }
                    if (pin !== dataset.sha256) {
                      mismatched.push({
                        tableId: dataset.document.tableId,
                        tableVersion: dataset.document.tableVersion,
                        expected: pin,
                        actual: dataset.sha256,
                      });
                      return succeeded(undefined);
                    }
                    if (storedValue !== undefined) {
                      const stored = datasetRowOf(storedValue);
                      if (stored.sha256 !== dataset.sha256) {
                        conflicts.push({
                          tableId: dataset.document.tableId,
                          tableVersion: dataset.document.tableVersion,
                          expected: stored.sha256,
                          actual: dataset.sha256,
                        });
                      }
                    }
                    return succeeded(undefined);
                  },
                ),
              ),
              () => {
                const refusal = refusalOf(unpinned, mismatched, conflicts);
                if (refusal !== undefined) return succeeded<PublishResult>(refusal);
                return chain(
                  request(
                    artifacts.put({
                      artifactId: publishRequest.artifact.schemaId,
                      artifactVersion: publishRequest.artifact.schemaVersion,
                      sha256: actual,
                      document: artifactText,
                    }),
                  ),
                  () =>
                    chain(
                      forEach(offered, (dataset) =>
                        request(
                          datasets.put({
                            tableId: dataset.document.tableId,
                            tableVersion: dataset.document.tableVersion,
                            sha256: dataset.sha256,
                            document: dataset.text,
                          }),
                        ),
                      ),
                      () => succeeded(published),
                    ),
                );
              },
            );
          },
        );
      },
    );
  }

  async saveDraft(draft: StoredDraft): Promise<void> {
    const row: DraftRow = {
      draftId: draft.draftId,
      schemaId: draft.schemaId,
      schemaVersion: draft.schemaVersion,
      valuesJson: canonicalizeRestricted(draft.values),
      rowKeysJson: canonicalizeRestricted(draft.rowKeys),
      updatedAt: draft.updatedAt,
    };
    await runTransaction(this.open(), [DRAFT_STORE], 'readwrite', (transaction) =>
      request(transaction.objectStore(DRAFT_STORE).put(row)),
    );
  }

  async readDraft(draftId: string): Promise<StoredDraft | undefined> {
    const value = await runTransaction(this.open(), [DRAFT_STORE], 'readonly', (transaction) =>
      request(transaction.objectStore(DRAFT_STORE).get(draftId)),
    );
    if (value === undefined) return undefined;
    try {
      const row = draftRowOf(value);
      const values = parseRestrictedJson(row.valuesJson);
      const rowKeys = rowKeysOf(parseRestrictedJson(row.rowKeysJson));
      if (!isRecord(values) || rowKeys === undefined) throw new UnreadableDraftError(draftId);
      return {
        draftId,
        schemaId: row.schemaId,
        schemaVersion: row.schemaVersion,
        values,
        rowKeys,
        updatedAt: row.updatedAt,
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
    return runTransaction(this.open(), [DRAFT_STORE], 'readwrite', (transaction) => {
      const store = transaction.objectStore(DRAFT_STORE);
      return chain(request(store.get(draftId)), (held) => {
        if (held === undefined) return succeeded(false);
        return chain(request(store.delete(draftId)), () => succeeded(true));
      });
    });
  }

  async saveReport(report: StoredReport): Promise<boolean> {
    const admission = readSealedReport(report.report);
    if (!admission.ok || admission.report.reportHash !== report.reportHash) return false;
    const row: ReportRow = {
      reportId: report.reportId,
      schemaId: report.schemaId,
      schemaVersion: report.schemaVersion,
      reportHash: report.reportHash,
      reportJson: canonicalizeRestricted(admission.report),
      sealedAt: report.sealedAt,
    };
    return runTransaction(this.open(), [REPORT_STORE], 'readwrite', (transaction) => {
      const store = transaction.objectStore(REPORT_STORE);
      return chain(request(store.get(report.reportId)), (heldValue) => {
        if (heldValue !== undefined) {
          return succeeded(reportRowOf(heldValue).reportHash === report.reportHash);
        }
        return chain(request(store.put(row)), () => succeeded(true));
      });
    });
  }

  async readReport(reportId: string): Promise<StoredReport | undefined> {
    const value = await runTransaction(this.open(), [REPORT_STORE], 'readonly', (transaction) =>
      request(transaction.objectStore(REPORT_STORE).get(reportId)),
    );
    if (value === undefined) return undefined;
    const row = reportRowOf(value);
    const admission = readSealedReport(parseRestrictedJson(row.reportJson));
    if (!admission.ok) {
      throw new Error(`the stored report ${reportId} is not sealed: ${admission.refusal.detail}`);
    }
    if (admission.report.reportHash !== row.reportHash) {
      throw new Error(`the stored report ${reportId} does not match its recorded digest`);
    }
    return {
      reportId,
      schemaId: row.schemaId,
      schemaVersion: row.schemaVersion,
      reportHash: row.reportHash,
      report: admission.report,
      sealedAt: row.sealedAt,
    };
  }

  async enqueue(submission: SubmissionEnvelope): Promise<EnqueueOutcome> {
    const row: SubmissionRow = {
      submissionId: submission.submissionId,
      schemaId: submission.schemaId,
      schemaVersion: submission.schemaVersion,
      artifactSha256: submission.artifactSha256,
      reportId: submission.reportId,
      reportHash: submission.reportHash,
      payloadJson: canonicalizeRestricted(submission.payload),
      status: 'queued',
      queuedAt: submission.queuedAt,
      ...(submission.principal === undefined ? {} : { principal: submission.principal }),
    };
    return runTransaction(this.open(), [SUBMISSION_STORE], 'readwrite', (transaction) => {
      const store = transaction.objectStore(SUBMISSION_STORE);
      return chain(request(store.get(submission.submissionId)), (held) => {
        if (held !== undefined) return succeeded<EnqueueOutcome>('existing');
        return chain(request(store.put(row)), () => succeeded<EnqueueOutcome>('queued'));
      });
    });
  }

  async readSubmissions(): Promise<readonly StoredSubmission[]> {
    const values = await runTransaction(
      this.open(),
      [SUBMISSION_STORE],
      'readonly',
      (transaction) =>
        cursorValues(
          transaction.objectStore(SUBMISSION_STORE).index('by_queue_order').openCursor(),
        ),
    );
    return values.map((value) => storedSubmissionOf(submissionRowOf(value)));
  }

  async claimNext(claimRequest: ClaimRequest): Promise<SubmissionClaim | undefined> {
    // One read-write transaction over the queue store: another tab's claim is either before or
    // after this one, never interleaved with it. An already-active token is answered `undefined`
    // rather than producing a second row it could not later complete or requeue.
    return runTransaction(this.open(), [SUBMISSION_STORE], 'readwrite', (transaction) => {
      const store = transaction.objectStore(SUBMISSION_STORE);
      return chain(
        request(store.index('by_claim_token').get(claimRequest.claimToken)),
        (active) => {
          if (active !== undefined) return succeeded<SubmissionClaim | undefined>(undefined);
          return chain(oldestQueuedRow(store.index('by_pending')), (value) => {
            if (value === undefined) return succeeded<SubmissionClaim | undefined>(undefined);
            const row = submissionRowOf(value);
            const claimed: SubmissionRow = {
              ...envelopeFields(row),
              status: 'claimed',
              claimedAt: claimRequest.claimedAt,
              claimedBy: claimRequest.claimant,
              claimToken: claimRequest.claimToken,
            };
            return chain(request(store.put(claimed)), () =>
              succeeded<SubmissionClaim | undefined>({
                submission: envelopeOfRow(claimed),
                claimant: claimRequest.claimant,
                claimToken: claimRequest.claimToken,
                claimedAt: claimRequest.claimedAt,
              }),
            );
          });
        },
      );
    });
  }

  async markSent(claimToken: string, sentAt: string): Promise<boolean> {
    return runTransaction(this.open(), [SUBMISSION_STORE], 'readwrite', (transaction) => {
      const store = transaction.objectStore(SUBMISSION_STORE);
      return chain(request(store.index('by_claim_token').get(claimToken)), (value) => {
        if (value === undefined) return succeeded(false);
        const row = submissionRowOf(value);
        if (row.status !== 'claimed') return succeeded(false);
        const sent: SubmissionRow = { ...envelopeFields(row), status: 'sent', sentAt };
        return chain(request(store.put(sent)), () => succeeded(true));
      });
    });
  }

  async deleteSubmission(submissionId: string): Promise<boolean> {
    return runTransaction(this.open(), [SUBMISSION_STORE], 'readwrite', (transaction) => {
      const store = transaction.objectStore(SUBMISSION_STORE);
      return chain(request(store.get(submissionId)), (held) => {
        if (held === undefined) return succeeded(false);
        return chain(request(store.delete(submissionId)), () => succeeded(true));
      });
    });
  }

  async requeue(claimToken: string): Promise<boolean> {
    return runTransaction(this.open(), [SUBMISSION_STORE], 'readwrite', (transaction) => {
      const store = transaction.objectStore(SUBMISSION_STORE);
      return chain(request(store.index('by_claim_token').get(claimToken)), (value) => {
        if (value === undefined) return succeeded(false);
        const row = submissionRowOf(value);
        if (row.status !== 'claimed') return succeeded(false);
        const queued: SubmissionRow = { ...envelopeFields(row), status: 'queued' };
        return chain(request(store.put(queued)), () => succeeded(true));
      });
    });
  }

  async reclaimStale(reclaimRequest: ReclaimStaleRequest): Promise<readonly string[]> {
    return runTransaction(this.open(), [SUBMISSION_STORE], 'readwrite', (transaction) => {
      const store = transaction.objectStore(SUBMISSION_STORE);
      return chain(cursorValues(store.index('by_status_claimed_at').openCursor()), (values) => {
        const reclaimed: string[] = [];
        return chain(
          forEach(values, (value) => {
            const row = submissionRowOf(value);
            if (row.status !== 'claimed' || row.claimedAt === undefined) {
              return succeeded(undefined);
            }
            if (row.claimedAt >= reclaimRequest.staleBefore) return succeeded(undefined);
            if (
              reclaimRequest.submissionId !== undefined &&
              row.submissionId !== reclaimRequest.submissionId
            ) {
              return succeeded(undefined);
            }
            const queued: SubmissionRow = { ...envelopeFields(row), status: 'queued' };
            return chain(request(store.put(queued)), () => {
              reclaimed.push(row.submissionId);
              return succeeded(undefined);
            });
          }),
          () => succeeded([...reclaimed].sort(compareText)),
        );
      });
    });
  }

  /** The connection, or a refusal once this store no longer owns one. */
  private open(): IDBDatabase {
    if (this.closed) throw new Error('the offline store is closed');
    return this.database;
  }
}

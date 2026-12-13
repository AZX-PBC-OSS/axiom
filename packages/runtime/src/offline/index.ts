import { canonicalHash, canonicalHashOwned, copyRestricted } from '../canonical/jcs.js';
import { objectShapeViolation, prototypeOf, setOwn } from '../canonical/restricted.js';
import { AxiomError } from '../model/errors.js';
import { normalizeSealedReportFieldRefs } from '../model/normalize-report.js';
import type { DatasetDigestMismatch } from '../lookup/digest.js';
import type { CompiledSchema } from '../model/schema.js';
import type { EvaluationReport, LookupTableDocument } from '../model/types.js';
import { isRecord } from '../model/values.js';
import type { BoundaryRefusal } from '../model/wire.js';
import { refusalOf } from '../model/wire.js';

/**
 * The storage contract a device implements, and nothing a runtime can implement for it.
 *
 * Offline admission (`admitOfflineArtifact`) answers whether the bytes a device holds may be
 * evaluated. It does not answer where those bytes came from, whether a write survived a restart,
 * or which process may send a queued submission. Those are storage questions, and a host answers
 * them better than this package can: a browser has IndexedDB, a device has SQLite, and a Node
 * service has a file it chooses. This module states the smallest surface the device lane needs so
 * that two hosts cannot invent two incompatible meanings of "cached artifact" or "claimed
 * submission".
 *
 * Two rules give the contract its meaning:
 *
 * - Every stored artifact and dataset carries the canonical digest the offline gate matches on.
 *   A version is a name; the digest is the bytes. A store that files a document under a version
 *   without its digest cannot serve `admitOfflineArtifact`, and one that serves bytes which no
 *   longer hash to the recorded digest is corrupt rather than merely missing.
 * - `publish` and `claimNext` are the two operations with concurrency in their statement. A host
 *   performs each in one transaction: a partially published artifact would leave a version whose
 *   datasets are absent, and a claim that is not atomic would let two workers send one record.
 *
 * Everything else is a host choice: sync policy, conflict resolution, retry, encryption and the
 * clock. The contract states no clock and no network so that an implementation cannot hide
 * either behind a store method.
 */

/** The identity and bytes of one artifact version, as a device files it. */
export interface ArtifactPin {
  /** The artifact's `schemaId`. */
  readonly artifactId: string;
  /** The artifact's `schemaVersion`. */
  readonly artifactVersion: number;
  /** The restricted-JSON canonical SHA-256 of the artifact document. */
  readonly sha256: string;
}

/** The identity and bytes of one dataset version, as the artifact's pin names it. */
export interface DatasetPin {
  readonly tableId: string;
  readonly tableVersion: number;
  /** The restricted-JSON canonical SHA-256 of the dataset document. */
  readonly sha256: string;
}

/** One artifact version and the document it names. */
export interface StoredArtifact extends ArtifactPin {
  readonly document: CompiledSchema;
}

/** One dataset version and the document it names. */
export interface StoredDataset extends DatasetPin {
  readonly document: LookupTableDocument;
}

/**
 * A draft: the values a device kept between visits, under the version they were recorded at.
 *
 * The row keys travel beside the values because an assigned row's identity is minted rather than
 * recorded, so the keys are the only statement of which row is which after a restart
 * (`spec/semantics/identity-v1.md`). A draft carries no verdict and no report: every decision is
 * the server's to make again on reopen ([ACCESS-7.1.1]).
 */
export interface StoredDraft {
  /** The host's key for one draft, unique within the device. */
  readonly draftId: string;
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly values: Readonly<Record<string, unknown>>;
  readonly rowKeys: Readonly<Record<string, readonly (string | number)[]>>;
  /** The host's timestamp, so the store never reads a clock. */
  readonly updatedAt: string;
}

/** A sealed report and the digest that binds it. */
export interface StoredReport {
  /** The host's key for one report, unique within the device. */
  readonly reportId: string;
  readonly schemaId: string;
  readonly schemaVersion: number;
  /** The digest computed by `evaluate`'s seal, copied from the report body. */
  readonly reportHash: string;
  /** The sealed report, exactly as the runtime returned it. */
  readonly report: EvaluationReport;
  /** The host's timestamp, so the store never reads a clock. */
  readonly sealedAt: string;
}

/** One submission waiting to reach the server. */
export interface SubmissionEnvelope {
  /** The host's key for one submission. Re-enqueuing the same id is a no-op. */
  readonly submissionId: string;
  readonly schemaId: string;
  readonly schemaVersion: number;
  /** The artifact the submission was evaluated under, so the server can name the decision. */
  readonly artifactSha256: string;
  /** The report this submission carries, by the store's report key. */
  readonly reportId: string;
  /** The report's sealed digest, so the server can verify the evidence it receives. */
  readonly reportHash: string;
  /** The exported record the server accepts. */
  readonly payload: Readonly<Record<string, unknown>>;
  /** The host's timestamp, so the store never reads a clock. */
  readonly queuedAt: string;
  /**
   * The principal authority under which this submission was queued.
   *
   * Persisted so a later flush on a shared device never adopts another user's ambient session.
   * Omitted only for legacy rows migrated before schema v2 recorded authority; a host flushing a
   * row whose `principal` is absent or blank must refuse to adopt the ambient session.
   */
  readonly principal?: string | undefined;
}

/** Where one submission sits in the device's queue. */
export type SubmissionStatus = 'queued' | 'claimed' | 'sent';

/**
 * One persisted submission and its current queue state, as returned by `readSubmissions()`.
 *
 * Active `claimToken` values are deliberately omitted so inspecting the queue cannot grant
 * another caller the right to finish or requeue a live worker's claim.
 */
export type StoredSubmission =
  | {
      readonly status: 'queued';
      readonly submission: SubmissionEnvelope;
    }
  | {
      readonly status: 'claimed';
      readonly submission: SubmissionEnvelope;
      readonly claimant: string;
      readonly claimedAt: string;
    }
  | {
      readonly status: 'sent';
      readonly submission: SubmissionEnvelope;
      readonly sentAt: string;
    };

/**
 * Host-supplied lease cutoff for reopening abandoned claims.
 *
 * Every timestamp is supplied by the host so the store reads no clock. Claims with
 * `claimedAt < staleBefore` (UTC ISO-8601 lexicographic order) are returned to `queued` with
 * their claim token cleared, preventing a revived worker from completing a reclaimed row.
 */
export interface ReclaimStaleRequest {
  /** Cutoff timestamp; only claims with `claimedAt < staleBefore` are reopened. */
  readonly staleBefore: string;
  /** When provided, only this submission is eligible; when omitted, all stale claims reopen. */
  readonly submissionId?: string | undefined;
}

/**
 * Who is claiming the next queued submission.
 *
 * The host supplies the token because identity is the host's to mint: a browser has `crypto`, a
 * device may have a keystore, and a process may have a transaction id. The store uses the token
 * only to guard `markSent` and `requeue`, so possession of it is the right to finish the claim.
 */
export interface ClaimRequest {
  readonly claimant: string;
  readonly claimToken: string;
  /** The host's timestamp, so the store never reads a clock. */
  readonly claimedAt: string;
}

/** One claimed submission and the token that completes it. */
export interface SubmissionClaim {
  readonly submission: SubmissionEnvelope;
  readonly claimant: string;
  readonly claimToken: string;
  readonly claimedAt: string;
}

/** What a host asks the store to publish. */
export interface PublishRequest {
  readonly artifact: CompiledSchema;
  /** The digest the host was told to expect; admission will ask for the same value. */
  readonly expectedSha256: string;
  /**
   * The dataset documents this publication installs.
   *
   * A supplied document the artifact does not pin is refused: it would be stored under a version
   * no artifact states, and the next publication would have to guess which one is authoritative.
   * A pin this publication does not install is not refused here; the offline gate names it as
   * missing when a caller admits the artifact, which keeps reachability a property of the
   * artifact's rules rather than a second copy of that walk in the store.
   */
  readonly datasets?: readonly LookupTableDocument[] | undefined;
}

/** A dataset a publication offered that the artifact does not pin. */
export interface UnpinnedDataset {
  readonly tableId: string;
  readonly tableVersion: number;
}

/** A publication the store refused, with the facts a host logs or renders. */
export type PublishRefusal =
  | {
      readonly kind: 'refused';
      readonly reason: 'artifact_digest_mismatch';
      readonly expected: string;
      readonly actual: string;
    }
  | {
      readonly kind: 'refused';
      /** The id and version are already taken by different bytes. */
      readonly reason: 'artifact_conflict';
      readonly artifactId: string;
      readonly artifactVersion: number;
      readonly held: string;
      readonly offered: string;
    }
  | {
      readonly kind: 'refused';
      /** A supplied document's canonical digest is not the digest the artifact pins. */
      readonly reason: 'dataset_digest_mismatch';
      readonly tables: readonly DatasetDigestMismatch[];
    }
  | {
      readonly kind: 'refused';
      /** The version is already taken by different bytes another artifact may pin. */
      readonly reason: 'dataset_conflict';
      readonly tables: readonly DatasetDigestMismatch[];
    }
  | {
      readonly kind: 'refused';
      readonly reason: 'dataset_unpinned';
      readonly tables: readonly UnpinnedDataset[];
    };

/** The answer to one publication: the artifact and datasets now held, or the refusal. */
export type PublishResult =
  | {
      readonly kind: 'published';
      readonly artifact: StoredArtifact;
      readonly datasets: readonly StoredDataset[];
    }
  | PublishRefusal;

/** Whether an enqueue created a row or found the id already queued. */
export type EnqueueOutcome = 'queued' | 'existing';

/**
 * The device's storage, stated as operations a host can implement over any durable medium.
 *
 * A store never reads a clock, never fetches and never decides policy: every timestamp and token
 * is supplied by the host, and every refusal is a value rather than a throw. The two operations
 * marked atomic are the contract's concurrency surface.
 */
export interface OfflineStore {
  /**
   * The artifact at exactly this id, version and digest, or `undefined`.
   *
   * An implementation verifies the stored document against the digest it filed it under and
   * refuses corrupt bytes rather than returning them: admission would refuse them later, but a
   * host that read them would have already accepted the integrity of its own storage.
   */
  readArtifact(pin: ArtifactPin): Promise<StoredArtifact | undefined>;

  /**
   * The datasets held at exactly the supplied pins, in the pins' order.
   *
   * A pin whose bytes are absent or hash to another digest is omitted; the caller hands the
   * result to `admitOfflineArtifact`, which names what is missing or mismatched.
   */
  readDatasets(pins: readonly DatasetPin[]): Promise<readonly StoredDataset[]>;

  /**
   * Publishes one artifact and its datasets atomically, or writes nothing.
   *
   * The operation is idempotent for identical bytes and refuses a digest mismatch, a version
   * already taken by different bytes, a supplied dataset the artifact does not pin, or a
   * supplied dataset whose digest is not the pinned one. A host implements it as one
   * transaction; an interrupted publication is never observable.
   */
  publish(request: PublishRequest): Promise<PublishResult>;

  /** Keeps one draft, replacing the previous draft at the same id. */
  saveDraft(draft: StoredDraft): Promise<void>;

  /** The draft at this id, or `undefined`. Bytes that do not read back as a draft are refused. */
  readDraft(draftId: string): Promise<StoredDraft | undefined>;

  /** Forgets one draft, answering whether a row was removed. */
  deleteDraft(draftId: string): Promise<boolean>;

  /**
   * Keeps one sealed report, answering `false` when the id is already held under another digest.
   *
   * An identical report is idempotent and answers `true`. The digest is checked against the
   * report body before the write, so a caller cannot file bytes whose `reportHash` no longer
   * describes them.
   */
  saveReport(report: StoredReport): Promise<boolean>;

  /** The report at this id, or `undefined`. */
  readReport(reportId: string): Promise<StoredReport | undefined>;

  /** Adds one submission to the queue; an id already present is left untouched. */
  enqueue(submission: SubmissionEnvelope): Promise<EnqueueOutcome>;

  /**
   * Lists every submission currently stored in the queue, ordered by `(queuedAt, submissionId)`.
   *
   * Enables status reporting, reconciliation, and host-controlled stale-claim inspection without
   * exposing active `claimToken` values.
   *
   * On shared or multi-principal devices, this method returns rows queued under every principal in
   * the store. Callers rendering a submission list or status view for an active user must filter
   * by the signed-in `principal` (and exclude rows with absent or mismatched `principal`) rather
   * than displaying another principal's queued payload.
   */
  readSubmissions(): Promise<readonly StoredSubmission[]>;

  /**
   * Claims the oldest queued submission by `(queuedAt, submissionId)` for one claimant.
   *
   * This operation is atomic across processes: at most one caller holds an active lease for a
   * given submission at a time, and every concurrent caller sees the next queued row or
   * `undefined`. A host implements it with a single conditional update (or an exclusive
   * transaction that selects and updates), never with a read followed by an unconditional write.
   *
   * A claim token identifies one active lease. A token that already owns a claimed row is answered
   * `undefined` (never throwing a constraint error), so `markSent` and `requeue` can never be
   * ambiguous about which row the caller means. In SQL, the conditional update guards against an
   * active token with `NOT EXISTS` while `claim_token TEXT UNIQUE` remains as a schema invariant.
   */
  claimNext(request: ClaimRequest): Promise<SubmissionClaim | undefined>;

  /**
   * Marks the submission claimed under `claimToken` as sent. Answers `false` when the token owns
   * no claimed row, so a stale worker cannot complete another worker's claim.
   */
  markSent(claimToken: string, sentAt: string): Promise<boolean>;

  /**
   * Removes one submission from this device, in any state.
   *
   * This is the user's delete and the host's retention boundary. A `sent` row is removed after
   * the server acknowledges it; a refused or otherwise terminal row stays until this is called,
   * because a store does not decide how long a person's record may sit on their device. Answers
   * `false` when the id owns no row.
   */
  deleteSubmission(submissionId: string): Promise<boolean>;

  /**
   * Returns the submission claimed under `claimToken` to `queued`. Answers `false` when the token
   * owns no claimed row.
   *
   * This is the active claimant's retry primitive when a send fails transiently and the worker
   * still holds its token. When a claimant dies and its token is lost, use `reclaimStale`.
   */
  requeue(claimToken: string): Promise<boolean>;

  /**
   * Atomically returns stale claimed submissions (`claimedAt < staleBefore`) back to `queued`,
   * clearing their claim tokens so dead claimants cannot later complete or requeue them.
   *
   * Crash recovery yields at-least-once delivery: a worker that crashed or stalled after
   * transmitting to the server may have its lease reclaimed before `markSent` runs, so the
   * receiving server must deduplicate on `submissionId` and verify `reportHash`.
   *
   * When `request.submissionId` is supplied, only that row is eligible; when omitted, every
   * claimed row earlier than `request.staleBefore` is reopened. Never touches `queued` or `sent`
   * rows, reads no clock, and returns the reopened `submissionId`s in lexicographic order.
   */
  reclaimStale(request: ReclaimStaleRequest): Promise<readonly string[]>;
}

/**
 * A store that owns a connection and can release it.
 *
 * The release stays off `OfflineStore`: the screen or process that opened the durable medium owns
 * it, and a `close` on the storage contract itself would let every reader of that contract close a
 * handle it never opened.
 */
export interface ClosableOfflineStore extends OfflineStore {
  /** Releases the medium. Closing an already closed store is a no-op. */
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

/** A sealed report this reader accepted, or the refusal that says why it did not. */
export type SealedReportAdmission =
  | { readonly ok: true; readonly report: EvaluationReport }
  | { readonly ok: false; readonly refusal: BoundaryRefusal };

const OUTCOMES: ReadonlySet<string> = new Set(['PASS', 'FAIL', 'UNKNOWN', 'DEFERRED']);

function reportRefusal(path: string, detail: string): BoundaryRefusal {
  return { code: 'ENGINE_ERROR', path, detail };
}

/**
 * Reads a stored report body into `EvaluationReport`, `readSealedReport()`.
 *
 * A report arrives from storage as JSON, so it is untrusted like any other stored value. Two
 * facts make it a sealed report rather than a JSON object that looks like one: the required
 * top-level members are present with their declared kinds, and `reportHash` equals the canonical
 * hash of the body without it. The second is the seal itself, recomputed; a host that skipped it
 * would be trusting a digest it had not checked.
 *
 * The nested rule results, diagnostics and lookup provenance are not re-validated here. They were
 * produced by this runtime and are covered by the same digest, so a successful hash check proves
 * the bytes are the ones the runtime sealed. A body the restricted profile cannot canonicalise is
 * a boundary refusal, not a thrown error: the seal cannot be recomputed over it at all.
 */
/** Reads an own property only so ambient `Object.prototype` properties never satisfy a report field. */
function ownMember(record: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

export function readSealedReport(value: unknown): SealedReportAdmission {
  if (!isRecord(value)) {
    return { ok: false, refusal: reportRefusal('$', 'the report is not a JSON object') };
  }
  const prototype = prototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return {
      ok: false,
      refusal: reportRefusal('$', 'the report is not a plain JSON object'),
    };
  }
  const violation = objectShapeViolation(value);
  if (violation !== undefined) {
    return {
      ok: false,
      refusal: reportRefusal('$', `restricted JSON refuses ${violation}`),
    };
  }
  const schemaId = ownMember(value, 'schemaId');
  const schemaVersion = ownMember(value, 'schemaVersion');
  const exprVersion = ownMember(value, 'exprVersion');
  const behaviorHash = ownMember(value, 'behaviorHash');
  const reportHash = ownMember(value, 'reportHash');
  const status = ownMember(value, 'status');
  if (typeof schemaId !== 'string') {
    return { ok: false, refusal: reportRefusal('$.schemaId', 'the report names no schema') };
  }
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion)) {
    return {
      ok: false,
      refusal: reportRefusal('$.schemaVersion', 'the report version is not an integer'),
    };
  }
  if (exprVersion !== 1) {
    return { ok: false, refusal: reportRefusal('$.exprVersion', 'the report is not Expr v1') };
  }
  if (typeof behaviorHash !== 'string') {
    return { ok: false, refusal: reportRefusal('$.behaviorHash', 'the report names no behaviour') };
  }
  if (typeof reportHash !== 'string') {
    return { ok: false, refusal: reportRefusal('$.reportHash', 'the report carries no seal') };
  }
  if (typeof status !== 'string' || !OUTCOMES.has(status)) {
    return { ok: false, refusal: reportRefusal('$.status', 'the report has no known outcome') };
  }
  for (const member of ['access', 'rules', 'diagnostics', 'lookups'] as const) {
    if (!Array.isArray(ownMember(value, member))) {
      return {
        ok: false,
        refusal: reportRefusal(`$.${member}`, `the report's ${member} is not a list`),
      };
    }
  }
  // Copy and validate every nested member through the restricted profile before sealing so the
  // admitted report is a clean plain tree detached from caller mutations, getters, symbols, or
  // non-plain prototypes. Normalize only explicit `FieldRef.rowKey: undefined` slots before
  // copying so callers constructing typed `FieldRef` values under `exactOptionalPropertyTypes`
  // round-trip without weakening `copyRestricted` for any other `undefined` property.
  let copied: unknown;
  try {
    copied = copyRestricted(normalizeSealedReportFieldRefs(value));
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return { ok: false, refusal: refusalOf(error) };
  }
  if (!isRecord(copied)) {
    return { ok: false, refusal: reportRefusal('$', 'the report is not a JSON object') };
  }
  const body: Record<string, unknown> = {};
  for (const key of Object.keys(copied)) {
    // Own-property definition keeps prototype-accessor names like `__proto__` as own data so the
    // recomputed seal covers every own member the returned report carries.
    if (key !== 'reportHash') setOwn(body, key, copied[key]);
  }
  let computed: string;
  try {
    computed = canonicalHashOwned(body);
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return { ok: false, refusal: refusalOf(error) };
  }
  if (computed !== reportHash) {
    return {
      ok: false,
      refusal: reportRefusal('$.reportHash', 'the report body does not hash to its seal'),
    };
  }
  // Every member checked above is the member `EvaluationReport` declares, and the seal proves the
  // rest of the bytes are the ones this runtime produced. The assertion states that proof.
  return { ok: true, report: reportValue(copied) };
}

/** The one assertion `readSealedReport` makes, after the checks above discharged its receipt. */
function reportValue(value: unknown): EvaluationReport {
  return value as EvaluationReport;
}

/** The key one dataset version is filed under; the version is part of the identity. */
function datasetKey(tableId: string, tableVersion: number): string {
  return `${tableId}\u0000${String(tableVersion)}`;
}

/** The key one artifact version is filed under. */
function artifactKey(artifactId: string, artifactVersion: number): string {
  return `${artifactId}\u0000${String(artifactVersion)}`;
}

/** Lexicographic code-unit ordering matching SQLite's default BINARY collation for ASCII/ISO text. */
function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** Queue ordering matching SQLite's `ORDER BY queued_at, submission_id`. */
function compareEnvelopeOrder(left: SubmissionEnvelope, right: SubmissionEnvelope): number {
  return (
    compareText(left.queuedAt, right.queuedAt) || compareText(left.submissionId, right.submissionId)
  );
}

/**
 * A reference `OfflineStore` over maps, for tests and for a host whose "durable" medium is the
 * process lifetime.
 *
 * It is deliberately small and synchronous underneath: every method validates before it writes,
 * so `publish` is atomic in the only sense a single-threaded runtime can offer. It is not the
 * offline proof. A host that needs durability can use the SQLite adapter or implement this
 * interface over its own medium; `test/offline/offline-store-conformance.ts` is the executable
 * contract for the transaction and claim semantics.
 */
export class MemoryOfflineStore implements OfflineStore {
  private readonly artifacts = new Map<string, StoredArtifact>();
  private readonly datasets = new Map<string, StoredDataset>();
  private readonly drafts = new Map<string, StoredDraft>();
  private readonly reports = new Map<string, StoredReport>();
  private readonly submissions = new Map<string, SubmissionEnvelope>();
  private readonly claimed = new Map<
    string,
    {
      readonly submissionId: string;
      readonly claimant: string;
      readonly claimedAt: string;
      readonly claimToken: string;
    }
  >();
  private readonly sent = new Map<string, string>();

  async readArtifact(pin: ArtifactPin): Promise<StoredArtifact | undefined> {
    const held = this.artifacts.get(artifactKey(pin.artifactId, pin.artifactVersion));
    if (held === undefined || held.sha256 !== pin.sha256) return undefined;
    if (canonicalHash(held.document) !== held.sha256) {
      throw new Error(
        `the stored artifact ${held.artifactId} v${String(held.artifactVersion)} does not hash to its digest`,
      );
    }
    return held;
  }

  async readDatasets(pins: readonly DatasetPin[]): Promise<readonly StoredDataset[]> {
    const found: StoredDataset[] = [];
    for (const pin of pins) {
      const held = this.datasets.get(datasetKey(pin.tableId, pin.tableVersion));
      if (held === undefined || held.sha256 !== pin.sha256) continue;
      if (canonicalHash(held.document) !== held.sha256) {
        throw new Error(
          `the stored dataset ${held.tableId} v${String(held.tableVersion)} does not hash to its digest`,
        );
      }
      found.push(held);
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
    const artifactId = request.artifact.schemaId;
    const artifactVersion = request.artifact.schemaVersion;
    const heldArtifact = this.artifacts.get(artifactKey(artifactId, artifactVersion));
    if (heldArtifact !== undefined && heldArtifact.sha256 !== actual) {
      return {
        kind: 'refused',
        reason: 'artifact_conflict',
        artifactId,
        artifactVersion,
        held: heldArtifact.sha256,
        offered: actual,
      };
    }
    const pins = new Map<string, DatasetPin>();
    for (const ref of request.artifact.datasets ?? []) {
      pins.set(datasetKey(ref.tableId, ref.tableVersion), {
        tableId: ref.tableId,
        tableVersion: ref.tableVersion,
        sha256: ref.sha256,
      });
    }
    const supplied = request.datasets ?? [];
    const unpinned: UnpinnedDataset[] = [];
    const mismatched: DatasetDigestMismatch[] = [];
    const conflicts: DatasetDigestMismatch[] = [];
    const offered: StoredDataset[] = [];
    for (const document of supplied) {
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
      const held = this.datasets.get(datasetKey(document.tableId, document.tableVersion));
      if (held !== undefined && held.sha256 !== digest) {
        conflicts.push({
          tableId: document.tableId,
          tableVersion: document.tableVersion,
          expected: held.sha256,
          actual: digest,
        });
        continue;
      }
      offered.push({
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
    // Validation is complete, so the writes below are one step from the caller's point of view.
    const artifact: StoredArtifact = {
      artifactId,
      artifactVersion,
      sha256: actual,
      document: request.artifact,
    };
    this.artifacts.set(artifactKey(artifactId, artifactVersion), artifact);
    for (const dataset of offered) {
      this.datasets.set(datasetKey(dataset.tableId, dataset.tableVersion), dataset);
    }
    return { kind: 'published', artifact, datasets: offered };
  }

  async saveDraft(draft: StoredDraft): Promise<void> {
    this.drafts.set(draft.draftId, draft);
  }

  async readDraft(draftId: string): Promise<StoredDraft | undefined> {
    return this.drafts.get(draftId);
  }

  async deleteDraft(draftId: string): Promise<boolean> {
    return this.drafts.delete(draftId);
  }

  async saveReport(report: StoredReport): Promise<boolean> {
    const admission = readSealedReport(report.report);
    if (!admission.ok || admission.report.reportHash !== report.reportHash) return false;
    const held = this.reports.get(report.reportId);
    if (held !== undefined) return held.reportHash === report.reportHash;
    this.reports.set(report.reportId, { ...report, report: admission.report });
    return true;
  }

  async readReport(reportId: string): Promise<StoredReport | undefined> {
    const held = this.reports.get(reportId);
    if (held === undefined) return undefined;
    const admission = readSealedReport(held.report);
    if (!admission.ok) {
      throw new Error(`the stored report ${reportId} is not sealed: ${admission.refusal.detail}`);
    }
    if (admission.report.reportHash !== held.reportHash) {
      throw new Error(`the stored report ${reportId} does not match its recorded digest`);
    }
    return held;
  }

  async enqueue(submission: SubmissionEnvelope): Promise<EnqueueOutcome> {
    if (this.submissions.has(submission.submissionId)) return 'existing';
    const normalized: SubmissionEnvelope =
      submission.principal === undefined
        ? {
            submissionId: submission.submissionId,
            schemaId: submission.schemaId,
            schemaVersion: submission.schemaVersion,
            artifactSha256: submission.artifactSha256,
            reportId: submission.reportId,
            reportHash: submission.reportHash,
            payload: submission.payload,
            queuedAt: submission.queuedAt,
          }
        : submission;
    this.submissions.set(submission.submissionId, normalized);
    return 'queued';
  }

  async readSubmissions(): Promise<readonly StoredSubmission[]> {
    const ordered = [...this.submissions.values()].sort(compareEnvelopeOrder);
    return ordered.map((submission): StoredSubmission => {
      const active = this.claimed.get(submission.submissionId);
      if (active !== undefined) {
        return {
          status: 'claimed',
          submission,
          claimant: active.claimant,
          claimedAt: active.claimedAt,
        };
      }
      const sentAt = this.sent.get(submission.submissionId);
      if (sentAt !== undefined) {
        return {
          status: 'sent',
          submission,
          sentAt,
        };
      }
      return {
        status: 'queued',
        submission,
      };
    });
  }

  async claimNext(request: ClaimRequest): Promise<SubmissionClaim | undefined> {
    // One synchronous pass: no other call can observe a half-claimed row in this runtime.
    // A token owns at most one claim: it is the only guard `markSent` and `requeue` read, so a
    // token with two rows would leave the second stranded forever. Both SQLite adapters guard
    // this in the conditional update with `NOT EXISTS` and keep `claim_token TEXT UNIQUE` as the
    // schema invariant, so all implementations answer `undefined` without throwing.
    if (this.claimedByToken(request.claimToken) !== undefined) return undefined;
    let oldest: SubmissionEnvelope | undefined;
    for (const submission of this.submissions.values()) {
      if (this.claimed.has(submission.submissionId) || this.sent.has(submission.submissionId)) {
        continue;
      }
      if (oldest === undefined || compareEnvelopeOrder(submission, oldest) < 0) {
        oldest = submission;
      }
    }
    if (oldest === undefined) return undefined;
    this.claimed.set(oldest.submissionId, {
      submissionId: oldest.submissionId,
      claimant: request.claimant,
      claimedAt: request.claimedAt,
      claimToken: request.claimToken,
    });
    return {
      submission: oldest,
      claimant: request.claimant,
      claimToken: request.claimToken,
      claimedAt: request.claimedAt,
    };
  }

  async markSent(claimToken: string, sentAt: string): Promise<boolean> {
    const submissionId = this.claimedByToken(claimToken);
    if (submissionId === undefined) return false;
    this.claimed.delete(submissionId);
    this.sent.set(submissionId, sentAt);
    return true;
  }

  async deleteSubmission(submissionId: string): Promise<boolean> {
    const held = this.submissions.delete(submissionId);
    if (!held) return false;
    this.claimed.delete(submissionId);
    this.sent.delete(submissionId);
    return true;
  }

  async requeue(claimToken: string): Promise<boolean> {
    const submissionId = this.claimedByToken(claimToken);
    if (submissionId === undefined) return false;
    this.claimed.delete(submissionId);
    return true;
  }

  async reclaimStale(request: ReclaimStaleRequest): Promise<readonly string[]> {
    const reclaimed: string[] = [];
    if (request.submissionId !== undefined) {
      const claim = this.claimed.get(request.submissionId);
      if (claim !== undefined && claim.claimedAt < request.staleBefore) {
        this.claimed.delete(request.submissionId);
        reclaimed.push(request.submissionId);
      }
      return reclaimed;
    }
    for (const [submissionId, claim] of this.claimed) {
      if (claim.claimedAt < request.staleBefore) {
        reclaimed.push(submissionId);
      }
    }
    for (const submissionId of reclaimed) {
      this.claimed.delete(submissionId);
    }
    return reclaimed.sort(compareText);
  }

  private claimedByToken(claimToken: string): string | undefined {
    for (const [submissionId, claim] of this.claimed) {
      if (claim.claimToken === claimToken) return submissionId;
    }
    return undefined;
  }
}

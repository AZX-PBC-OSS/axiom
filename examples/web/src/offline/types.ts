/**
 * The offline layer's shared vocabulary.
 *
 * A submission that could not reach the server is held as a record, not as a live form: the
 * values, the artifact version they were evaluated under and a client id that is stable across
 * retries. The record travels through three states, and only the first two are ever retried.
 *
 * `failed` is a terminal state on purpose. A server that refuses a record has decided it; a
 * queue that kept asking would turn one refusal into an infinite request stream and would keep
 * telling the reader their submission was still on its way.
 */
export type QueueStatus = 'queued' | 'claimed' | 'failed';

/** The version of the stored row shape. A reader refuses a version it does not know. */
export const QUEUED_SUBMISSION_VERSION = 1;

/** What the server stated when it refused one submission, kept beside the reader's sentence. */
export interface RefusalDetail {
  /** The HTTP status of the answer that refused the record. */
  readonly status: number;
  /** The server's own reason code, when it stated one. */
  readonly reason?: string;
  /** The field the refusal names, when it names one. */
  readonly fieldId?: string;
}

/** One submission waiting for a server that can accept it. */
export interface QueuedSubmission {
  /**
   * The shape this row was written under.
   *
   * A row whose version this build does not know is not guessed at: it is moved to the
   * quarantine store with its bytes intact, because a shape change must never lose a record the
   * user was told was waiting. A row written before the member existed reads as version 1.
   */
  readonly payloadVersion: typeof QUEUED_SUBMISSION_VERSION;
  /** Minted once by the device. The idempotency key the server dedupes a retried attempt on. */
  readonly clientId: string;
  /** The fixture whose record this is. */
  readonly fixture: string;
  /** The artifact the submission was evaluated under. */
  readonly schemaId: string;
  /** The version of that artifact, so a server can refuse a document it no longer serves. */
  readonly artifactVersion: number;
  /** The credential the page was opened under; `default` when it named none. */
  readonly principal: string;
  /** The values the form submitted, and nothing the host decided about them. */
  readonly values: Readonly<Record<string, unknown>>;
  /**
   * The field whose value a server must capture before it accepts this record, or `null`.
   *
   * A signature is the signer's, and the signer is the server. A record sealed while offline
   * therefore travels with the signature it had, and the flush asks the signer for one over the
   * record the server holds before it presents the record for acceptance.
   */
  readonly signatureFieldId: string | null;
  /** The device-sealed report the receipt showed before the queue existed. */
  readonly reportHash: string;
  readonly reportText: string;
  /** The device's timestamp when the record was queued. */
  readonly queuedAt: string;
  readonly status: QueueStatus;
  /** How many transmission attempts have failed transiently. */
  readonly attempts: number;
  /** The earliest instant a transient retry may run, or `null` for "now". */
  readonly nextAttemptAt: string | null;
  /** The token that owns the current claim, or `null` when the row is not claimed. */
  readonly claimToken: string | null;
  readonly claimedAt: string | null;
  /** The server's refusal when `status` is `failed`. */
  readonly failure: string | null;
  /**
   * The server's own refusal detail, beside the sentence the reader sees.
   *
   * Optional because a row this device wrote before the member existed carries only the
   * sentence; a reader treats that as a refusal whose detail is no longer known.
   */
  readonly failureDetail?: RefusalDetail | null;
}

/** What the server said about one attempt. */
export type SendOutcome =
  | { readonly kind: 'accepted'; readonly report: string }
  | {
      readonly kind: 'refused';
      readonly reason: string;
      readonly detail: RefusalDetail;
    }
  | { readonly kind: 'retry'; readonly reason: string };

/** One in-flight claim, as the store records it. */
export interface ClaimRequest {
  readonly token: string;
  /** The host's timestamp; a store never reads a clock. */
  readonly now: string;
  /** How long a claim is honoured before another claimant may reclaim a crashed attempt. */
  readonly leaseMs: number;
}

/** One row this build could not read, kept with the bytes it was written with. */
export interface QuarantinedSubmission {
  /** The quarantine store's own key, so a user can remove exactly this row. */
  readonly key: number;
  /** Why the row was not read: an unknown payload version or a shape this build refuses. */
  readonly reason: string;
  /** The row exactly as it was found, so a later build (or a download) can still recover it. */
  readonly raw: unknown;
}

/** The storage operations the queue needs, stated so tests can substitute a memory store. */
export interface QueueBackend {
  /** Adds one record; a client id already present is returned untouched. */
  enqueue(entry: QueuedSubmission): Promise<QueuedSubmission>;
  /**
   * Every readable record the store holds.
   *
   * A row this build cannot read is moved to quarantine by this call, never dropped, so a
   * caller that lists and paints cannot lose it between reads.
   */
  list(): Promise<readonly QueuedSubmission[]>;
  /** Every row this build could not read, with the reason it was set aside. */
  quarantined(): Promise<readonly QuarantinedSubmission[]>;
  /**
   * Claims the oldest due record atomically. A record in transient backoff, or claimed under a
   * live lease, is skipped rather than handed to a second claimant.
   */
  claimNext(request: ClaimRequest): Promise<QueuedSubmission | undefined>;
  /** Removes a record claimed under `token`, answering `false` when the token owns none. */
  complete(clientId: string, token: string): Promise<boolean>;
  /** Marks a record refused, clearing its claim. A terminal state; never retried. */
  fail(clientId: string, token: string, reason: string, detail: RefusalDetail): Promise<boolean>;
  /** Returns a record to `queued` with the next permitted attempt. */
  retry(clientId: string, token: string, nextAttemptAt: string): Promise<boolean>;
  /** Clears transient backoff so an `online` event attempts immediately. */
  makeDue(now: string): Promise<void>;
  /**
   * Removes one record from this device, whatever state it is in.
   *
   * This is the user's delete, not the queue's: a `failed` row is terminal and would otherwise
   * stay forever, and a user may also cancel a record that has not been sent yet.
   */
  discard(clientId: string): Promise<boolean>;
  /** Removes every quarantined row, answering how many left the device. */
  discardQuarantined(): Promise<number>;
}

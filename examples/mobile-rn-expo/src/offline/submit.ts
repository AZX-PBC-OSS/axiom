import type {
  EnqueueOutcome,
  OfflineStore,
  StoredDraft,
  StoredReport,
  SubmissionEnvelope,
} from '@azx-pbc/axiom-runtime/cache';

/**
 * The three writes one submit makes, queued before anything is sealed.
 *
 * The queue entry is written first and the report last. A failure therefore leaves either
 * nothing at all or a draft the person can return to; it never leaves a sealed report whose
 * submission was lost, which is what lets the next submit mint a fresh id over work the device
 * already decided. If a later write fails, the queue entry this call inserted is removed again so
 * a submission that cannot be completed does not sit in the queue for a worker to claim.
 */
export type SubmissionStore = Pick<
  OfflineStore,
  'enqueue' | 'saveDraft' | 'saveReport' | 'deleteSubmission'
>;

/** The records one submit writes: its queue entry, its draft and its sealed report. */
export interface SubmissionWrite {
  readonly report: StoredReport;
  readonly draft: StoredDraft;
  readonly submission: SubmissionEnvelope;
}

/** Queues, drafts and seals one submission, compensating the queue entry on a later failure. */
export async function commitSubmission(
  store: SubmissionStore,
  write: SubmissionWrite,
): Promise<EnqueueOutcome> {
  const queued = await store.enqueue(write.submission);
  try {
    await store.saveDraft(write.draft);
    if (!(await store.saveReport(write.report))) {
      throw new Error('the report was not accepted by the cache');
    }
  } catch (error) {
    // An `existing` entry was already queued before this call, so removing it would discard a
    // submission this submit did not add. Only the entry this call inserted is compensated.
    if (queued === 'queued') {
      await store.deleteSubmission(write.submission.submissionId).catch(() => false);
    }
    throw error;
  }
  return queued;
}

import type {
  EnqueueOutcome,
  OfflineStore,
  StoredDraft,
  StoredReport,
  SubmissionEnvelope,
} from '@azx-pbc/axiom-runtime/cache';

/**
 * The three writes one submit makes, ordered so every interruption is recoverable.
 *
 * The draft is written first, then the sealed report, then the queue entry. A draft on its own is
 * the person's answers, a draft and a report with no queue entry are sealed evidence no worker
 * will ever claim, and only the last write makes a submission visible to a sender. Because the
 * queue is last, no interruption, whether a thrown error or the process dying between two writes,
 * can leave a queued row naming a report that was never written. Nothing needs compensating: a
 * draft is what the person resumes, and a sealed report no queue row names is a durable record
 * without a sender, which the host may retire whenever it likes.
 */
export type SubmissionStore = Pick<OfflineStore, 'enqueue' | 'saveDraft' | 'saveReport'>;

/** The records one submit writes: its queue entry, its draft and its sealed report. */
export interface SubmissionWrite {
  readonly report: StoredReport;
  readonly draft: StoredDraft;
  readonly submission: SubmissionEnvelope;
}

/** Drafts, seals and then queues one submission, so its queue entry always names a durable report. */
export async function commitSubmission(
  store: SubmissionStore,
  write: SubmissionWrite,
): Promise<EnqueueOutcome> {
  await store.saveDraft(write.draft);
  if (!(await store.saveReport(write.report))) {
    throw new Error('the report was not accepted by the cache');
  }
  return store.enqueue(write.submission);
}

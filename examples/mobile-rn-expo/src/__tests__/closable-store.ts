import type { OfflineStore } from '@azx-pbc/axiom-runtime/cache';
import type { ClosableOfflineStore } from '../offline/store';

/**
 * The methods of the store handle a case replaces; every other method forwards to the backing.
 */
export type ClosableStoreOverrides = {
  readonly [Method in keyof ClosableOfflineStore]?: ClosableOfflineStore[Method];
};

/**
 * One closable store over a real store, with the methods under test replaced.
 *
 * The screen opens one handle that has an explicit release, so a double has to state the whole
 * surface; writing that surface out per case is what drifts behind a contract addition and buries
 * the behaviour the case is about. This is its one statement: every method asks the backing store
 * unless the case supplies its own, and `close` releases nothing, because the in-memory store it
 * usually backs has no handle to release.
 */
export function closableStore(
  backing: OfflineStore,
  overrides: ClosableStoreOverrides = {},
): ClosableOfflineStore {
  const open: ClosableOfflineStore = {
    readArtifact: (pin) => backing.readArtifact(pin),
    readDatasets: (pins) => backing.readDatasets(pins),
    publish: (request) => backing.publish(request),
    saveDraft: (draft) => backing.saveDraft(draft),
    readDraft: (draftId) => backing.readDraft(draftId),
    deleteDraft: (draftId) => backing.deleteDraft(draftId),
    saveReport: (report) => backing.saveReport(report),
    readReport: (reportId) => backing.readReport(reportId),
    enqueue: (submission) => backing.enqueue(submission),
    readSubmissions: () => backing.readSubmissions(),
    claimNext: (request) => backing.claimNext(request),
    markSent: (claimToken, sentAt) => backing.markSent(claimToken, sentAt),
    deleteSubmission: (submissionId) => backing.deleteSubmission(submissionId),
    requeue: (claimToken) => backing.requeue(claimToken),
    reclaimStale: (request) => backing.reclaimStale(request),
    close: async () => undefined,
  };
  return Object.assign(open, overrides);
}

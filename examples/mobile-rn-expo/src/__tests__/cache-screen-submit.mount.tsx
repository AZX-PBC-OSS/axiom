import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import type { EnqueueOutcome } from '@azx-pbc/axiom-runtime/cache';
import { hostCopy } from '@azx-pbc/axiom-native';
import CacheScreen from '../offline/CacheScreen';
import type { ClosableOfflineStore } from '../offline/CacheScreen';

/**
 * Regression proof for RN Host L8: an in-flight submit disables the submit button and ignores
 * double taps until `commitSubmission` settles, so rapid taps never mint duplicate reports or
 * queue rows.
 */

afterEach(() => {
  cleanup();
});

describe('CacheScreen in-flight submit guard', () => {
  it('disables the submit control while commitSubmission is running and ignores double taps', async () => {
    const backing = new MemoryOfflineStore();
    let enqueueCalls = 0;
    let saveReportCalls = 0;
    let releaseEnqueue: ((outcome: EnqueueOutcome) => void) | undefined;

    const store: ClosableOfflineStore = {
      publish: (input) => backing.publish(input),
      readArtifact: (pin) => backing.readArtifact(pin),
      readDatasets: (pins) => backing.readDatasets(pins),
      saveDraft: (draft) => backing.saveDraft(draft),
      readDraft: (draftId) => backing.readDraft(draftId),
      deleteDraft: (draftId) => backing.deleteDraft(draftId),
      saveReport: async (report) => {
        saveReportCalls += 1;
        return backing.saveReport(report);
      },
      readReport: (reportId) => backing.readReport(reportId),
      enqueue: async (submission) => {
        enqueueCalls += 1;
        const outcome = await backing.enqueue(submission);
        return new Promise<EnqueueOutcome>((resolve) => {
          releaseEnqueue = () => resolve(outcome);
        });
      },
      readSubmissions: () => backing.readSubmissions(),
      claimNext: (request) => backing.claimNext(request),
      markSent: (claimToken, sentAt) => backing.markSent(claimToken, sentAt),
      deleteSubmission: (submissionId) => backing.deleteSubmission(submissionId),
      requeue: (claimToken) => backing.requeue(claimToken),
      reclaimStale: (request) => backing.reclaimStale(request),
      close: async () => undefined,
    };

    const { unmount } = render(<CacheScreen openStore={async () => store} />);
    const submitButton = await screen.findByRole('button', {
      name: hostCopy('en').cacheSubmit(),
    });

    // Double-tap rapidly before the first commit settles.
    fireEvent.click(submitButton);
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(enqueueCalls).toBe(1);
      expect(submitButton.getAttribute('aria-disabled')).toBe('true');
    });

    // A third tap while disabled must still not re-enter commitSubmission.
    fireEvent.click(submitButton);
    expect(enqueueCalls).toBe(1);

    releaseEnqueue?.('queued');

    await waitFor(() => {
      expect(document.querySelector('[data-testid^="cache-status:"]')).not.toBeNull();
      expect(submitButton.getAttribute('aria-disabled')).not.toBe('true');
    });
    expect(enqueueCalls).toBe(1);
    expect(saveReportCalls).toBe(1);
    expect(await backing.readSubmissions()).toHaveLength(1);

    unmount();
  });

  it('surfaces the invalid-form alert via onInvalid when required fields are empty', async () => {
    const backing = new MemoryOfflineStore();
    let enqueueCalls = 0;

    const store: ClosableOfflineStore = {
      publish: (input) => backing.publish(input),
      readArtifact: (pin) => backing.readArtifact(pin),
      readDatasets: (pins) => backing.readDatasets(pins),
      saveDraft: (draft) => backing.saveDraft(draft),
      readDraft: (draftId) => backing.readDraft(draftId),
      deleteDraft: (draftId) => backing.deleteDraft(draftId),
      saveReport: (report) => backing.saveReport(report),
      readReport: (reportId) => backing.readReport(reportId),
      enqueue: async (submission) => {
        enqueueCalls += 1;
        return backing.enqueue(submission);
      },
      readSubmissions: () => backing.readSubmissions(),
      claimNext: (request) => backing.claimNext(request),
      markSent: (claimToken, sentAt) => backing.markSent(claimToken, sentAt),
      deleteSubmission: (submissionId) => backing.deleteSubmission(submissionId),
      requeue: (claimToken) => backing.requeue(claimToken),
      reclaimStale: (request) => backing.reclaimStale(request),
      close: async () => undefined,
    };

    const { unmount } = render(<CacheScreen openStore={async () => store} />);
    const submitButton = await screen.findByRole('button', {
      name: hostCopy('en').cacheSubmit(),
    });

    // Clear the required customer name so the form verdict is not SUBMIT.
    const customerInput = screen.getByDisplayValue('Ada');
    fireEvent.change(customerInput, { target: { value: '' } });
    fireEvent.blur(customerInput);

    fireEvent.click(submitButton);

    await waitFor(() => {
      const alert = document.querySelector('[data-testid="cache-submit-invalid"]');
      expect(alert).not.toBeNull();
      expect(alert?.textContent).toBe(hostCopy('en').cacheSubmitInvalid());
      expect(submitButton.getAttribute('aria-disabled')).not.toBe('true');
    });
    expect(enqueueCalls).toBe(0);
    expect(document.querySelector('[data-testid^="cache-status:"]')).toBeNull();
    expect(await backing.readSubmissions()).toHaveLength(0);

    unmount();
  });

  it('shows the write-failure alert on commitSubmission rejection and allows a clean retry', async () => {
    const backing = new MemoryOfflineStore();
    let enqueueCalls = 0;

    const store: ClosableOfflineStore = {
      publish: (input) => backing.publish(input),
      readArtifact: (pin) => backing.readArtifact(pin),
      readDatasets: (pins) => backing.readDatasets(pins),
      saveDraft: (draft) => backing.saveDraft(draft),
      readDraft: (draftId) => backing.readDraft(draftId),
      deleteDraft: (draftId) => backing.deleteDraft(draftId),
      saveReport: (report) => backing.saveReport(report),
      readReport: (reportId) => backing.readReport(reportId),
      enqueue: async (submission) => {
        enqueueCalls += 1;
        if (enqueueCalls === 1) {
          throw new Error('SQLITE_BUSY');
        }
        return backing.enqueue(submission);
      },
      readSubmissions: () => backing.readSubmissions(),
      claimNext: (request) => backing.claimNext(request),
      markSent: (claimToken, sentAt) => backing.markSent(claimToken, sentAt),
      deleteSubmission: (submissionId) => backing.deleteSubmission(submissionId),
      requeue: (claimToken) => backing.requeue(claimToken),
      reclaimStale: (request) => backing.reclaimStale(request),
      close: async () => undefined,
    };

    const { unmount } = render(<CacheScreen openStore={async () => store} />);
    const submitButton = await screen.findByRole('button', {
      name: hostCopy('en').cacheSubmit(),
    });

    // First attempt rejects inside commitSubmission.
    fireEvent.click(submitButton);

    await waitFor(() => {
      const alert = document.querySelector('[data-testid="cache-submit-failure"]');
      expect(alert).not.toBeNull();
      expect(alert?.textContent).toBe(hostCopy('en').cacheSubmitWriteFailed());
      expect(submitButton.getAttribute('aria-disabled')).not.toBe('true');
    });
    expect(document.querySelector('[data-testid^="cache-status:"]')).toBeNull();
    expect(await backing.readSubmissions()).toHaveLength(0);

    // Second attempt retries cleanly and succeeds.
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(document.querySelector('[data-testid^="cache-status:"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="cache-submit-failure"]')).toBeNull();
      expect(submitButton.getAttribute('aria-disabled')).not.toBe('true');
    });
    expect(enqueueCalls).toBe(2);
    expect(await backing.readSubmissions()).toHaveLength(1);

    unmount();
  });
});

import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { MemoryOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import { commitSubmission } from '../offline/submit';
import type { SubmissionStore, SubmissionWrite } from '../offline/submit';

/**
 * The submit path's three writes, ordered so neither a failure nor a process death can leave a
 * queued submission whose sealed report was never written.
 *
 * The store here is the `OfflineStore` surface the path uses, not a SQLite connection: the defect
 * is about the order and what each interruption leaves behind, which is the same fact whichever
 * medium the host implements.
 */

const ARTIFACT: CompiledSchema = {
  schemaId: 's_offline_submit',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [],
};

const REPORT = evaluate(ARTIFACT, { values: {} });
const SEALED_AT = '2026-09-01T09:00:00.000Z';

const WRITE: SubmissionWrite = {
  report: {
    reportId: 'report_1',
    schemaId: ARTIFACT.schemaId,
    schemaVersion: ARTIFACT.schemaVersion,
    reportHash: REPORT.reportHash,
    report: REPORT,
    sealedAt: SEALED_AT,
  },
  draft: {
    draftId: 's_offline_submit_draft',
    schemaId: ARTIFACT.schemaId,
    schemaVersion: ARTIFACT.schemaVersion,
    values: {},
    rowKeys: {},
    updatedAt: SEALED_AT,
  },
  submission: {
    submissionId: 'submission_report_1',
    schemaId: ARTIFACT.schemaId,
    schemaVersion: ARTIFACT.schemaVersion,
    artifactSha256: '0'.repeat(64),
    reportId: 'report_1',
    reportHash: REPORT.reportHash,
    payload: {},
    queuedAt: SEALED_AT,
  },
};

/** A store that records the writes it reaches, so the order is observable. */
function recordingStore(
  steps: {
    readonly saveDraft: () => Promise<void>;
    readonly saveReport: () => Promise<boolean>;
    readonly enqueue: () => Promise<'queued' | 'existing'>;
  },
  calls: string[],
): SubmissionStore {
  return {
    saveDraft: async () => {
      calls.push('saveDraft');
      await steps.saveDraft();
    },
    saveReport: async () => {
      calls.push('saveReport');
      return steps.saveReport();
    },
    enqueue: async () => {
      calls.push('enqueue');
      return steps.enqueue();
    },
  };
}

describe('the offline submit path', () => {
  it('writes the draft, the sealed report and then the queue entry on success', async () => {
    const calls: string[] = [];
    const store = recordingStore(
      {
        saveDraft: async () => undefined,
        saveReport: async () => true,
        enqueue: async () => 'queued',
      },
      calls,
    );

    await expect(commitSubmission(store, WRITE)).resolves.toBe('queued');
    expect(calls).toEqual(['saveDraft', 'saveReport', 'enqueue']);
  });

  it('never queues a submission whose sealed report was refused', async () => {
    const memory = new MemoryOfflineStore();
    const store: SubmissionStore = {
      saveDraft: (draft) => memory.saveDraft(draft),
      saveReport: async () => false,
      enqueue: (submission) => memory.enqueue(submission),
    };

    await expect(commitSubmission(store, WRITE)).rejects.toThrow(
      'the report was not accepted by the cache',
    );
    await expect(memory.readSubmissions()).resolves.toEqual([]);
    // The answers survive the refused submit, so the person can fix the record and send it again.
    await expect(memory.readDraft(WRITE.draft.draftId)).resolves.toEqual(WRITE.draft);
  });

  it('stops before sealing a report when the draft cannot be written', async () => {
    const calls: string[] = [];
    const store = recordingStore(
      {
        saveDraft: async () => {
          throw new Error('the disk is full');
        },
        saveReport: async () => true,
        enqueue: async () => 'queued',
      },
      calls,
    );

    await expect(commitSubmission(store, WRITE)).rejects.toThrow('the disk is full');
    expect(calls).toEqual(['saveDraft']);
  });

  it('leaves the sealed report durable when the queue write fails', async () => {
    const memory = new MemoryOfflineStore();
    const store: SubmissionStore = {
      saveDraft: (draft) => memory.saveDraft(draft),
      saveReport: (report) => memory.saveReport(report),
      enqueue: async () => {
        throw new Error('the queue is unavailable');
      },
    };

    await expect(commitSubmission(store, WRITE)).rejects.toThrow('the queue is unavailable');
    await expect(memory.readSubmissions()).resolves.toEqual([]);
    await expect(memory.readReport(WRITE.report.reportId)).resolves.toEqual(WRITE.report);
  });

  it('reports an existing queue entry without writing the submission twice', async () => {
    const calls: string[] = [];
    const store = recordingStore(
      {
        saveDraft: async () => undefined,
        saveReport: async () => true,
        enqueue: async () => 'existing',
      },
      calls,
    );

    await expect(commitSubmission(store, WRITE)).resolves.toBe('existing');
    expect(calls).toEqual(['saveDraft', 'saveReport', 'enqueue']);
  });
});

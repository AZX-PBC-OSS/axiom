import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { commitSubmission } from '../offline/submit';
import type { SubmissionStore, SubmissionWrite } from '../offline/submit';

/**
 * The submit path's three writes, ordered so a failure cannot strand a sealed report.
 *
 * The store here is the `OfflineStore` surface the path uses, not a SQLite connection: the defect
 * is about the order and the compensation, which is the same fact whichever medium the host
 * implements.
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

describe('the offline submit path', () => {
  it('writes the queue entry, the draft and the report in that order on success', async () => {
    const calls: string[] = [];
    const store: SubmissionStore = {
      enqueue: async () => {
        calls.push('enqueue');
        return 'queued';
      },
      saveDraft: async () => {
        calls.push('saveDraft');
      },
      saveReport: async () => {
        calls.push('saveReport');
        return true;
      },
      deleteSubmission: async () => {
        calls.push('deleteSubmission');
        return true;
      },
    };

    await expect(commitSubmission(store, WRITE)).resolves.toBe('queued');
    expect(calls).toEqual(['enqueue', 'saveDraft', 'saveReport']);
  });

  it('leaves no report and no draft when the queue rejects', async () => {
    const calls: string[] = [];
    const store: SubmissionStore = {
      enqueue: async () => {
        calls.push('enqueue');
        throw new Error('the queue is unavailable');
      },
      saveDraft: async () => {
        calls.push('saveDraft');
      },
      saveReport: async () => {
        calls.push('saveReport');
        return true;
      },
      deleteSubmission: async () => {
        calls.push('deleteSubmission');
        return true;
      },
    };

    await expect(commitSubmission(store, WRITE)).rejects.toThrow('the queue is unavailable');
    // The report is sealed last, so a queue failure cannot leave one behind, and no draft was
    // written either: the whole submit is still ahead of the person to retry.
    expect(calls).toEqual(['enqueue']);
  });

  it('removes the entry it queued when the report is not accepted', async () => {
    const calls: string[] = [];
    const store: SubmissionStore = {
      enqueue: async () => {
        calls.push('enqueue');
        return 'queued';
      },
      saveDraft: async () => {
        calls.push('saveDraft');
      },
      saveReport: async () => {
        calls.push('saveReport');
        return false;
      },
      deleteSubmission: async (submissionId) => {
        calls.push(`deleteSubmission:${submissionId}`);
        return true;
      },
    };

    await expect(commitSubmission(store, WRITE)).rejects.toThrow(
      'the report was not accepted by the cache',
    );
    expect(calls).toEqual([
      'enqueue',
      'saveDraft',
      'saveReport',
      'deleteSubmission:submission_report_1',
    ]);
  });

  it('keeps a queue entry it did not insert', async () => {
    const calls: string[] = [];
    const store: SubmissionStore = {
      enqueue: async () => {
        calls.push('enqueue');
        return 'existing';
      },
      saveDraft: async () => {
        calls.push('saveDraft');
      },
      saveReport: async () => {
        calls.push('saveReport');
        return false;
      },
      deleteSubmission: async () => {
        calls.push('deleteSubmission');
        return true;
      },
    };

    await expect(commitSubmission(store, WRITE)).rejects.toThrow(
      'the report was not accepted by the cache',
    );
    expect(calls).toEqual(['enqueue', 'saveDraft', 'saveReport']);
  });
});

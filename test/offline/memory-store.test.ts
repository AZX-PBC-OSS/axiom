import { canonicalHash } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import { MemoryOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import type { ArtifactPin } from '@azx-pbc/axiom-runtime/cache';
import { describe, expect, it } from 'vitest';

/**
 * The reference `OfflineStore`, exercised where a host would use it: a test.
 *
 * It is not the offline proof. `offline-sql.test.ts` is, because only a file that closes and
 * reopens can show a draft survived. This case keeps the reference implementation honest so a
 * host that reads it — or a test that swaps it for SQLite — does not find a second, divergent
 * meaning of publish, a claim or a token guard.
 */

const TABLE: LookupTableDocument = {
  tableId: 't_memory',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['one', 'two'],
};

const ARTIFACT: CompiledSchema = {
  schemaId: 's_memory_store',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_choice', primitive: 'string', control: 'text' }],
  datasets: [
    { tableId: TABLE.tableId, tableVersion: TABLE.tableVersion, sha256: canonicalHash(TABLE) },
  ],
};

const ARTIFACT_PIN: ArtifactPin = {
  artifactId: ARTIFACT.schemaId,
  artifactVersion: ARTIFACT.schemaVersion,
  sha256: canonicalHash(ARTIFACT),
};

describe('the reference store', () => {
  it('publishes, reads by pin, guards a token, and keeps a draft', async () => {
    const store = new MemoryOfflineStore();
    const published = await store.publish({
      artifact: ARTIFACT,
      expectedSha256: ARTIFACT_PIN.sha256,
      datasets: [TABLE],
    });
    expect(published).toMatchObject({ kind: 'published' });
    if (published.kind !== 'published') throw new Error('the publication was refused');
    expect(published.datasets.map((dataset) => dataset.tableId)).toEqual(['t_memory']);

    const artifact = await store.readArtifact(ARTIFACT_PIN);
    expect(artifact?.sha256).toBe(ARTIFACT_PIN.sha256);
    const datasets = await store.readDatasets([
      { tableId: TABLE.tableId, tableVersion: TABLE.tableVersion, sha256: canonicalHash(TABLE) },
    ]);
    expect(datasets).toHaveLength(1);
    expect(datasets[0]?.document).toBe(TABLE);

    await store.saveDraft({
      draftId: 'draft_one',
      schemaId: ARTIFACT.schemaId,
      schemaVersion: ARTIFACT.schemaVersion,
      values: { f_choice: 'one' },
      rowKeys: {},
      updatedAt: '2026-09-01T09:00:00.000Z',
    });
    expect((await store.readDraft('draft_one'))?.values).toEqual({ f_choice: 'one' });
    expect(await store.deleteDraft('draft_one')).toBe(true);
    expect(await store.readDraft('draft_one')).toBeUndefined();

    const submission = {
      submissionId: 'sub_one',
      schemaId: ARTIFACT.schemaId,
      schemaVersion: ARTIFACT.schemaVersion,
      artifactSha256: ARTIFACT_PIN.sha256,
      reportId: 'report_one',
      reportHash: 'a'.repeat(64),
      payload: { values: { f_choice: 'one' } },
      queuedAt: '2026-09-01T09:00:00.000Z',
      principal: 'principal-a',
    } as const;
    expect(await store.enqueue(submission)).toBe('queued');
    expect(await store.enqueue(submission)).toBe('existing');
    expect(await store.readSubmissions()).toEqual([{ status: 'queued', submission }]);

    const claim = await store.claimNext({
      claimant: 'worker',
      claimToken: 'token_one',
      claimedAt: '2026-09-01T09:00:01.000Z',
    });
    expect(claim?.submission.submissionId).toBe('sub_one');
    expect(claim?.submission.principal).toBe('principal-a');
    expect(await store.readSubmissions()).toEqual([
      {
        status: 'claimed',
        submission,
        claimant: 'worker',
        claimedAt: '2026-09-01T09:00:01.000Z',
      },
    ]);
    expect(
      await store.claimNext({
        claimant: 'other',
        claimToken: 'token_two',
        claimedAt: '2026-09-01T09:00:02.000Z',
      }),
    ).toBeUndefined();
    expect(await store.markSent('token_two', '2026-09-01T09:00:03.000Z')).toBe(false);
    expect(await store.markSent('token_one', '2026-09-01T09:00:03.000Z')).toBe(true);
    expect(await store.readSubmissions()).toEqual([
      {
        status: 'sent',
        submission,
        sentAt: '2026-09-01T09:00:03.000Z',
      },
    ]);
    expect(await store.requeue('token_one')).toBe(false);
    // A sent row is never reopened by stale-claim recovery.
    expect(await store.reclaimStale({ staleBefore: '2026-09-01T10:00:00.000Z' })).toEqual([]);
    // The host deletes a sent row after acknowledgement; the store answers whether it held one.
    expect(await store.deleteSubmission('sub_one')).toBe(true);
    expect(await store.deleteSubmission('sub_one')).toBe(false);
  });
});

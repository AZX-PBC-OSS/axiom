import { describe, expect, it } from 'vitest';
import { MemoryOfflineStore } from '@azx-pbc/axiom-runtime/cache';

/**
 * Fuzz finding: one claim token could own two queue rows.
 *
 * Found by `test/systematic/offline-queue.test.ts` at seed 20261124, runs 2. The shrunk input
 * is the two-step sequence below: enqueue `s0`, then claim it twice with token `t0`. Before the
 * fix the second claim returned a second row (the queue held one), and the first `markSent`/
 * `requeue` always finished the first match — leaving the second row claimed forever with no
 * token that could complete it.
 *
 * The minimal input, as it appeared in the generated case:
 *
 *   [{"kind":"enqueue","id":"s0"},{"kind":"claim","token":"t0"}]
 *
 * with the second claim made by the same token. The reference store and both SQLite adapters
 * answer the second claim with `undefined` (guarded in SQL via `NOT EXISTS` alongside the
 * `claim_token TEXT UNIQUE` schema invariant).
 */

describe('an offline claim token', () => {
  it('owns at most one queued submission', async () => {
    const store = new MemoryOfflineStore();
    const envelope = {
      submissionId: 's0',
      schemaId: 's_regression',
      schemaVersion: 1,
      artifactSha256: 'a'.repeat(64),
      reportId: 'report-s0',
      reportHash: 'b'.repeat(64),
      payload: { values: { f_choice: 'one' } },
      queuedAt: '2026-09-01T09:00:00.000Z',
    } as const;
    expect(await store.enqueue(envelope)).toBe('queued');
    expect(await store.enqueue(envelope)).toBe('existing');
    const first = await store.claimNext({
      claimant: 'worker',
      claimToken: 't0',
      claimedAt: '2026-09-01T09:00:01.000Z',
    });
    expect(first?.submission.submissionId).toBe('s0');
    const second = await store.claimNext({
      claimant: 'worker',
      claimToken: 't0',
      claimedAt: '2026-09-01T09:00:02.000Z',
    });
    expect(second).toBeUndefined();
    expect(await store.markSent('t0', '2026-09-01T09:00:03.000Z')).toBe(true);
    expect(await store.requeue('t0')).toBe(false);
    expect(
      await store.claimNext({
        claimant: 'other',
        claimToken: 't1',
        claimedAt: '2026-09-01T09:00:04.000Z',
      }),
    ).toBeUndefined();
  });
});

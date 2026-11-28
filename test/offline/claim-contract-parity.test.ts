import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import type { EvaluationReport } from '@azx-pbc/axiom-runtime';
import type { OfflineStore, StoredReport, SubmissionEnvelope } from '@azx-pbc/axiom-runtime/cache';
import { MemoryOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import { afterAll, describe, expect, it } from 'vitest';
import { SqliteOfflineStore } from './sqlite-store.js';

/**
 * One contract, asked of both Node-side stores (`MemoryOfflineStore` and `SqliteOfflineStore`);
 * `test/offline/device-store-parity.test.ts` asks the same questions of `SqliteDeviceStore`.
 *
 * Every store must agree on colliding claim tokens (returning `undefined`, never throwing),
 * oldest-first claim ordering by `(queuedAt, submissionId)`, seal verification before idempotency
 * in `saveReport`, queue enumeration via `readSubmissions()`, host-timestamped stale-claim
 * recovery via `reclaimStale()`, and persisted `principal` authority.
 */

const AT = '2026-09-01T09:00:00.000Z';

function envelopeOf(
  submissionId: string,
  overrides: Partial<SubmissionEnvelope> = {},
): SubmissionEnvelope {
  return {
    submissionId,
    schemaId: 's_claim_parity',
    schemaVersion: 1,
    artifactSha256: 'a'.repeat(64),
    reportId: `report-${submissionId}`,
    reportHash: 'b'.repeat(64),
    payload: { values: { f_choice: 'one' } },
    queuedAt: AT,
    principal: 'principal-a',
    ...overrides,
  };
}

/** A report body the runtime's own seal accepts: `reportHash` over the body without it. */
function sealedReport(): EvaluationReport {
  const body: Omit<EvaluationReport, 'reportHash'> = {
    schemaId: 's_claim_parity',
    schemaVersion: 1,
    exprVersion: 1,
    behaviorHash: 'c'.repeat(64),
    status: 'PASS',
    accessVersion: 0,
    access: [],
    rules: [],
    diagnostics: [],
    lookups: [],
  };
  return { ...body, reportHash: canonicalHash(body) };
}

const scratchRoot = mkdtempSync(path.join(tmpdir(), 'axiom-offline-parity-'));
const openDatabases: DatabaseSync[] = [];
let databaseCount = 0;

function nextDatabasePath(prefix: string): string {
  databaseCount += 1;
  return path.join(scratchRoot, `${prefix}-${String(databaseCount)}.db`);
}

async function openSqliteStore(file = nextDatabasePath('parity')): Promise<{
  readonly store: OfflineStore;
  readonly close: () => Promise<void>;
}> {
  const db = new DatabaseSync(file, { timeout: 5_000 });
  openDatabases.push(db);
  const store = new SqliteOfflineStore(db);
  store.migrate();
  return {
    store,
    close: async () => {
      db.close();
    },
  };
}

afterAll(() => {
  for (const db of openDatabases.splice(0)) {
    try {
      db.close();
    } catch {
      // A case that already closed its database is normal.
    }
  }
  rmSync(scratchRoot, { recursive: true, force: true });
});

const STORES: readonly { readonly name: string; readonly open: () => Promise<OfflineStore> }[] = [
  { name: 'MemoryOfflineStore', open: async () => new MemoryOfflineStore() },
  { name: 'SqliteOfflineStore', open: async () => (await openSqliteStore()).store },
];

const DURABLE_STORES: readonly {
  readonly name: string;
  readonly openAt: (file: string) => Promise<{
    readonly store: OfflineStore;
    readonly close: () => Promise<void>;
  }>;
}[] = [{ name: 'SqliteOfflineStore', openAt: openSqliteStore }];

describe('a claim token that already owns a claim', () => {
  it.each(STORES)('is answered undefined by $name', async ({ open }) => {
    const store = await open();
    // Two queued rows, so the second call has a row it *could* claim. Without the second row a
    // `undefined` answer would prove nothing: an empty queue answers `undefined` too.
    expect(await store.enqueue(envelopeOf('s0'))).toBe('queued');
    expect(await store.enqueue(envelopeOf('s1'))).toBe('queued');

    const first = await store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT });
    expect(first?.submission.submissionId).toBe('s0');

    await expect(
      store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT }),
    ).resolves.toBeUndefined();
    // The row this token does not own is still queued for the next claimant.
    const other = await store.claimNext({ claimant: 'other', claimToken: 't1', claimedAt: AT });
    expect(other?.submission.submissionId).toBe('s1');
  });
});

describe('the order a claim follows', () => {
  it.each(STORES)(
    'claims the oldest queued submission by queue time in $name',
    async ({ open }) => {
      const store = await open();
      // Queued in the opposite order to the queue times the host states, which is what a device
      // draining records it recovered from an earlier run does.
      expect(
        await store.enqueue(envelopeOf('s_later', { queuedAt: '2026-09-01T09:00:05.000Z' })),
      ).toBe('queued');
      expect(
        await store.enqueue(envelopeOf('s_earlier', { queuedAt: '2026-09-01T09:00:01.000Z' })),
      ).toBe('queued');

      const claim = await store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT });
      expect(claim?.submission.submissionId).toBe('s_earlier');
    },
  );

  it.each(STORES)('breaks equal queue times by submissionId in $name', async ({ open }) => {
    const store = await open();
    expect(await store.enqueue(envelopeOf('s_b', { queuedAt: AT }))).toBe('queued');
    expect(await store.enqueue(envelopeOf('s_a', { queuedAt: AT }))).toBe('queued');

    const claim = await store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT });
    expect(claim?.submission.submissionId).toBe('s_a');
  });
});

describe('a report whose seal no longer describes its body', () => {
  it.each(STORES)('is refused at a held id by $name', async ({ open }) => {
    const store = await open();
    const sealed = sealedReport();
    const held: StoredReport = {
      reportId: 'r1',
      schemaId: sealed.schemaId,
      schemaVersion: sealed.schemaVersion,
      reportHash: sealed.reportHash,
      report: sealed,
      sealedAt: AT,
    };
    expect(await store.saveReport(held)).toBe(true);

    // The same store key and the same recorded digest, over a body that digest no longer
    // describes. `saveReport` promises the digest is checked against the body, so the answer is
    // `false` from every implementation of the contract.
    const edited: EvaluationReport = { ...sealed, status: 'FAIL' };
    await expect(
      store.saveReport({ ...held, report: edited, reportHash: sealed.reportHash }),
    ).resolves.toBe(false);
  });
});

describe('submission enumeration and dead-claimant recovery (C-07)', () => {
  it.each(STORES)(
    'enumerates submissions in queue order without leaking claim tokens in $name',
    async ({ open }) => {
      const store = await open();
      await store.enqueue(
        envelopeOf('s_b', { queuedAt: '2026-09-01T09:00:05.000Z', principal: 'principal-b' }),
      );
      await store.enqueue(
        envelopeOf('s_a', { queuedAt: '2026-09-01T09:00:01.000Z', principal: 'principal-a' }),
      );
      await store.enqueue(
        envelopeOf('s_c', { queuedAt: '2026-09-01T09:00:02.000Z', principal: 'principal-c' }),
      );

      const claimed = await store.claimNext({
        claimant: 'worker-1',
        claimToken: 'secret-token-1',
        claimedAt: '2026-09-01T09:00:10.000Z',
      });
      expect(claimed?.submission.submissionId).toBe('s_a');

      const sentClaim = await store.claimNext({
        claimant: 'worker-2',
        claimToken: 'secret-token-2',
        claimedAt: '2026-09-01T09:00:11.000Z',
      });
      expect(sentClaim?.submission.submissionId).toBe('s_c');
      expect(await store.markSent('secret-token-2', '2026-09-01T09:00:12.000Z')).toBe(true);

      const listed = await store.readSubmissions();
      expect(listed).toEqual([
        {
          status: 'claimed',
          submission: envelopeOf('s_a', {
            queuedAt: '2026-09-01T09:00:01.000Z',
            principal: 'principal-a',
          }),
          claimant: 'worker-1',
          claimedAt: '2026-09-01T09:00:10.000Z',
        },
        {
          status: 'sent',
          submission: envelopeOf('s_c', {
            queuedAt: '2026-09-01T09:00:02.000Z',
            principal: 'principal-c',
          }),
          sentAt: '2026-09-01T09:00:12.000Z',
        },
        {
          status: 'queued',
          submission: envelopeOf('s_b', {
            queuedAt: '2026-09-01T09:00:05.000Z',
            principal: 'principal-b',
          }),
        },
      ]);
      for (const entry of listed) {
        expect('claimToken' in entry).toBe(false);
      }
    },
  );

  it.each(STORES)(
    'reclaims stale claims by host-supplied timestamp and invalidates dead tokens in $name',
    async ({ open }) => {
      const store = await open();
      await store.enqueue(envelopeOf('s_old', { queuedAt: '2026-09-01T09:00:01.000Z' }));
      await store.enqueue(envelopeOf('s_fresh', { queuedAt: '2026-09-01T09:00:02.000Z' }));
      await store.enqueue(envelopeOf('s_done', { queuedAt: '2026-09-01T09:00:03.000Z' }));

      const oldClaim = await store.claimNext({
        claimant: 'dead-worker',
        claimToken: 't-dead',
        claimedAt: '2026-09-01T09:00:10.000Z',
      });
      expect(oldClaim?.submission.submissionId).toBe('s_old');

      const freshClaim = await store.claimNext({
        claimant: 'live-worker',
        claimToken: 't-live',
        claimedAt: '2026-09-01T09:01:00.000Z',
      });
      expect(freshClaim?.submission.submissionId).toBe('s_fresh');

      const doneClaim = await store.claimNext({
        claimant: 'done-worker',
        claimToken: 't-done',
        claimedAt: '2026-09-01T09:00:05.000Z',
      });
      expect(doneClaim?.submission.submissionId).toBe('s_done');
      expect(await store.markSent('t-done', '2026-09-01T09:00:06.000Z')).toBe(true);

      // Exact boundary: `claimedAt === staleBefore` is NOT stale (strictly `<`).
      expect(await store.reclaimStale({ staleBefore: '2026-09-01T09:00:10.000Z' })).toEqual([]);

      // Targeted reclaim on a fresh row does nothing.
      expect(
        await store.reclaimStale({
          staleBefore: '2026-09-01T09:00:45.000Z',
          submissionId: 's_fresh',
        }),
      ).toEqual([]);

      // Bulk reclaim at 09:00:45 reopens only `s_old`, leaving `s_fresh` claimed and `s_done` sent.
      expect(await store.reclaimStale({ staleBefore: '2026-09-01T09:00:45.000Z' })).toEqual([
        's_old',
      ]);

      // The revived dead claimant cannot finish or requeue using its lost token.
      expect(await store.markSent('t-dead', '2026-09-01T09:02:00.000Z')).toBe(false);
      expect(await store.requeue('t-dead')).toBe(false);

      // A recovered worker can now claim and complete `s_old`.
      const recovered = await store.claimNext({
        claimant: 'recovered-worker',
        claimToken: 't-recovered',
        claimedAt: '2026-09-01T09:01:05.000Z',
      });
      expect(recovered?.submission.submissionId).toBe('s_old');
      expect(await store.markSent('t-recovered', '2026-09-01T09:01:06.000Z')).toBe(true);

      // Targeted reclaim by identity reopens `s_fresh` once its lease expires.
      expect(
        await store.reclaimStale({
          staleBefore: '2026-09-01T09:02:00.000Z',
          submissionId: 's_fresh',
        }),
      ).toEqual(['s_fresh']);
      expect(await store.markSent('t-live', '2026-09-01T09:02:01.000Z')).toBe(false);
    },
  );

  it.each(DURABLE_STORES)(
    'recovers a dead claimant across process restart in $name',
    async ({ openAt }) => {
      const file = nextDatabasePath('restart-reclaim');
      const first = await openAt(file);
      await first.store.enqueue(
        envelopeOf('s_crash', { queuedAt: '2026-09-01T09:00:00.000Z', principal: 'principal-a' }),
      );
      const deadClaim = await first.store.claimNext({
        claimant: 'crashed-worker',
        claimToken: 'lost-token',
        claimedAt: '2026-09-01T09:00:01.000Z',
      });
      expect(deadClaim?.submission.submissionId).toBe('s_crash');
      // Process dies before calling `markSent` or `requeue`, losing `lost-token`.
      await first.close();

      // After restart, a new connection inspects the queue, sees the stale claim, and reopens it.
      const second = await openAt(file);
      try {
        const before = await second.store.readSubmissions();
        expect(before).toEqual([
          {
            status: 'claimed',
            submission: envelopeOf('s_crash', {
              queuedAt: '2026-09-01T09:00:00.000Z',
              principal: 'principal-a',
            }),
            claimant: 'crashed-worker',
            claimedAt: '2026-09-01T09:00:01.000Z',
          },
        ]);
        expect(
          await second.store.reclaimStale({
            staleBefore: '2026-09-01T09:01:00.000Z',
            submissionId: 's_crash',
          }),
        ).toEqual(['s_crash']);

        const reclaimed = await second.store.claimNext({
          claimant: 'restarted-worker',
          claimToken: 'fresh-token',
          claimedAt: '2026-09-01T09:01:01.000Z',
        });
        expect(reclaimed?.submission.submissionId).toBe('s_crash');
        expect(reclaimed?.submission.principal).toBe('principal-a');
        expect(await second.store.markSent('lost-token', '2026-09-01T09:01:02.000Z')).toBe(false);
        expect(await second.store.markSent('fresh-token', '2026-09-01T09:01:02.000Z')).toBe(true);
      } finally {
        await second.close();
      }
    },
  );
});

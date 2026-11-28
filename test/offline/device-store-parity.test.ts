import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { canonicalHash, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { EvaluationReport } from '@azx-pbc/axiom-runtime';
import type { StoredReport, SubmissionEnvelope } from '@azx-pbc/axiom-runtime/cache';
import { afterAll, describe, expect, it } from 'vitest';
import { SqliteDeviceStore } from '../../examples/mobile-rn-expo/src/offline/store.js';
import { wrapNodeSqliteForDeviceStore } from './device-sqlite-adapter.js';

/**
 * Contract parity, crash-restart stale-claim recovery (C-07), and v1-to-v2 principal authority
 * migration (C-08) executed directly against `examples/mobile-rn-expo/src/offline/store.ts`
 * (`SqliteDeviceStore`) over real SQLite files.
 */

const AT = '2026-09-01T09:00:00.000Z';

function envelopeOf(
  submissionId: string,
  overrides: Partial<SubmissionEnvelope> = {},
): SubmissionEnvelope {
  return {
    submissionId,
    schemaId: 's_device_parity',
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

function sealedReport(): EvaluationReport {
  const body: Omit<EvaluationReport, 'reportHash'> = {
    schemaId: 's_device_parity',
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

const scratchRoot = mkdtempSync(path.join(tmpdir(), 'axiom-device-store-'));
const openDatabases: DatabaseSync[] = [];
let databaseCount = 0;

function nextDatabasePath(prefix: string): string {
  databaseCount += 1;
  return path.join(scratchRoot, `${prefix}-${String(databaseCount)}.db`);
}

async function openDeviceStoreOnNode(file = nextDatabasePath('device')): Promise<{
  readonly db: DatabaseSync;
  readonly store: SqliteDeviceStore;
}> {
  const db = new DatabaseSync(file, { timeout: 5_000 });
  openDatabases.push(db);
  const store = new SqliteDeviceStore(wrapNodeSqliteForDeviceStore(db));
  await store.migrate();
  return { db, store };
}

function seedV1Database(file: string): void {
  const db = new DatabaseSync(file, { timeout: 5_000 });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    BEGIN IMMEDIATE;
    CREATE TABLE artifact (
      artifact_id TEXT NOT NULL,
      artifact_version INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      document TEXT NOT NULL,
      PRIMARY KEY (artifact_id, artifact_version)
    ) WITHOUT ROWID;
    CREATE TABLE dataset (
      table_id TEXT NOT NULL,
      table_version INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      document TEXT NOT NULL,
      PRIMARY KEY (table_id, table_version)
    ) WITHOUT ROWID;
    CREATE TABLE draft (
      draft_id TEXT PRIMARY KEY,
      schema_id TEXT NOT NULL,
      schema_version INTEGER NOT NULL,
      values_json TEXT NOT NULL,
      row_keys_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE report (
      report_id TEXT PRIMARY KEY,
      schema_id TEXT NOT NULL,
      schema_version INTEGER NOT NULL,
      report_hash TEXT NOT NULL,
      report_json TEXT NOT NULL,
      sealed_at TEXT NOT NULL
    );
    CREATE TABLE submission_queue (
      submission_id TEXT PRIMARY KEY,
      schema_id TEXT NOT NULL,
      schema_version INTEGER NOT NULL,
      artifact_sha256 TEXT NOT NULL,
      report_id TEXT NOT NULL,
      report_hash TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('queued', 'claimed', 'sent')),
      queued_at TEXT NOT NULL,
      claimed_at TEXT,
      claimed_by TEXT,
      claim_token TEXT UNIQUE,
      sent_at TEXT
    );
    CREATE INDEX submission_queue_pending
      ON submission_queue (status, queued_at, submission_id);
    PRAGMA user_version = 1;
    COMMIT;
  `);
  db.prepare(
    `INSERT INTO submission_queue (
       submission_id, schema_id, schema_version, artifact_sha256, report_id, report_hash,
       payload_json, status, queued_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
  ).run(
    'sub_legacy_v1',
    's_device_parity',
    1,
    'a'.repeat(64),
    'report_legacy_v1',
    'd'.repeat(64),
    canonicalizeRestricted({ values: { f_choice: 'one' } }),
    '2026-09-01T08:00:00.000Z',
  );
  db.close();
}

afterAll(() => {
  for (const db of openDatabases.splice(0)) {
    try {
      db.close();
    } catch {
      // Closing an already closed database is expected after restart tests.
    }
  }
  rmSync(scratchRoot, { recursive: true, force: true });
});

describe('SqliteDeviceStore contract parity', () => {
  it('answers undefined instead of throwing when reusing an active claimToken', async () => {
    const { store } = await openDeviceStoreOnNode();
    expect(await store.enqueue(envelopeOf('s0'))).toBe('queued');
    expect(await store.enqueue(envelopeOf('s1'))).toBe('queued');

    const first = await store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT });
    expect(first?.submission.submissionId).toBe('s0');

    await expect(
      store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT }),
    ).resolves.toBeUndefined();

    const other = await store.claimNext({ claimant: 'other', claimToken: 't1', claimedAt: AT });
    expect(other?.submission.submissionId).toBe('s1');
  });

  it('claims oldest queued submission by (queuedAt, submissionId)', async () => {
    const { store } = await openDeviceStoreOnNode();
    await store.enqueue(envelopeOf('s_later', { queuedAt: '2026-09-01T09:00:05.000Z' }));
    await store.enqueue(envelopeOf('s_earlier_b', { queuedAt: '2026-09-01T09:00:01.000Z' }));
    await store.enqueue(envelopeOf('s_earlier_a', { queuedAt: '2026-09-01T09:00:01.000Z' }));

    const first = await store.claimNext({ claimant: 'worker', claimToken: 't0', claimedAt: AT });
    expect(first?.submission.submissionId).toBe('s_earlier_a');
    const second = await store.claimNext({ claimant: 'worker', claimToken: 't1', claimedAt: AT });
    expect(second?.submission.submissionId).toBe('s_earlier_b');
  });

  it('refuses a tampered report body at a held id in saveReport', async () => {
    const { store } = await openDeviceStoreOnNode();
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

    const edited: EvaluationReport = { ...sealed, status: 'FAIL' };
    await expect(
      store.saveReport({ ...held, report: edited, reportHash: sealed.reportHash }),
    ).resolves.toBe(false);
  });

  it('enumerates submissions and recovers a dead claimant across crash and restart (C-07)', async () => {
    const file = nextDatabasePath('device-crash-reclaim');
    const first = await openDeviceStoreOnNode(file);
    await first.store.enqueue(
      envelopeOf('s_crash', { queuedAt: '2026-09-01T09:00:00.000Z', principal: 'principal-a' }),
    );
    await first.store.enqueue(
      envelopeOf('s_fresh', { queuedAt: '2026-09-01T09:00:02.000Z', principal: 'principal-b' }),
    );

    const deadClaim = await first.store.claimNext({
      claimant: 'crashed-worker',
      claimToken: 'lost-token',
      claimedAt: '2026-09-01T09:00:05.000Z',
    });
    expect(deadClaim?.submission.submissionId).toBe('s_crash');

    const freshClaim = await first.store.claimNext({
      claimant: 'live-worker',
      claimToken: 'live-token',
      claimedAt: '2026-09-01T09:02:00.000Z',
    });
    expect(freshClaim?.submission.submissionId).toBe('s_fresh');
    await first.store.close();

    const second = await openDeviceStoreOnNode(file);
    try {
      const listed = await second.store.readSubmissions();
      expect(listed).toEqual([
        {
          status: 'claimed',
          submission: envelopeOf('s_crash', {
            queuedAt: '2026-09-01T09:00:00.000Z',
            principal: 'principal-a',
          }),
          claimant: 'crashed-worker',
          claimedAt: '2026-09-01T09:00:05.000Z',
        },
        {
          status: 'claimed',
          submission: envelopeOf('s_fresh', {
            queuedAt: '2026-09-01T09:00:02.000Z',
            principal: 'principal-b',
          }),
          claimant: 'live-worker',
          claimedAt: '2026-09-01T09:02:00.000Z',
        },
      ]);
      for (const entry of listed) {
        expect('claimToken' in entry).toBe(false);
      }

      // Exact boundary does not reclaim.
      expect(await second.store.reclaimStale({ staleBefore: '2026-09-01T09:00:05.000Z' })).toEqual(
        [],
      );

      // Reclaim claims strictly earlier than 09:01:00 reopens only `s_crash`.
      expect(await second.store.reclaimStale({ staleBefore: '2026-09-01T09:01:00.000Z' })).toEqual([
        's_crash',
      ]);
      expect(await second.store.markSent('lost-token', '2026-09-01T09:01:05.000Z')).toBe(false);
      expect(await second.store.requeue('lost-token')).toBe(false);

      const recovered = await second.store.claimNext({
        claimant: 'recovered-worker',
        claimToken: 'fresh-token',
        claimedAt: '2026-09-01T09:01:10.000Z',
      });
      expect(recovered?.submission.submissionId).toBe('s_crash');
      expect(recovered?.submission.principal).toBe('principal-a');
      expect(await second.store.markSent('fresh-token', '2026-09-01T09:01:11.000Z')).toBe(true);

      // Targeted reclaim by identity reopens `s_fresh` once stale.
      expect(
        await second.store.reclaimStale({
          staleBefore: '2026-09-01T09:03:00.000Z',
          submissionId: 's_fresh',
        }),
      ).toEqual(['s_fresh']);
    } finally {
      await second.store.close();
    }
  });

  it('migrates schema v1 to v2 without fabricating a principal and enforces principal authority on restart flush (C-08)', async () => {
    const file = nextDatabasePath('device-v1-v2');
    seedV1Database(file);

    const first = await openDeviceStoreOnNode(file);
    const versionRow = first.db.prepare('PRAGMA user_version').get();
    expect(versionRow?.['user_version']).toBe(2);

    // Idempotent second migrate.
    await first.store.migrate();

    await first.store.enqueue(
      envelopeOf('sub_principal_a', {
        queuedAt: '2026-09-01T09:00:00.000Z',
        principal: 'principal-a',
      }),
    );
    await first.store.close();

    // Restart under Principal B's ambient session.
    const ambientPrincipal = 'principal-b';
    const second = await openDeviceStoreOnNode(file);
    try {
      const sent: { readonly submissionId: string; readonly executedAs: string }[] = [];
      const refused: string[] = [];

      let attempt = 0;
      for (;;) {
        attempt += 1;
        const claim = await second.store.claimNext({
          claimant: `flush-${ambientPrincipal}`,
          claimToken: `token-${String(attempt)}`,
          claimedAt: `2026-09-01T10:00:0${String(attempt)}.000Z`,
        });
        if (claim === undefined) break;
        const recorded = claim.submission.principal;
        if (recorded === undefined || recorded.trim() === '') {
          refused.push(claim.submission.submissionId);
          continue;
        }
        sent.push({ submissionId: claim.submission.submissionId, executedAs: recorded });
        expect(await second.store.markSent(claim.claimToken, '2026-09-01T10:01:00.000Z')).toBe(
          true,
        );
      }

      expect(sent).toEqual([{ submissionId: 'sub_principal_a', executedAs: 'principal-a' }]);
      expect(refused).toEqual(['sub_legacy_v1']);
    } finally {
      await second.store.close();
    }
  });

  it('migrates a brand-new SQLite file concurrently from two processes without busy or duplicate-table errors', {
    timeout: 60_000,
  }, async () => {
    const file = nextDatabasePath('device-concurrent-open');
    const runWorker = promisify(execFile);
    const storeUrl = new URL('../../examples/mobile-rn-expo/src/offline/store.ts', import.meta.url)
      .href;
    const adapterUrl = new URL('./device-sqlite-adapter.ts', import.meta.url).href;
    const workerScript = `
import { DatabaseSync } from 'node:sqlite';
import { SqliteDeviceStore } from ${JSON.stringify(storeUrl)};
import { wrapNodeSqliteForDeviceStore } from ${JSON.stringify(adapterUrl)};
const [dbFile] = process.argv.slice(1);
// Bare connection without a JS timeout option proves migrate() configures PRAGMA busy_timeout.
const db = new DatabaseSync(dbFile);
const store = new SqliteDeviceStore(wrapNodeSqliteForDeviceStore(db));
await store.migrate();
const version = db.prepare('PRAGMA user_version').get()?.user_version;
const busyTimeout = db.prepare('PRAGMA busy_timeout').get()?.timeout;
process.stdout.write(JSON.stringify({ version, busyTimeout }));
await store.close();
`;
    const spawn = async (): Promise<unknown> => {
      const { stdout } = await runWorker(
        process.execPath,
        ['--input-type=module', '-e', workerScript, file],
        { timeout: 15_000 },
      );
      return JSON.parse(stdout);
    };

    const [first, second] = await Promise.all([spawn(), spawn()]);
    expect(first).toEqual({ version: 2, busyTimeout: 5000 });
    expect(second).toEqual({ version: 2, busyTimeout: 5000 });
  });

  it('preserves the original SQLite error when a failing statement auto-rolls back the transaction', async () => {
    const db = new DatabaseSync(nextDatabasePath('device-auto-rollback'));
    try {
      db.exec('CREATE TABLE t_rollback (id INTEGER PRIMARY KEY ON CONFLICT ROLLBACK);');
      db.exec('INSERT INTO t_rollback (id) VALUES (1);');
      const wrapped = wrapNodeSqliteForDeviceStore(db);

      await expect(
        wrapped.withExclusiveTransactionAsync(async (txn) => {
          await txn.runAsync('INSERT INTO t_rollback (id) VALUES (1)');
        }),
      ).rejects.toThrow(/UNIQUE constraint failed/);
      expect(db.isTransaction).toBe(false);
    } finally {
      db.close();
    }
  });
});

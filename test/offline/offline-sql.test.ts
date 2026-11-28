import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  canonicalizeRestricted,
  evaluate,
  readArtifact,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import type { ArtifactPin, DatasetPin } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { SqliteOfflineStore } from './sqlite-store.js';

/**
 * The offline proof, over a real SQLite file.
 *
 * The runtime proves that an admitted artifact evaluates reproducibly; it does not prove that the
 * bytes survive a process exit. This file proves the storage half with the platform's own SQLite
 * (`node:sqlite`, no dependency): a committed artifact and its datasets are admitted, a record is
 * evaluated with no network in the graph, the draft and the sealed report are written, the
 * database is closed and reopened, and the queue is claimed exactly once by one of two
 * connections. A digest mismatch is refused at both the store and the admission gate.
 */

const RECORD_DATE = '2026-09-01';
const NOW = '2026-09-01T09:00:00.000Z';

/** The data-bound table the client rule reads; its window covers the record date. */
const PRICE: LookupTableDocument = {
  tableId: 't_price',
  tableVersion: 1,
  binding: 'data',
  kind: 'set',
  values: ['basic', 'plus'],
  effectiveFrom: '2026-01-01',
  effectiveTo: '2027-01-01',
};

/** The same version with different bytes: the republish a version cannot see. */
const REPUBLISHED_PRICE: LookupTableDocument = {
  ...PRICE,
  values: ['basic', 'plus', 'staff'],
};

const DOCUMENT = {
  schemaId: 's_offline_sql',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_service',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.service',
      options: [
        { code: 'basic', labelKey: 'option.basic' },
        { code: 'plus', labelKey: 'option.plus' },
      ],
    },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer', labelKey: 'field.qty' },
  ],
  datasets: [{ tableId: 't_price', tableVersion: 1 }],
  rules: [
    {
      ruleId: 'r_price',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_service',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'validate.price',
      expr: 'in_set(t_price, f_service)',
    },
  ],
  messages: {
    'field.service': { en: 'Service' },
    'option.basic': { en: 'Basic' },
    'option.plus': { en: 'Plus' },
    'field.qty': { en: 'Quantity' },
    'validate.price': { en: 'Choose a priced service.' },
  },
};

function compileFixture(): CompiledSchema {
  const dataset = compileDataset({ format: 'json', text: JSON.stringify(PRICE) });
  if (!dataset.ok) throw new Error(`the fixture table did not compile: ${PRICE.tableId}`);
  const result = compile(JSON.stringify(DOCUMENT), {
    target: 'client',
    datasets: [dataset.dataset.declaration],
  });
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.code} ${entry.path}`).join('\n'));
  }
  return result.schema;
}

const ARTIFACT = compileFixture();
const ARTIFACT_PIN: ArtifactPin = {
  artifactId: ARTIFACT.schemaId,
  artifactVersion: ARTIFACT.schemaVersion,
  sha256: canonicalHash(ARTIFACT),
};
const DATASET_PINS: readonly DatasetPin[] = (ARTIFACT.datasets ?? []).map((ref) => ({
  tableId: ref.tableId,
  tableVersion: ref.tableVersion,
  sha256: ref.sha256,
}));

const RECORD = { values: { f_service: 'basic', f_qty: 4 } };

const scratchRoot = mkdtempSync(path.join(tmpdir(), 'axiom-offline-sql-'));
const openDatabases: DatabaseSync[] = [];

function databasePath(name: string): string {
  return path.join(scratchRoot, `${name}.db`);
}

function open(file: string): DatabaseSync {
  // The busy timeout is the second process's patience: the first writer's transaction is short,
  // and SQLite still needs a stated wait rather than an immediate `SQLITE_BUSY`.
  const db = new DatabaseSync(file, { timeout: 5_000 });
  openDatabases.push(db);
  return db;
}

function migrated(file: string): { readonly db: DatabaseSync; readonly store: SqliteOfflineStore } {
  const db = open(file);
  const store = new SqliteOfflineStore(db);
  store.migrate();
  return { db, store };
}

afterEach(() => {
  for (const db of openDatabases.splice(0)) {
    try {
      db.close();
    } catch {
      // A test that already closed its database is normal; closing twice is not a failure.
    }
  }
});

afterAll(() => {
  rmSync(scratchRoot, { recursive: true, force: true });
});

/**
 * One claim attempt in its own OS process, so the race is SQLite's rather than the event loop's.
 *
 * `-e` makes the child independent of this repository's build and module graph: it opens the
 * same file with the platform's `node:sqlite`, runs the contract's single conditional update,
 * and prints the claimed row or `null`. Two of these started together are two processes.
 */
const CLAIM_WORKER = `
import { DatabaseSync } from 'node:sqlite';
const [file, claimant, token, claimedAt] = process.argv.slice(1);
const db = new DatabaseSync(file, { timeout: 5000 });
const row = db.prepare(\`
  UPDATE submission_queue
     SET status = 'claimed', claimed_at = ?, claimed_by = ?, claim_token = ?
   WHERE submission_id = (
     SELECT submission_id FROM submission_queue
      WHERE status = 'queued'
      ORDER BY queued_at, submission_id
      LIMIT 1
   )
     AND status = 'queued'
     AND NOT EXISTS (
       SELECT 1 FROM submission_queue WHERE claim_token = ?
     )
 RETURNING submission_id
\`).get(claimedAt, claimant, token, token);
process.stdout.write(JSON.stringify(row ?? null));
db.close();
`;

const runClaimWorker = promisify(execFile);

async function claimInProcess(
  file: string,
  claimant: string,
  token: string,
): Promise<string | undefined> {
  const { stdout } = await runClaimWorker(
    process.execPath,
    ['--input-type=module', '-e', CLAIM_WORKER, file, claimant, token, NOW],
    { timeout: 10_000 },
  );
  const parsed: unknown = JSON.parse(stdout);
  if (!isRecord(parsed)) return undefined;
  const submissionId = parsed['submission_id'];
  return typeof submissionId === 'string' ? submissionId : undefined;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function admittedTables(tables: readonly LookupTableDocument[]) {
  return admitOfflineArtifact({
    artifact: ARTIFACT,
    expectedSha256: ARTIFACT_PIN.sha256,
    tables,
    recordDate: RECORD_DATE,
  });
}

describe('a device stores, restarts and still holds the same decision', () => {
  it('publishes atomically, admits offline, survives a reopen, and claims one submission once', async () => {
    const file = databasePath('restart');
    const first = migrated(file);

    // 1. Publish the committed artifact and its datasets. One transaction, so a device either
    //    holds the version with its bytes or holds nothing of it.
    const published = await first.store.publish({
      artifact: ARTIFACT,
      expectedSha256: ARTIFACT_PIN.sha256,
      datasets: [PRICE],
    });
    expect(published.kind).toBe('published');
    if (published.kind !== 'published') throw new Error('the publication was refused');
    expect(published.datasets.map((dataset) => dataset.tableId)).toEqual(['t_price']);

    // 2. Read the bytes back through the store, then admit them exactly as a device would.
    const storedArtifact = await first.store.readArtifact(ARTIFACT_PIN);
    expect(storedArtifact).toBeDefined();
    if (storedArtifact === undefined) throw new Error('the artifact was not stored');
    expect(canonicalizeRestricted(storedArtifact.document)).toBe(canonicalizeRestricted(ARTIFACT));

    const storedDatasets = await first.store.readDatasets(DATASET_PINS);
    expect(storedDatasets).toHaveLength(1);
    const table = storedDatasets[0];
    if (table === undefined) throw new Error('the dataset was not stored');
    expect(table.sha256).toBe(canonicalHash(PRICE));

    expect(
      admitOfflineArtifact({
        artifact: storedArtifact.document,
        expectedSha256: storedArtifact.sha256,
        tables: [table.document],
        recordDate: RECORD_DATE,
      }),
    ).toEqual({ kind: 'admitted' });

    // 3. Evaluate with no network in the graph: the store is the admitted documents, not a fetch.
    const report = evaluate(storedArtifact.document, RECORD, {
      tier: 'client',
      recordDate: RECORD_DATE,
      lookup: new MemoryLookupStore([table.document]),
    });
    expect(report.reportHash).toMatch(/^[0-9a-f]{64}$/);
    expect(report.rules.find((rule) => rule.ruleId === 'r_price')?.status).toBe('PASS');

    // 4. Keep the draft and the sealed report.
    await first.store.saveDraft({
      draftId: 'draft_signup',
      schemaId: ARTIFACT.schemaId,
      schemaVersion: ARTIFACT.schemaVersion,
      values: RECORD.values,
      rowKeys: {},
      updatedAt: NOW,
    });
    expect(
      await first.store.saveReport({
        reportId: 'report_signup',
        schemaId: ARTIFACT.schemaId,
        schemaVersion: ARTIFACT.schemaVersion,
        reportHash: report.reportHash,
        report,
        sealedAt: NOW,
      }),
    ).toBe(true);

    // 5. Queue the submission before the restart, so the queue itself is what survives.
    expect(
      await first.store.enqueue({
        submissionId: 'sub_signup',
        schemaId: ARTIFACT.schemaId,
        schemaVersion: ARTIFACT.schemaVersion,
        artifactSha256: ARTIFACT_PIN.sha256,
        reportId: 'report_signup',
        reportHash: report.reportHash,
        payload: RECORD,
        queuedAt: NOW,
        principal: 'principal-a',
      }),
    ).toBe('queued');

    // 6. Restart: close the connection and reopen the same file. Nothing is passed in memory.
    first.db.close();
    openDatabases.splice(openDatabases.indexOf(first.db), 1);

    const second = migrated(file);
    const restored = await second.store.readDraft('draft_signup');
    expect(restored).toEqual({
      draftId: 'draft_signup',
      schemaId: ARTIFACT.schemaId,
      schemaVersion: ARTIFACT.schemaVersion,
      values: RECORD.values,
      rowKeys: {},
      updatedAt: NOW,
    });

    const restoredReport = await second.store.readReport('report_signup');
    expect(restoredReport?.reportHash).toBe(report.reportHash);
    expect(restoredReport?.report.reportHash).toBe(report.reportHash);

    // The artifact still admits after the restart, from the reopened store alone.
    const reopenedArtifact = await second.store.readArtifact(ARTIFACT_PIN);
    expect(reopenedArtifact).toBeDefined();
    if (reopenedArtifact === undefined) throw new Error('the artifact did not survive the restart');
    expect(
      admitOfflineArtifact({
        artifact: reopenedArtifact.document,
        expectedSha256: reopenedArtifact.sha256,
        tables: (await second.store.readDatasets(DATASET_PINS)).map((dataset) => dataset.document),
        recordDate: RECORD_DATE,
      }),
    ).toEqual({ kind: 'admitted' });

    // 7. The queue survived; prove exactly one claimant wins.
    const third = migrated(file);
    const [left, right] = await Promise.all([
      second.store.claimNext({
        claimant: 'worker-a',
        claimToken: 'token-a',
        claimedAt: NOW,
      }),
      third.store.claimNext({
        claimant: 'worker-b',
        claimToken: 'token-b',
        claimedAt: NOW,
      }),
    ]);
    const claims = [left, right].filter((claim) => claim !== undefined);
    expect(claims).toHaveLength(1);
    const claim = claims[0];
    if (claim === undefined) throw new Error('neither connection claimed the submission');
    expect(claim.submission.reportHash).toBe(report.reportHash);
    expect(claim.submission.payload).toEqual(RECORD);
    expect(claim.submission.principal).toBe('principal-a');

    // The loser cannot complete the winner's claim; the winner can, once.
    const losingToken = claim.claimToken === 'token-a' ? 'token-b' : 'token-a';
    expect(await second.store.markSent(losingToken, NOW)).toBe(false);
    expect(await second.store.markSent(claim.claimToken, NOW)).toBe(true);
    expect(await second.store.markSent(claim.claimToken, NOW)).toBe(false);
    expect(
      await third.store.claimNext({
        claimant: 'worker-c',
        claimToken: 'token-c',
        claimedAt: NOW,
      }),
    ).toBeUndefined();

    // A sent submission is not reopened by requeue either.
    expect(await second.store.requeue(claim.claimToken)).toBe(false);
  });

  it('lets exactly one OS process claim one queued submission', { timeout: 60_000 }, async () => {
    const file = databasePath('process-claim');
    const { store } = migrated(file);
    expect(
      await store.enqueue({
        submissionId: 'sub_process',
        schemaId: ARTIFACT.schemaId,
        schemaVersion: ARTIFACT.schemaVersion,
        artifactSha256: ARTIFACT_PIN.sha256,
        reportId: 'report_process',
        reportHash: 'a'.repeat(64),
        payload: RECORD,
        queuedAt: NOW,
      }),
    ).toBe('queued');

    const [left, right] = await Promise.all([
      claimInProcess(file, 'process-a', 'token-process-a'),
      claimInProcess(file, 'process-b', 'token-process-b'),
    ]);
    const winners = [left, right].filter((submissionId) => submissionId !== undefined);
    expect(winners).toEqual(['sub_process']);

    // The parent connection sees the child's committed claim, so the queue is empty for it.
    expect(
      await store.claimNext({
        claimant: 'parent',
        claimToken: 'token-parent',
        claimedAt: NOW,
      }),
    ).toBeUndefined();
  });

  it('is idempotent for the same bytes and refuses a version taken by different bytes', async () => {
    const { store } = migrated(databasePath('idempotent'));
    expect(
      await store.publish({
        artifact: ARTIFACT,
        expectedSha256: ARTIFACT_PIN.sha256,
        datasets: [PRICE],
      }),
    ).toMatchObject({ kind: 'published' });
    expect(
      await store.publish({
        artifact: ARTIFACT,
        expectedSha256: ARTIFACT_PIN.sha256,
        datasets: [PRICE],
      }),
    ).toMatchObject({ kind: 'published' });

    const changed: CompiledSchema = {
      ...ARTIFACT,
      fields: ARTIFACT.fields.map((field) =>
        field.fieldId === 'f_qty' ? { ...field, labelKey: 'field.quantity' } : field,
      ),
      messages: {
        ...ARTIFACT.messages,
        'field.quantity': { en: 'Quantity (changed)' },
      },
    };
    expect(
      await store.publish({
        artifact: changed,
        expectedSha256: canonicalHash(changed),
        datasets: [PRICE],
      }),
    ).toMatchObject({ kind: 'refused', reason: 'artifact_conflict' });
  });
});

describe('a stale artifact is refused, not evaluated', () => {
  it('refuses a publication whose document is not the pinned digest', async () => {
    const { store } = migrated(databasePath('stale-publish'));
    const refused = await store.publish({
      artifact: ARTIFACT,
      expectedSha256: '0'.repeat(64),
      datasets: [PRICE],
    });
    expect(refused).toMatchObject({
      kind: 'refused',
      reason: 'artifact_digest_mismatch',
      expected: '0'.repeat(64),
      actual: ARTIFACT_PIN.sha256,
    });
    // Nothing was written: the refused transaction is not observable.
    expect(await store.readArtifact(ARTIFACT_PIN)).toBeUndefined();
    expect(await store.readDatasets(DATASET_PINS)).toEqual([]);
  });

  it('refuses a dataset whose bytes are not the digest the artifact pins', async () => {
    const { store } = migrated(databasePath('stale-dataset'));
    expect(
      await store.publish({
        artifact: ARTIFACT,
        expectedSha256: ARTIFACT_PIN.sha256,
        datasets: [REPUBLISHED_PRICE],
      }),
    ).toMatchObject({
      kind: 'refused',
      reason: 'dataset_digest_mismatch',
      tables: [{ tableId: 't_price', tableVersion: 1 }],
    });
  });

  it('refuses to serve bytes edited outside the store, and admission refuses them if bypassed', async () => {
    const file = databasePath('tampered');
    const { db, store } = migrated(file);
    await store.publish({
      artifact: ARTIFACT,
      expectedSha256: ARTIFACT_PIN.sha256,
      datasets: [PRICE],
    });

    // An editor that writes the row without going through `publish` leaves the recorded digest
    // describing bytes that are no longer there. The store refuses them at the read.
    const tampered: CompiledSchema = {
      ...ARTIFACT,
      fields: ARTIFACT.fields.map((field) =>
        field.fieldId === 'f_qty' ? { ...field, labelKey: 'field.qty.tampered' } : field,
      ),
    };
    db.prepare(
      'UPDATE artifact SET document = ? WHERE artifact_id = ? AND artifact_version = ?',
    ).run(canonicalizeRestricted(tampered), ARTIFACT.schemaId, ARTIFACT.schemaVersion);
    await expect(store.readArtifact(ARTIFACT_PIN)).rejects.toThrow(/does not hash to its digest/);

    // A host that reads the raw text and hands it to `admitOfflineArtifact` is refused by the
    // gate itself, with both digests. This is the door the evaluation path trusts.
    const row = db
      .prepare('SELECT document FROM artifact WHERE artifact_id = ? AND artifact_version = ?')
      .get(ARTIFACT.schemaId, ARTIFACT.schemaVersion);
    if (row === undefined) throw new Error('the tampered artifact row disappeared');
    const text = row['document'];
    if (typeof text !== 'string') throw new Error('the stored document is not text');
    const read = readArtifact(parseRestrictedJson(text));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(
      admitOfflineArtifact({
        artifact: read.artifact,
        expectedSha256: ARTIFACT_PIN.sha256,
        tables: [PRICE],
        recordDate: RECORD_DATE,
      }),
    ).toMatchObject({ kind: 'refused', reason: 'artifact_hash' });

    // The correct artifact still admits; the tampering changed bytes, not the pinned identity.
    expect(admittedTables([PRICE])).toEqual({ kind: 'admitted' });
  });
});

/** Seeds a genuine schema version 1 SQLite database with one queued submission (no principal). */
function seedV1Database(file: string): void {
  const db = open(file);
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
    ARTIFACT.schemaId,
    ARTIFACT.schemaVersion,
    ARTIFACT_PIN.sha256,
    'report_legacy_v1',
    'd'.repeat(64),
    canonicalizeRestricted(RECORD),
    '2026-09-01T08:00:00.000Z',
  );
  db.close();
  openDatabases.splice(openDatabases.indexOf(db), 1);
}

describe('schema v1 to v2 migration and persisted principal authority (C-08)', () => {
  it('migrates a v1 queue to v2 without fabricating a principal', async () => {
    const file = databasePath('v1-to-v2-sqlite');
    seedV1Database(file);

    const db = open(file);
    const store = new SqliteOfflineStore(db);
    store.migrate();

    const versionRow = db.prepare('PRAGMA user_version').get();
    expect(versionRow?.['user_version']).toBe(2);

    // Re-migrating an already-v2 file is idempotent.
    store.migrate();

    // The pre-v2 row survives with `principal` omitted (`undefined`), never fabricated.
    const beforeNew = await store.readSubmissions();
    expect(beforeNew).toHaveLength(1);
    expect(beforeNew[0]?.submission.submissionId).toBe('sub_legacy_v1');
    expect(beforeNew[0]?.submission.principal).toBeUndefined();
    expect('principal' in (beforeNew[0]?.submission ?? {})).toBe(false);

    // A newly queued v2 row persists its principal alongside the migrated row.
    expect(
      await store.enqueue({
        submissionId: 'sub_v2_principal_a',
        schemaId: ARTIFACT.schemaId,
        schemaVersion: ARTIFACT.schemaVersion,
        artifactSha256: ARTIFACT_PIN.sha256,
        reportId: 'report_v2',
        reportHash: 'e'.repeat(64),
        payload: RECORD,
        queuedAt: '2026-09-01T09:00:00.000Z',
        principal: 'principal-a',
      }),
    ).toBe('queued');

    const all = await store.readSubmissions();
    expect(all.map((entry) => [entry.submission.submissionId, entry.submission.principal])).toEqual(
      [
        ['sub_legacy_v1', undefined],
        ['sub_v2_principal_a', 'principal-a'],
      ],
    );
  });

  it('flushes under the recorded principal after restart and refuses missing authority rather than adopting Principal B', async () => {
    const file = databasePath('two-principal-restart');
    // Seed a v1 legacy row (missing authority) and migrate to v2.
    seedV1Database(file);
    const first = migrated(file);

    // Principal A queues a submission on a shared device.
    expect(
      await first.store.enqueue({
        submissionId: 'sub_principal_a',
        schemaId: ARTIFACT.schemaId,
        schemaVersion: ARTIFACT.schemaVersion,
        artifactSha256: ARTIFACT_PIN.sha256,
        reportId: 'report_principal_a',
        reportHash: 'f'.repeat(64),
        payload: RECORD,
        queuedAt: '2026-09-01T09:00:00.000Z',
        principal: 'principal-a',
      }),
    ).toBe('queued');

    // Device restarts; close the first connection completely.
    first.db.close();
    openDatabases.splice(openDatabases.indexOf(first.db), 1);

    // After restart, Principal B is the active ambient session on the shared device.
    const ambientPrincipal = 'principal-b';
    const second = migrated(file);
    const sent: { readonly submissionId: string; readonly executedAs: string }[] = [];
    const refused: { readonly submissionId: string; readonly reason: string }[] = [];

    let attempt = 0;
    for (;;) {
      attempt += 1;
      const claim = await second.store.claimNext({
        claimant: `flush-${ambientPrincipal}`,
        claimToken: `flush-token-${String(attempt)}`,
        claimedAt: `2026-09-01T10:00:0${String(attempt)}.000Z`,
      });
      if (claim === undefined) break;

      const recordedPrincipal = claim.submission.principal;
      if (recordedPrincipal === undefined || recordedPrincipal.trim() === '') {
        // Missing/ambiguous authority: never adopt `ambientPrincipal`; leave un-sent and record refusal.
        refused.push({
          submissionId: claim.submission.submissionId,
          reason: 'missing_principal_authority',
        });
        continue;
      }
      // Execute strictly under the submission's persisted authority, never Principal B's session.
      sent.push({
        submissionId: claim.submission.submissionId,
        executedAs: recordedPrincipal,
      });
      expect(await second.store.markSent(claim.claimToken, '2026-09-01T10:01:00.000Z')).toBe(true);
    }

    // Principal A's submission ran strictly as Principal A, never Principal B.
    expect(sent).toEqual([{ submissionId: 'sub_principal_a', executedAs: 'principal-a' }]);
    expect(sent.some((entry) => entry.executedAs === ambientPrincipal)).toBe(false);
    // The pre-v2 row with missing authority was safely refused instead of adopting Principal B.
    expect(refused).toEqual([
      { submissionId: 'sub_legacy_v1', reason: 'missing_principal_authority' },
    ]);
  });

  it('migrates a brand-new SQLite file concurrently from two processes without SQLITE_BUSY or duplicate-table errors', {
    timeout: 60_000,
  }, async () => {
    const file = databasePath('concurrent-fresh-migrate');
    const migrateWorker = `
import { DatabaseSync } from 'node:sqlite';
import { SqliteOfflineStore } from ${JSON.stringify(new URL('./sqlite-store.ts', import.meta.url).href)};
const [dbFile] = process.argv.slice(1);
// No JS timeout option: migrate() must configure PRAGMA busy_timeout itself.
const db = new DatabaseSync(dbFile);
const store = new SqliteOfflineStore(db);
store.migrate();
const version = db.prepare('PRAGMA user_version').get()?.user_version;
const busyTimeout = db.prepare('PRAGMA busy_timeout').get()?.timeout;
process.stdout.write(JSON.stringify({ version, busyTimeout }));
db.close();
`;
    const spawnWorker = async (): Promise<{ version: unknown; busyTimeout: unknown }> => {
      const { stdout } = await runClaimWorker(
        process.execPath,
        ['--input-type=module', '-e', migrateWorker, file],
        { timeout: 15_000 },
      );
      const parsed: unknown = JSON.parse(stdout);
      if (!isRecord(parsed)) throw new Error('migrate worker printed non-object output');
      return { version: parsed['version'], busyTimeout: parsed['busyTimeout'] };
    };

    const [first, second] = await Promise.all([spawnWorker(), spawnWorker()]);
    expect(first).toEqual({ version: 2, busyTimeout: 5000 });
    expect(second).toEqual({ version: 2, busyTimeout: 5000 });
  });
});

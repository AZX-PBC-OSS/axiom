import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import { MemoryOfflineStore, readSealedReport } from '@azx-pbc/axiom-runtime/cache';
import { createSqliteOfflineStore, fromSyncSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
import { announce, assertAsyncProperty } from '../support/systematic.js';
import { offlineOpArbitrary, runSequence } from './offline-machine.js';

/**
 * The offline queue is a state machine, not a list.
 *
 * Five operations and five invariants: at most one claim per token, no duplicate delivery under
 * replay, stale-claim recovery reopens abandoned claims without letting dead tokens complete,
 * terminal sends never resurrect, and the stored envelope (including principal authority) survives
 * its own reader. Both `MemoryOfflineStore` and the published SQLite adapter run the same generated
 * operation sequences so database constraints and SQL semantics are proved alongside the reference.
 *
 * The `saveReport` case is the storage half: a report the runtime sealed is accepted, read back
 * and re-admitted by the reader that verifies its digest. A digest that no longer describes the
 * body is refused, which is the same check the queue's envelope digest would earn.
 */

const sqliteScratch = mkdtempSync(path.join(tmpdir(), 'axiom-systematic-offline-'));
let sqliteCaseCount = 0;

beforeAll(() => {
  announce('offline-queue');
});

afterAll(() => {
  rmSync(sqliteScratch, { recursive: true, force: true });
});

describe('the offline queue state machine', () => {
  it('holds queue invariants on MemoryOfflineStore', { timeout: 300_000 }, async () => {
    expect.hasAssertions();
    await assertAsyncProperty({
      name: 'an enqueue/claim/send/requeue/reclaimStale sequence holds invariants on MemoryOfflineStore',
      area: 'offline',
      arbitrary: fc.array(offlineOpArbitrary, { maxLength: 16 }),
      render: (ops) => JSON.stringify(ops),
      async: true,
      imports: ["import { runSequence } from '../../../test/systematic/offline-machine.js';"],
      regression: (ops) =>
        [`const ops = ${JSON.stringify(ops)};`, 'await runSequence(ops);'].join('\n'),
      predicate: async (ops) => {
        await runSequence(ops, new MemoryOfflineStore());
      },
    });
  });

  it('holds queue invariants on the SQLite adapter', { timeout: 300_000 }, async () => {
    expect.hasAssertions();
    await assertAsyncProperty({
      name: 'an enqueue/claim/send/requeue/reclaimStale sequence holds invariants on the SQLite adapter',
      area: 'offline',
      arbitrary: fc.array(offlineOpArbitrary, { maxLength: 12 }),
      render: (ops) => JSON.stringify(ops),
      async: true,
      imports: [
        "import { DatabaseSync } from 'node:sqlite';",
        "import { createSqliteOfflineStore, fromSyncSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';",
        "import { runSequence } from '../../../test/systematic/offline-machine.js';",
      ],
      regression: (ops) =>
        [
          `const ops = ${JSON.stringify(ops)};`,
          "const db = new DatabaseSync(':memory:');",
          'const store = await createSqliteOfflineStore(fromSyncSqlite(db));',
          'try {',
          '  await runSequence(ops, store);',
          '} finally {',
          '  await store.close();',
          '}',
        ].join('\n'),
      predicate: async (ops) => {
        sqliteCaseCount += 1;
        const file = path.join(sqliteScratch, `run-${String(sqliteCaseCount)}.db`);
        const db = new DatabaseSync(file, { timeout: 5_000 });
        try {
          const store = await createSqliteOfflineStore(fromSyncSqlite(db));
          try {
            await runSequence(ops, store);
          } finally {
            await store.close();
          }
        } finally {
          // Opening the store closes its own handle on a setup failure, and `store.close()`
          // released it otherwise; a handle still open here follows a refused release.
          if (db.isOpen) db.close();
          rmSync(file, { force: true });
          rmSync(`${file}-wal`, { force: true });
          rmSync(`${file}-shm`, { force: true });
        }
      },
    });
  });
});

const DOCUMENT = {
  schemaId: 'systematic_offline_report',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
  rules: [
    {
      ruleId: 'r_qty',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.qty',
      expr: 'f_qty >= 0',
    },
  ],
  messages: { 'm.qty': { en: 'the quantity must not be negative' } },
} as const;

describe('a stored report', () => {
  it('reads back through the reader that verifies its digest', { timeout: 300_000 }, async () => {
    const compiled = compile(JSON.stringify(DOCUMENT));
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const report = evaluate(compiled.schema, { values: { f_qty: 1 } }, {});
    const store = new MemoryOfflineStore();
    const saved = await store.saveReport({
      reportId: 'report_one',
      schemaId: report.schemaId,
      schemaVersion: report.schemaVersion,
      reportHash: report.reportHash,
      report,
      sealedAt: '2026-09-01T09:00:00.000Z',
    });
    expect(saved).toBe(true);
    const stored = await store.readReport('report_one');
    expect(stored).toBeDefined();
    if (stored === undefined) return;
    const admission = readSealedReport(stored.report);
    expect(admission.ok).toBe(true);
    if (!admission.ok) return;
    expect(admission.report.reportHash).toBe(report.reportHash);
    expect(stored.reportHash).toBe(report.reportHash);

    // A body edited under the recorded digest is refused rather than returned.
    const tampered = { ...stored.report, status: 'FAIL' };
    expect(readSealedReport(tampered).ok).toBe(false);
  });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import { canonicalHash, evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import type { ArtifactPin, DatasetPin } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { createSqliteOfflineStore, fromSyncSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * The 300-field offline path, timed from a cold SQLite read.
 *
 * "Cold" here is the store's own boundary: a fresh connection, the migration check, the artifact
 * row, the dataset rows, admission, and one evaluation. It is not an operating-system page-cache
 * drop, so the number is a lower bound for a device whose file system has to fetch the page.
 *
 * The recorded number is a desktop number. The repository's acceptance shape is a 100 ms field
 * error and under 50 ms for 500 fields and 300 rules on a four-year-old tablet
 * (`test/performance/fixtures.ts` builds that shape); this test can show that a 300-field
 * artifact is far inside that budget on this host, and cannot show that any device is. The
 * ceiling below is a hang and complexity guard, two orders of magnitude above the measured tail.
 * It runs in the isolated performance project via `pnpm perf:all` (an explicit observation lane,
 * distinct from the manual `pnpm perf` cliff lane), never in the default suite: it is a wall clock,
 * and the default suite asserts counts.
 */

const RECORD_DATE = '2026-09-01';
const FIELD_COUNT = 300;
const RULE_COUNT = 60;
const SAMPLES = 20;

/**
 * A hang guard, not a latency budget; see the module comment.
 *
 * The measured p95 is 5–11 ms on a quiet desktop. A 250 ms ceiling looked generous at 25×, but a
 * host under a load average above 70 read 289 ms for the same work, which is the runner and not
 * the code. One thousand milliseconds is a cliff at two orders of magnitude, the same policy the
 * other scale smoke files apply.
 */
const P95_CEILING_MILLIS = 1_000;

/** A data-bound table read by one rule, so the timed path includes the dataset read. */
const BAND: LookupTableDocument = {
  tableId: 't_band',
  tableVersion: 1,
  binding: 'data',
  kind: 'set',
  values: ['METRO', 'REGIONAL', 'REMOTE'],
  effectiveFrom: '2026-01-01',
  effectiveTo: '2027-01-01',
};

function fieldId(index: number): string {
  return `f_${String(index).padStart(3, '0')}`;
}

function document(): Readonly<Record<string, unknown>> {
  const fields = Array.from({ length: FIELD_COUNT }, (_unused, index) => ({
    fieldId: fieldId(index),
    primitive: 'decimal',
    control: 'decimal',
  }));
  const rules = Array.from({ length: RULE_COUNT }, (_unused, index) => ({
    ruleId: `r_check_${String(index).padStart(3, '0')}`,
    kind: 'validate',
    scope: 'field',
    fieldId: fieldId(index % FIELD_COUNT),
    severity: index % 3 === 0 ? 'block' : 'warn',
    evaluateOn: 'client',
    messageKey: 'validate.value',
    expr: `${fieldId(index % FIELD_COUNT)} >= 0`,
  }));
  return {
    schemaId: 's_offline_timing',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    datasets: [{ tableId: 't_band', tableVersion: 1 }],
    rules: [
      ...rules,
      {
        ruleId: 'r_band',
        kind: 'validate',
        scope: 'field',
        fieldId: fieldId(0),
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'validate.band',
        expr: 'in_set(t_band, f_000) or f_000 >= 0',
      },
    ],
    messages: {
      'validate.value': { en: 'The value is out of range.' },
      'validate.band': { en: 'The band is not one of the regions.' },
    },
  };
}

function compileFixture(): CompiledSchema {
  const dataset = compileDataset({ format: 'json', text: JSON.stringify(BAND) });
  if (!dataset.ok) throw new Error('the timing table did not compile');
  const result = compile(JSON.stringify(document()), {
    target: 'client',
    datasets: [dataset.dataset.declaration],
  });
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.code} ${entry.path}`).join('\n'));
  }
  return result.schema;
}

function record(): { readonly values: Readonly<Record<string, string>> } {
  const values: Record<string, string> = {};
  for (let index = 0; index < FIELD_COUNT; index += 1) {
    values[fieldId(index)] = String((index % 97) + 1);
  }
  return { values };
}

function percentile(samples: readonly number[], fraction: number): number {
  const sorted = [...samples].sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)] ?? 0;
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

const scratchRoot = mkdtempSync(path.join(tmpdir(), 'axiom-offline-timing-'));

afterAll(() => {
  rmSync(scratchRoot, { recursive: true, force: true });
});

describe('a 300-field artifact, read cold and evaluated offline', () => {
  it('stays inside the field-device budget on this host', async () => {
    const file = path.join(scratchRoot, 'device.db');
    const seedDb = new DatabaseSync(file, { timeout: 5_000 });
    const seed = await createSqliteOfflineStore(fromSyncSqlite(seedDb));
    expect(
      await seed.publish({
        artifact: ARTIFACT,
        expectedSha256: ARTIFACT_PIN.sha256,
        datasets: [BAND],
      }),
    ).toMatchObject({ kind: 'published' });
    await seed.close();

    const samples: number[] = [];
    for (let sample = 0; sample < SAMPLES; sample += 1) {
      const started = process.hrtime.bigint();
      // A new connection, and therefore a new SQLite statement cache: the read the device pays
      // after a process restart, not the one a warm store answered from memory.
      const db = new DatabaseSync(file, { timeout: 5_000 });
      const store = await createSqliteOfflineStore(fromSyncSqlite(db));
      const stored = await store.readArtifact(ARTIFACT_PIN);
      if (stored === undefined) throw new Error('the artifact was not stored');
      const datasets = await store.readDatasets(DATASET_PINS);
      const admission = admitOfflineArtifact({
        artifact: stored.document,
        expectedSha256: stored.sha256,
        tables: datasets.map((dataset) => dataset.document),
        recordDate: RECORD_DATE,
      });
      if (admission.kind !== 'admitted') {
        throw new Error(`the artifact was refused: ${admission.reason}`);
      }
      const report = evaluate(stored.document, record(), {
        tier: 'client',
        recordDate: RECORD_DATE,
        lookup: new MemoryLookupStore(datasets.map((dataset) => dataset.document)),
      });
      expect(report.reportHash).toMatch(/^[0-9a-f]{64}$/);
      samples.push(Number(process.hrtime.bigint() - started) / 1e6);
      await store.close();
    }

    const p50 = percentile(samples, 0.5);
    const p95 = percentile(samples, 0.95);
    const max = Math.max(...samples);
    process.stdout.write(
      `\noffline-sql: 300 fields, ${String(RULE_COUNT + 1)} rules; cold read + admit + evaluate ` +
        `p50 ${p50.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms, max ${max.toFixed(2)} ms ` +
        `(${String(SAMPLES)} samples on a desktop)\n`,
    );
    // The 50 ms figure is the published field-device budget for 500 fields and 300 rules. It is
    // reported, not asserted: a desktop run cannot demonstrate a device. The ceiling is the
    // complexity guard.
    expect(p95).toBeLessThanOrEqual(P95_CEILING_MILLIS);
  }, 30_000);
});

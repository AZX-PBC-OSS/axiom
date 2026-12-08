import { describe, expect, it } from 'vitest';
import { compileDataset } from '@azx-pbc/axiom-compiler';
import {
  MAX_DATASET_INPUT_BYTES,
  MAX_DATASET_ROWS,
  entryBoundLegalDataset,
  wideLegalDataset,
} from './fixtures.js';
import type { LegalDatasetFixture } from './fixtures.js';

/**
 * The admitted shapes at the unified dataset bounds (16 MiB / 50,000 entries / 256 columns), and
 * the memory they may leave behind.
 *
 * The refusal cases in `cliff.smoke.test.ts` prove 100,000-row CSV and JSON inputs are refused
 * before full materialisation or schema validation. These two cases prove the admitted side of
 * the same contract:
 *   1. Entry-bound fixture: 50,000 narrow rows under the 16 MiB ceiling.
 *   2. Wide/input-byte-bound fixture: 2,000 rows x 256 header columns (~14.0 MiB of 16 MiB).
 *
 * This file runs in the isolated performance project via `pnpm perf:all` and is excluded from
 * the default suite and from coverage.
 */

/** The process peak, including the runner, an admitted table may leave behind. */
const LEGAL_DATASET_MAX_RSS_BYTES = 1024 * 1024 * 1024;

/** What one compile may add to the resident set before the collector reclaims it. */
const LEGAL_DATASET_MAX_RSS_DELTA_BYTES = 512 * 1024 * 1024;

function assertLegalDatasetMemory(label: string, table: LegalDatasetFixture): void {
  const inputBytes = Buffer.byteLength(table.text, 'utf8');
  expect(inputBytes).toBeLessThanOrEqual(MAX_DATASET_INPUT_BYTES);

  const before = process.memoryUsage().rss;
  const started = performance.now();
  const compiled = compileDataset({
    format: 'csv',
    text: table.text,
    declaration: table.declaration,
  });
  const elapsedMillis = performance.now() - started;
  const rssDeltaBytes = process.memoryUsage().rss - before;
  const maxRssBytes = process.resourceUsage().maxRSS * 1024;

  if (!compiled.ok) {
    throw new Error(
      `the ${label} legal table was refused: ${compiled.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path} ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  expect(compiled.dataset.document.rows?.length).toBe(table.rows);
  expect(compiled.dataset.declaration.sha256).toMatch(/^[0-9a-f]{64}$/);

  process.stdout.write(
    `\nlegal-dataset (${label}): ${String(table.rows)} rows x ${String(table.columns)} columns, ` +
      `${(inputBytes / 1024 / 1024).toFixed(2)} MiB; compile ${elapsedMillis.toFixed(1)} ms, ` +
      `RSS +${(rssDeltaBytes / 1024 / 1024).toFixed(0)} MiB, peak ` +
      `${(maxRssBytes / 1024 / 1024).toFixed(0)} MiB\n`,
  );
  expect(
    rssDeltaBytes,
    `the admitted ${label} (${String(table.rows)} x ${String(table.columns)}) table added ` +
      `${(rssDeltaBytes / 1024 / 1024).toFixed(0)} MiB of resident set over a ` +
      `${String(LEGAL_DATASET_MAX_RSS_DELTA_BYTES / 1024 / 1024)} MiB ceiling`,
  ).toBeLessThan(LEGAL_DATASET_MAX_RSS_DELTA_BYTES);
  expect(
    maxRssBytes,
    `the admitted ${label} (${String(table.rows)} x ${String(table.columns)}) table left a ` +
      `${(maxRssBytes / 1024 / 1024).toFixed(0)} MiB process peak over a ` +
      `${String(LEGAL_DATASET_MAX_RSS_BYTES / 1024 / 1024)} MiB ceiling`,
  ).toBeLessThan(LEGAL_DATASET_MAX_RSS_BYTES);
}

describe('the largest legal datasets', { timeout: 300_000 }, () => {
  it('compiles the 50,000-row entry-bound dataset inside the measured RSS ceiling', () => {
    const table = entryBoundLegalDataset();
    expect(table.rows).toBe(MAX_DATASET_ROWS);
    expect(table.columns).toBe(4);
    assertLegalDatasetMemory('entry-bound', table);
  });

  it('compiles the wide 256-column byte-bound dataset inside the measured RSS ceiling', () => {
    const table = wideLegalDataset();
    expect(table.columns).toBe(256);
    assertLegalDatasetMemory('wide-byte-bound', table);
  });
});

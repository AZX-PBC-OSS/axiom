import { describe, expect, it } from 'vitest';
import { compileDataset } from '@azx-pbc/axiom-compiler';
import { MAX_INPUT_BYTES, largestLegalDataset } from './fixtures.js';

/**
 * The admitted shape at every declared dataset bound, and the memory it may leave behind.
 *
 * The refusal case beside this one (`cliff.smoke.test.ts`) proves a 100,000-row file is refused
 * before its rows are materialised. This case proves the other side of the same contract: the
 * largest file the front-end **accepts** — 1,000 rows, 256 header columns, 7.36 MB of the 8 MiB
 * input ceiling — compiles without a second copy of the text or a per-cell object surviving the
 * call. It is the hostile-but-legal shape, and the measured figure is the process peak.
 *
 * Measured in this lane on 2026-11-24 (Apple M4 Max, Node 26.13.0, host otherwise loaded):
 * 1,021–1,467 ms compile, 191–193 MiB resident-set growth, 339–352 MiB process peak. The ceilings
 * keep two to four times that headroom: a process that copied the text or built a row object per
 * cell would cross them, while a busy runner would not. This file runs in the isolated performance
 * project via `pnpm perf:all` (an explicit observation lane, not the cliff-only release gate) and
 * is excluded from the default suite and from coverage.
 */

/** The process peak, including the runner, the admitted table may leave behind. */
const LEGAL_DATASET_MAX_RSS_BYTES = 1024 * 1024 * 1024;

/** What the compile may add to the resident set before the collector reclaims it. */
const LEGAL_DATASET_MAX_RSS_DELTA_BYTES = 512 * 1024 * 1024;

describe('the largest legal dataset', { timeout: 300_000 }, () => {
  it('compiles every declared bound at once inside a measured RSS ceiling', () => {
    const table = largestLegalDataset();
    const inputBytes = Buffer.byteLength(table.text, 'utf8');
    expect(inputBytes).toBeLessThanOrEqual(MAX_INPUT_BYTES);
    expect(table.rows).toBe(1_000);
    expect(table.columns).toBe(256);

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
        `the largest legal table was refused: ${compiled.diagnostics
          .map((diagnostic) => `${diagnostic.code} ${diagnostic.path} ${diagnostic.detail}`)
          .join('; ')}`,
      );
    }
    expect(compiled.dataset.document.rows?.length).toBe(table.rows);
    expect(compiled.dataset.declaration.sha256).toMatch(/^[0-9a-f]{64}$/);

    process.stdout.write(
      `\nlegal-dataset: ${String(table.rows)} rows x ${String(table.columns)} columns, ` +
        `${(inputBytes / 1024 / 1024).toFixed(2)} MiB; compile ${elapsedMillis.toFixed(1)} ms, ` +
        `RSS +${(rssDeltaBytes / 1024 / 1024).toFixed(0)} MiB, peak ` +
        `${(maxRssBytes / 1024 / 1024).toFixed(0)} MiB\n`,
    );
    expect(
      rssDeltaBytes,
      `the admitted ${String(table.rows)} x ${String(table.columns)} table added ` +
        `${(rssDeltaBytes / 1024 / 1024).toFixed(0)} MiB of resident set over a ` +
        `${String(LEGAL_DATASET_MAX_RSS_DELTA_BYTES / 1024 / 1024)} MiB ceiling`,
    ).toBeLessThan(LEGAL_DATASET_MAX_RSS_DELTA_BYTES);
    expect(
      maxRssBytes,
      `the admitted ${String(table.rows)} x ${String(table.columns)} table left a ` +
        `${(maxRssBytes / 1024 / 1024).toFixed(0)} MiB process peak over a ` +
        `${String(LEGAL_DATASET_MAX_RSS_BYTES / 1024 / 1024)} MiB ceiling`,
    ).toBeLessThan(LEGAL_DATASET_MAX_RSS_BYTES);
  });
});

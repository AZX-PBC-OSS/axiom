import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import {
  CSV_DECLARATION,
  MAX_DATASET_INPUT_BYTES,
  MAX_DATASET_ROWS,
  csvDataset,
  decisionArtifact,
  decisionRows,
  engineRowsDocument,
  engineRowsRecord,
  expectCompiled,
  flatScaleDocument,
  jsonDataset,
} from './fixtures.js';

/**
 * The five cliffs, and nothing else.
 *
 * Each number below is an order-of-magnitude ceiling, not a latency budget. A budget would say
 * "this shape may take 40 ms", which is a schedule: it depends on the runner, the core count and
 * whatever else the machine is doing, and a slower-but-correct runner would fail it. A cliff says
 * "a per-field × per-rule product, a second parse of a hostile file, or a report allocated before
 * its decision ceiling would land beyond this line", which is a property of the code. So the
 * thresholds sit one to two orders of magnitude above the measured cost on a quiet desktop: a
 * runner thirty times slower still passes, while a complexity regression does not.
 *
 * This file runs as a manual serial cliff lane (`pnpm perf`), and is also included in
 * `pnpm perf:all`, never in the default parallel suite.
 * The wall clock is the measurement, and a parallel sibling's build contending for the same cores
 * is exactly what would make a cliff read like a cliff that moved. The distribution detail lives
 * in `pnpm bench`; this lane only asks whether the shape still falls on the right side.
 *
 * Each timing is the fastest of three runs after one unrecorded pass, measured as **CPU time**, not
 * wall time. A scheduler that hands this process a slice every few milliseconds is the runner; the
 * work the code does is the CPU seconds it spends. Wall-clock distributions are `pnpm bench`'s
 * job, where a person is reading them rather than a gate deciding on them. The minimum, not the
 * median, is the same argument: a collector pause or another process's scheduling belongs to the
 * runner.
 *
 * The quiet-machine figures these cliffs were written against, measured when the lane was isolated
 * on 2026-11-24: compile 500/300 123 ms; the 100,000-row aggregate 121 ms idle (173 ms with the
 * host otherwise loaded); the decision refusal well under a tenth of its ceiling. A red reading
 * inside this isolated project is a regression to report, not a number to raise.
 */

/**
 * A hang and complexity ceiling for compiling 500 fields and 300 rules on a desktop.
 *
 * Measured CPU time is 120–160 ms; 1,000 ms is roughly six times that. A per-field × per-rule
 * loop lands in the minutes. The wall-clock reading on the same host has been as high as 1.4 s
 * beside other work, which is the runner and not the compiler.
 */
const COMPILE_CEILING_MILLIS = 1_000;

/** One aggregate over 100,000 rows, including the array's wire validation and the fold. */
const ROWS_EVALUATE_CEILING_MILLIS = 1_500;

/** Detecting an artifact that would allocate 500,000 report entries, before it allocates them. */
const DECISION_REFUSAL_CEILING_MILLIS = 10_000;

/**
 * The process peak a hostile 100,000-row file may leave behind.
 *
 * The file is four orders of magnitude past the declared row bound, so a reader that materialised
 * it — or a refusal that allocated a result per row — would show as resident memory rather than
 * as a slow run. One gibibyte is the compile path's recorded peak with room for a loaded runner,
 * and it is a ceiling on the process, not a target for this document.
 */
const HOSTILE_DATASET_MAX_RSS_BYTES = 1024 * 1024 * 1024;

/**
 * The fastest of three runs after one unrecorded pass, in CPU milliseconds.
 *
 * `process.cpuUsage()` reports the process's own user and system time, so time spent runnable but
 * not scheduled is not charged to the code. That is what makes a cliff a property of the work on a
 * loaded runner as well as a quiet one.
 */
function steadyCpuMillis(work: () => void): number {
  work();
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < 3; index += 1) {
    const started = process.cpuUsage();
    work();
    const spent = process.cpuUsage(started);
    best = Math.min(best, (spent.user + spent.system) / 1000);
  }
  return best;
}

/** A failure message that names the measurement, not only the inequality. */
function cliffMessage(label: string, measured: number, ceiling: number): string {
  return (
    `${label} took ${measured.toFixed(1)} ms of CPU over a ${String(ceiling)} ms cliff: ` +
    `${(measured / ceiling).toFixed(2)}× the ceiling`
  );
}

describe('the scale cliffs', { timeout: 300_000 }, () => {
  it('refuses a hostile 100,000-row CSV dataset without approaching the memory ceiling', () => {
    // This case runs first on purpose: `maxRSS` is the process peak, so reading it before the
    // compiles and the wide evaluation is what makes it the dataset path's own peak rather than a
    // larger operation's.
    const outcome = compileDataset({
      format: 'csv',
      text: csvDataset(100_000),
      declaration: CSV_DECLARATION,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('the hostile dataset compiled');
    expect(outcome.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['CSV_BOUNDS']);
    expect(outcome.diagnostics[0]?.detail).toContain(`row ${String(MAX_DATASET_ROWS + 1)}`);
    const maxRssBytes = process.resourceUsage().maxRSS * 1024;
    expect(
      maxRssBytes,
      `the hostile CSV dataset left a ${(maxRssBytes / 1024 / 1024).toFixed(0)} MiB process peak ` +
        `over a ${String(HOSTILE_DATASET_MAX_RSS_BYTES / 1024 / 1024)} MiB ceiling`,
    ).toBeLessThan(HOSTILE_DATASET_MAX_RSS_BYTES);
  });

  it('refuses a hostile 100,000-row JSON dataset before schema validation without approaching the memory ceiling', () => {
    const source = jsonDataset(100_000);
    expect(Buffer.byteLength(source, 'utf8')).toBeLessThanOrEqual(MAX_DATASET_INPUT_BYTES);
    const outcome = compileDataset({
      format: 'json',
      text: source,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('the hostile JSON dataset compiled');
    expect(outcome.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['DATASET_BOUNDS']);
    expect(outcome.diagnostics[0]?.path).toBe(`$.rows[${String(MAX_DATASET_ROWS)}]`);
    expect(outcome.diagnostics[0]?.detail).toContain(`row ${String(MAX_DATASET_ROWS + 1)}`);
    const maxRssBytes = process.resourceUsage().maxRSS * 1024;
    expect(
      maxRssBytes,
      `the hostile JSON dataset left a ${(maxRssBytes / 1024 / 1024).toFixed(0)} MiB process peak ` +
        `over a ${String(HOSTILE_DATASET_MAX_RSS_BYTES / 1024 / 1024)} MiB ceiling`,
    ).toBeLessThan(HOSTILE_DATASET_MAX_RSS_BYTES);
  });

  it('refuses a decision-ceiling shape in bounded time, before allocating its report', () => {
    // Before the compile cases, because the 500,001-row record this shape needs is the largest
    // allocation in the file and the refusal's cost is what is being measured.
    const compiled = decisionArtifact(1);
    const rows = decisionRows(500_001);
    const report = evaluate(compiled, { values: { f_rows: rows } }, {});
    // One refused rule contributes one entry; the half-million legal rows are not a report.
    expect(report.rules).toHaveLength(1);
    expect(
      report.diagnostics.some((diagnostic) => diagnostic.code === 'COST_BUDGET_EXCEEDED'),
    ).toBe(true);
    const measured = steadyCpuMillis(
      () => void evaluate(compiled, { values: { f_rows: rows } }, {}),
    );
    expect(
      measured,
      cliffMessage('the decision-ceiling refusal', measured, DECISION_REFUSAL_CEILING_MILLIS),
    ).toBeLessThanOrEqual(DECISION_REFUSAL_CEILING_MILLIS);
  });

  it('compiles 500 fields and 300 rules without approaching the hang ceiling', () => {
    const source = JSON.stringify(flatScaleDocument(500, 300));
    const measured = steadyCpuMillis(() => {
      const result = compile(source);
      if (!result.ok) throw new Error('the 500/300 document did not compile');
    });
    expect(
      measured,
      cliffMessage('the 500/300 compile', measured, COMPILE_CEILING_MILLIS),
    ).toBeLessThanOrEqual(COMPILE_CEILING_MILLIS);
  });

  it('evaluates one aggregate over 100,000 rows without approaching the hang ceiling', () => {
    const compiled = expectCompiled(compile(JSON.stringify(engineRowsDocument())), '100,000 rows');
    const record = engineRowsRecord(100_000);
    const report = evaluate(compiled, record, {});
    expect(report.rules).toHaveLength(1);
    const measured = steadyCpuMillis(() => void evaluate(compiled, record, {}));
    expect(
      measured,
      cliffMessage('the 100,000-row aggregate', measured, ROWS_EVALUATE_CEILING_MILLIS),
    ).toBeLessThanOrEqual(ROWS_EVALUATE_CEILING_MILLIS);
  });
});

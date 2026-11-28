/**
 * The engine's evaluation at scale, run by `pnpm bench` (`vitest bench`).
 *
 * Two shapes an adopter asks about when they say "at scale": one aggregate over an array with six
 * figures of rows, and a document whose field count is four digits with a rule closure that reads
 * a third of it. Compile is excluded from the timed work; it is a build-time cost covered by
 * `compile.bench.ts`, and the first evaluation below is the unrecorded pass that prepares the
 * artifact's derived indexes.
 */
import { test } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import { reportBench } from './bench-report.js';
import {
  ENGINE_SCALE_EXPECTED,
  engineFieldsDocument,
  engineFieldsRecord,
  engineRowsDocument,
  engineRowsRecord,
  expectCompiled,
} from './fixtures.js';

const compileSource = compile;
const evaluateInput = evaluate;

const rows = expectCompiled(compileSource(JSON.stringify(engineRowsDocument())), '100,000 rows');
const rowsRecord = engineRowsRecord(ENGINE_SCALE_EXPECTED.rows);

const wide = expectCompiled(
  compileSource(
    JSON.stringify(engineFieldsDocument(ENGINE_SCALE_EXPECTED.fields, ENGINE_SCALE_EXPECTED.rules)),
  ),
  '1,000 fields',
);
const wideRecord = engineFieldsRecord(ENGINE_SCALE_EXPECTED.fields);

// One unrecorded pass builds the schema's reader indexes and the evaluator's declaration map, so
// no recorded sample includes it.
evaluateInput(rows, rowsRecord, {});
evaluateInput(wide, wideRecord, {});

test('evaluate 1,000 fields / 300 rules', { timeout: 300_000 }, async ({ bench }) => {
  const result = await bench('1,000 fields / 300 rules', () => {
    evaluateInput(wide, wideRecord, {});
  }).run({ iterations: 50 });
  reportBench('evaluate 1,000 fields', result);
});

test('evaluate 100,000 rows, one aggregate', { timeout: 300_000 }, async ({ bench }) => {
  const result = await bench('100,000 rows, one aggregate', () => {
    evaluateInput(rows, rowsRecord, {});
  }).run({ iterations: 10 });
  reportBench('evaluate 100,000 rows', result);
});

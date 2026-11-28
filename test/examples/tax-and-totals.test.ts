import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeFormState, evaluate, readArtifact } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput, EvaluationReport } from '@azx-pbc/axiom-runtime';
import {
  EXAMPLE_ROOT,
  REPO_ROOT,
  canonicalReport,
  canonicalSha256,
  compileExampleSource,
  evaluateExample,
  fieldOf,
  fileSha256,
  loadExample,
  resultOf,
  resultsOf,
  storeOf,
} from './support.js';

/**
 * The tax and totals worked example: a postal code resolves an effective-dated tax rate from a pinned
 * dataset, the lines compute a subtotal, and the tax and total follow from that subtotal.
 *
 * Every case the document claims is its own assertion. The vector is one record with two rows; the
 * other cases change exactly one fact so the cause of the change is not ambiguous.
 */

const example = loadExample('tax-and-totals');
const store = storeOf(example);
if (store === undefined) throw new Error('tax-and-totals pins no dataset');

function tableValue(report: EvaluationReport, ruleId: string): unknown {
  return resultOf(report, ruleId).value;
}

function money(minor: string): {
  readonly minor: string;
  readonly currency: string;
  readonly scale: number;
} {
  return { minor, currency: 'AUD', scale: 2 };
}

function lineItems(): readonly Record<string, unknown>[] {
  const rows = example.input.values['f_line_items'];
  if (!Array.isArray(rows)) throw new Error('the vector states no line items');
  return rows.filter(
    (row): row is Record<string, unknown> => typeof row === 'object' && row !== null,
  );
}

function recordWith(overrides: Readonly<Record<string, unknown>>): EvaluationInput {
  return { ...example.input, values: { ...example.input.values, ...overrides } };
}

describe('the tax and totals worked example', () => {
  it('compiles the authored document to the committed artifact', () => {
    const compiled = compileExampleSource(example);
    if (!compiled.ok) throw new Error(compiled.problems);
    expect(compiled.text).toBe(example.artifactText);
  });

  it('pins exactly the artifact and dataset bytes it evaluates', () => {
    const artifactText = readFileSync(path.join(example.directory, 'artifact.json'), 'utf8');
    expect(fileSha256(path.join(example.directory, 'artifact.json'))).toBe(
      example.pin.artifactSha256,
    );
    expect(canonicalSha256(JSON.parse(artifactText) as unknown)).toBe(
      example.pin.artifactCanonicalSha256,
    );
    for (const dataset of example.pin.datasets) {
      const file = path.join(example.directory, dataset.file);
      for (const table of dataset.tables) {
        expect(
          createFingerprint(JSON.parse(readFileSync(file, 'utf8')) as unknown, table.tableVersion),
        ).toBe(table.sha256);
      }
    }
    // The envelope the example host installs is the same documents the compiler read.
    const envelope = JSON.parse(
      readFileSync(path.join(example.directory, 'dataset.json'), 'utf8'),
    ) as { readonly tables: readonly unknown[] };
    expect(envelope.tables).toEqual(example.tables);
  });

  it('answers the vector with exact subtotal, tax and total in one currency', () => {
    const evaluated = evaluateExample(example);

    expect(canonicalReport(evaluated.report)).toBe(canonicalReport(example.expectedReport));
    expect(evaluated.report.status).toBe('PASS');
    expect(evaluated.readiness.verdict).toBe('SUBMIT');
    expect(evaluated.readiness.blockers).toEqual([]);

    // 2 × 12.50 + 1 × 10.00, all in minor units so no float ever enters the sum.
    expect(tableValue(evaluated.report, 'r_line_total')).toEqual(money('2500'));
    expect(tableValue(evaluated.report, 'r_subtotal')).toEqual(money('3500'));
    expect(tableValue(evaluated.report, 'r_tax_rate')).toBe('0.08');
    expect(tableValue(evaluated.report, 'r_tax')).toEqual(money('280'));
    expect(tableValue(evaluated.report, 'r_total')).toEqual(money('3780'));
    // The canonical bytes carry whole minor units, so no float exponent or fractional minor
    // can appear in the value the report states.
    expect(canonicalReport(evaluated.report)).toContain('"minor":"3780"');
  });

  it('resolves a known ZIP as of the record date and records the table and row', () => {
    const evaluated = evaluateExample(example);

    expect(tableValue(evaluated.report, 'r_tax_rate')).toBe('0.08');
    expect(tableValue(evaluated.report, 'r_tax_source')).toBe('t_tax_rates as of 2026-03-15');
    expect(evaluated.report.lookups).toEqual([
      {
        tableId: 't_tax_rates',
        tableVersion: 1,
        tableSha256: example.pin.datasets[0]?.tables[0]?.sha256,
        asOfDate: '2026-03-15',
        key: ['02110'],
        hit: true,
        matchedRowId: 'row_02110',
      },
    ]);
    expect(evaluated.report.access).toContainEqual({ fieldId: 'f_tax_rate', access: 'read_only' });
    const state = describeFormState(example.artifact, example.input, example.env);
    expect(fieldOf(state, 'f_tax_rate').writable).toBe(false);
    expect(fieldOf(state, 'f_tax_rate').systemComputed).toBe(true);
  });

  it('states UNKNOWN for an unknown ZIP and blocks with the sentence that says what to do', () => {
    const unknown = evaluateExample(example, recordWith({ f_postal_code: '99999' }));

    expect(unknown.report.status).toBe('UNKNOWN');
    for (const ruleId of ['r_tax_rate', 'r_tax', 'r_total']) {
      expect(resultOf(unknown.report, ruleId).status).toBe('UNKNOWN');
      expect(resultOf(unknown.report, ruleId).value).toBeNull();
    }
    expect(unknown.readiness.verdict).toBe('UNDETERMINED');
    expect(unknown.readiness.verdict).not.toBe('SUBMIT');
    expect(unknown.readiness.undeterminedChecks).toContainEqual({
      kind: 'rule',
      ruleId: 'r_tax_known',
      fieldId: 'f_tax_rate',
      messageKey: 'validate.tax_known',
      params: { postalCode: '99999' },
    });
    expect(unknown.readiness.blockers).toEqual([]);
  });

  it('refuses a row whose declared minimum is zero, naming that row', () => {
    const rows = lineItems();
    const first = rows[0];
    if (first === undefined) throw new Error('the vector states no first row');
    const zeroQuantity = evaluateExample(
      example,
      recordWith({ f_line_items: [{ ...first, f_quantity: 0 }, ...rows.slice(1)] }),
    );

    expect(resultOf(zeroQuantity.report, 'r_f_quantity_minimum', 'L1').status).toBe('FAIL');
    expect(resultOf(zeroQuantity.report, 'r_f_quantity_minimum', 'L2').status).toBe('PASS');
    expect(zeroQuantity.report.status).toBe('FAIL');
    expect(zeroQuantity.readiness.verdict).toBe('BLOCKED');
    expect(zeroQuantity.readiness.blockers).toContainEqual({
      kind: 'rule',
      ruleId: 'r_f_quantity_minimum',
      fieldId: 'f_quantity',
      rowKey: 'L1',
      messageKey: 'validate.quantity_minimum',
    });
  });

  it('recomputes the totals when a row is removed and keeps the remaining row’s identity', () => {
    const rows = lineItems();
    const first = rows[0];
    if (first === undefined) throw new Error('the vector states no first row');
    const oneRow = evaluateExample(example, recordWith({ f_line_items: [first] }));

    expect(oneRow.report.status).toBe('PASS');
    expect(resultOf(oneRow.report, 'r_line_total', 'L1').value).toEqual(money('2500'));
    expect(resultsOf(oneRow.report, 'r_line_total').map((result) => result.rowKey)).toEqual(['L1']);
    expect(tableValue(oneRow.report, 'r_subtotal')).toEqual(money('2500'));
    expect(tableValue(oneRow.report, 'r_tax')).toEqual(money('200'));
    expect(tableValue(oneRow.report, 'r_total')).toEqual(money('2700'));
  });

  it('is byte-identical on a second evaluation and in a second process', () => {
    const first = evaluateExample(example);
    const second = evaluateExample(example);
    expect(canonicalReport(second.report)).toBe(canonicalReport(first.report));
    expect(second.report.reportHash).toBe(first.report.reportHash);

    const script = `
import { readFileSync } from 'node:fs';
import { evaluate, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
const directory = ${JSON.stringify(path.join(EXAMPLE_ROOT, 'tax-and-totals'))};
const artifact = JSON.parse(readFileSync(directory + '/artifact.json', 'utf8'));
const vector = JSON.parse(readFileSync(directory + '/vector.json', 'utf8'));
const tables = JSON.parse(readFileSync(directory + '/dataset.json', 'utf8')).tables;
const store = new MemoryLookupStore(tables);
const report = evaluate(artifact, vector.input, { ...vector.env, lookup: store });
process.stdout.write(canonicalizeRestricted(report));
`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 60_000,
    });
    if (child.error !== undefined) throw child.error;
    expect(child.stderr).toBe('');
    expect(child.status).toBe(0);
    expect(child.stdout).toBe(canonicalReport(first.report));
    // The child timeout bounds the child; this bounds the case that awaits it, which is the
    // budget the harness reads.
  }, 120_000);

  it('changes the rate with the dataset window and keeps the old date on the old rate', () => {
    const v2Value = JSON.parse(
      readFileSync(path.join(example.directory, 'artifact.v2.json'), 'utf8'),
    ) as unknown;
    const v2Admission = readArtifact(v2Value);
    if (!v2Admission.ok) throw new Error(v2Admission.refusal.detail);
    const v2: CompiledSchema = v2Admission.artifact;

    const oldDate = evaluate(example.artifact, example.input, {
      tier: 'client',
      recordDate: '2026-03-15',
      lookup: store,
    });
    const newDateWithV1 = evaluate(example.artifact, example.input, {
      tier: 'client',
      recordDate: '2026-08-15',
      lookup: store,
    });
    const newDateWithV2 = evaluate(v2, example.input, {
      tier: 'client',
      recordDate: '2026-08-15',
      lookup: store,
    });
    const oldDateWithV2 = evaluate(v2, example.input, {
      tier: 'client',
      recordDate: '2026-03-15',
      lookup: store,
    });

    expect(resultOf(oldDate, 'r_tax_rate').value).toBe('0.08');
    expect(tableValue(oldDate, 'r_tax')).toEqual(money('280'));
    expect(oldDate.lookups[0]).toMatchObject({ tableVersion: 1, asOfDate: '2026-03-15' });

    expect(resultOf(newDateWithV1, 'r_tax_rate').status).toBe('UNKNOWN');
    expect(newDateWithV1.diagnostics).toContainEqual({
      code: 'STALE_DATA',
      severity: 'block',
      messageKey: 'runtime.stale_data',
      params: { tableId: 't_tax_rates', reason: 'version_mismatch' },
    });
    expect(newDateWithV1.lookups).toEqual([{ tableId: 't_tax_rates', reason: 'version_mismatch' }]);

    expect(resultOf(newDateWithV2, 'r_tax_rate').value).toBe('0.12');
    expect(tableValue(newDateWithV2, 'r_tax')).toEqual(money('420'));
    expect(tableValue(newDateWithV2, 'r_total')).toEqual(money('3920'));
    expect(newDateWithV2.lookups[0]).toMatchObject({
      tableVersion: 2,
      asOfDate: '2026-08-15',
      matchedRowId: 'row_02110_v2',
    });

    expect(resultOf(oldDateWithV2, 'r_tax_rate').status).toBe('UNKNOWN');
  });
});

/** The canonical digest of one table document at one version. */
function createFingerprint(document: unknown, version: number): string | undefined {
  if (typeof document !== 'object' || document === null || Array.isArray(document))
    return undefined;
  const table = document as Readonly<Record<string, unknown>>;
  if (table['tableVersion'] !== version) return undefined;
  return canonicalSha256(table);
}

import { describe, expect, it } from 'vitest';
import {
  canonicalReport,
  compileExampleSource,
  evaluateExample,
  loadExample,
  resultOf,
  resultsOf,
} from './support.js';
import type { EvaluationReport } from '@azx-pbc/axiom-runtime';

/**
 * An array of records: two rows, a per-row rule that fails on exactly one, and the row identity
 * surviving a reorder.
 *
 * The natural key is `f_line_code`, so a reordered record moves the rows but not their identity:
 * the result for `L1` stays with `L1` and the line total follows the row.
 */

const example = loadExample('array-records');

interface RowLine {
  readonly f_line_code: string;
  readonly f_quantity: number;
  readonly f_unit_price: {
    readonly minor: string;
    readonly currency: string;
    readonly scale: number;
  };
}

function lineTotalByRow(report: EvaluationReport): ReadonlyMap<string | number, unknown> {
  return new Map(
    resultsOf(report, 'r_line_total').map((result) => [result.rowKey ?? '', result.value]),
  );
}

describe('the array of records capability example', () => {
  it('compiles the authored document to the committed artifact', () => {
    const compiled = compileExampleSource(example);
    if (!compiled.ok) throw new Error(compiled.problems);
    expect(compiled.text).toBe(example.artifactText);
  });

  it('answers the vector, failing only the row whose quantity is below the minimum', () => {
    const evaluated = evaluateExample(example);

    expect(canonicalReport(evaluated.report)).toBe(canonicalReport(example.expectedReport));
    expect(evaluated.report.status).toBe('FAIL');
    expect(resultOf(evaluated.report, 'r_f_quantity_minimum', 'L1').status).toBe('PASS');
    expect(resultOf(evaluated.report, 'r_f_quantity_minimum', 'L2').status).toBe('FAIL');
    expect(evaluated.readiness.verdict).toBe('BLOCKED');
    expect(evaluated.readiness.blockers).toContainEqual({
      kind: 'rule',
      ruleId: 'r_f_quantity_minimum',
      fieldId: 'f_quantity',
      rowKey: 'L2',
      messageKey: 'validate.quantity_minimum',
    });
  });

  it('keeps every row’s identity and line total when the rows are reordered', () => {
    const rows = example.input.values['f_lines'];
    if (!Array.isArray(rows)) throw new Error('the vector states no line rows');
    const before = evaluateExample(example);

    const reorderedRows = [...(rows as readonly RowLine[])].reverse();
    const after = evaluateExample(example, {
      ...example.input,
      values: { ...example.input.values, f_lines: reorderedRows },
    });

    expect(reorderedRows.map((row) => row.f_line_code)).toEqual(['L2', 'L1']);
    expect(resultOf(after.report, 'r_f_quantity_minimum', 'L1').status).toBe('PASS');
    expect(resultOf(after.report, 'r_f_quantity_minimum', 'L2').status).toBe('FAIL');
    expect(lineTotalByRow(after.report)).toEqual(lineTotalByRow(before.report));
  });
});

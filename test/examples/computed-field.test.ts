import { describe, expect, it } from 'vitest';
import {
  canonicalReport,
  compileExampleSource,
  evaluateExample,
  loadExample,
  resultOf,
  resultsOf,
} from './support.js';

/**
 * Computed fields: a row total and the grand total derived from it.
 *
 * The vector decides both. The second record removes one row's unit price; the two computed
 * values must then state `UNKNOWN` with a `null` value — never `FAIL`, and never a zero the
 * engine invented.
 */

const example = loadExample('computed-field');

describe('the computed field capability example', () => {
  it('compiles the authored document to the committed artifact', () => {
    const compiled = compileExampleSource(example);
    if (!compiled.ok) throw new Error(compiled.problems);
    expect(compiled.text).toBe(example.artifactText);
  });

  it('answers the vector with the row totals and the grand total', () => {
    const evaluated = evaluateExample(example);

    expect(canonicalReport(evaluated.report)).toBe(canonicalReport(example.expectedReport));
    expect(evaluated.report.status).toBe('PASS');
    expect(evaluated.readiness.verdict).toBe('SUBMIT');
    expect(resultOf(evaluated.report, 'r_line_total', 'A').value).toEqual({
      minor: '2500',
      currency: 'AUD',
      scale: 2,
    });
    expect(resultOf(evaluated.report, 'r_line_total', 'B').value).toEqual({
      minor: '1000',
      currency: 'AUD',
      scale: 2,
    });
    expect(resultOf(evaluated.report, 'r_grand_total').value).toEqual({
      minor: '3500',
      currency: 'AUD',
      scale: 2,
    });
  });

  it('states UNKNOWN rather than FAIL when a row total cannot be decided', () => {
    const rows = example.input.values['f_lines'];
    if (!Array.isArray(rows)) throw new Error('the vector states no rows');
    const broken = rows.map((row, index) => {
      if (index !== 1 || typeof row !== 'object' || row === null) return row;
      const copy: Record<string, unknown> = { ...row };
      delete copy['f_unit_price'];
      return copy;
    });

    const evaluated = evaluateExample(example, {
      ...example.input,
      values: { ...example.input.values, f_lines: broken },
    });

    expect(resultOf(evaluated.report, 'r_line_total', 'A').status).toBe('PASS');
    expect(resultOf(evaluated.report, 'r_line_total', 'B').status).toBe('UNKNOWN');
    expect(resultOf(evaluated.report, 'r_line_total', 'B').value).toBeNull();
    expect(resultOf(evaluated.report, 'r_grand_total').status).toBe('UNKNOWN');
    expect(resultOf(evaluated.report, 'r_grand_total').value).toBeNull();
    // The undecided row is the only one whose total moved.
    expect(resultsOf(evaluated.report, 'r_line_total')).toHaveLength(2);
  });
});

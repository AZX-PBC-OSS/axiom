import { describe, expect, it } from 'vitest';
import { isWireValue } from '@azx-pbc/axiom-runtime';
import {
  canonicalReport,
  canonicalSha256,
  evaluateExample,
  exampleNames,
  loadExample,
} from './support.js';

/**
 * The invariants every capability example's report satisfies.
 *
 * A report's `status` is the rules fold, its readiness verdict is the admission answer, and a
 * verdict that claims a blocker must name one. The sweep is derived from the directories under
 * `spec/corpus/example`, so a document added later is covered without an edit here — and a
 * capability whose report is malformed fails rather than dropping out of the set.
 */

const names = exampleNames();

describe('the capability examples’ reports', () => {
  it('finds every committed capability document', () => {
    expect(names).toEqual([
      'access',
      'array-records',
      'branching',
      'computed-field',
      'conditional-field',
      'conditional-required',
      'context',
      'deferred-check',
      'localisation',
      'tax-and-totals',
    ]);
  });

  it.each(names.map((name) => [name, name] as const))(
    '%s states a verdict that names its facts, and valid computed values',
    (_label, name) => {
      const example = loadExample(name);
      const { report, readiness } = evaluateExample(example);

      expect(report.status).toBe(example.expectedReport.status);
      expect(readiness.ready).toBe(readiness.verdict === 'SUBMIT');

      if (readiness.verdict === 'BLOCKED') {
        expect(readiness.blockers.length).toBeGreaterThan(0);
      }
      if (readiness.verdict === 'UNDETERMINED') {
        expect(readiness.undeterminedChecks.length).toBeGreaterThan(0);
      }
      if (readiness.verdict === 'SUBMIT') {
        expect(readiness.blockers).toEqual([]);
        expect(readiness.undeterminedChecks).toEqual([]);
      }

      for (const result of report.rules) {
        if (result.kind !== 'compute' || result.value === undefined) continue;
        expect(
          isWireValue(result.value),
          `${name}: ${result.ruleId}${result.rowKey === undefined ? '' : ` row ${String(result.rowKey)}`} states a non-wire value`,
        ).toBe(true);
      }

      const body: Record<string, unknown> = { ...report };
      delete body['reportHash'];
      expect(canonicalSha256(body)).toBe(report.reportHash);
      expect(canonicalReport(report)).toBe(canonicalReport(example.expectedReport));
    },
  );
});

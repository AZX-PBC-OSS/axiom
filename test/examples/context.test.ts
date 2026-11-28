import { describe, expect, it } from 'vitest';
import {
  canonicalReport,
  compileExampleSource,
  evaluateExample,
  loadExample,
  resultOf,
} from './support.js';

/**
 * Context: a host-supplied root used in a condition, and the same record without it.
 *
 * A declared `required` root that the host does not supply is `UNKNOWN`, not absent, so the
 * rule cannot pass on an empty context. The second case proves that the same record is
 * undecided rather than refused for a value the author never asked the respondent for.
 */

const example = loadExample('context');

describe('the context capability example', () => {
  it('compiles the authored document to the committed artifact', () => {
    const compiled = compileExampleSource(example);
    if (!compiled.ok) throw new Error(compiled.problems);
    expect(compiled.text).toBe(example.artifactText);
  });

  it('decides the condition from the context the host supplies', () => {
    const evaluated = evaluateExample(example);

    expect(canonicalReport(evaluated.report)).toBe(canonicalReport(example.expectedReport));
    expect(evaluated.report.status).toBe('PASS');
    expect(resultOf(evaluated.report, 'r_region_north').status).toBe('PASS');
    expect(evaluated.readiness.verdict).toBe('SUBMIT');
  });

  it('states UNKNOWN and names the open question when the context is absent', () => {
    const absent = evaluateExample(example, { values: example.input.values }, example.env);

    expect(absent.report.status).toBe('UNKNOWN');
    expect(resultOf(absent.report, 'r_region_north').status).toBe('UNKNOWN');
    expect(absent.readiness.verdict).toBe('UNDETERMINED');
    expect(absent.readiness.blockers).toEqual([]);
    expect(absent.readiness.undeterminedChecks).toContainEqual({
      kind: 'rule',
      ruleId: 'r_region_north',
      messageKey: 'validate.region_north',
    });
  });
});

import { describe, expect, it } from 'vitest';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import {
  canonicalReport,
  compileExampleSource,
  evaluateExample,
  fieldOf,
  loadExample,
  resultOf,
} from './support.js';

/**
 * Conditional required: the badge identifier is required only while the switch asks for a badge.
 *
 * Both halves are asserted. With the condition satisfied and the field empty, the requirement
 * fires and the gate refuses. With the condition unsatisfied and the same empty field, the
 * requirement is not in force, the gate folds `PASS`, and the field is not missing anything.
 */

const example = loadExample('conditional-required');

describe('the conditional required capability example', () => {
  it('compiles the authored document to the committed artifact', () => {
    const compiled = compileExampleSource(example);
    if (!compiled.ok) throw new Error(compiled.problems);
    expect(compiled.text).toBe(example.artifactText);
  });

  it('answers the required case with a missing value and a named blocker', () => {
    const evaluated = evaluateExample(example);
    const state = describeFormState(example.artifact, example.input);

    expect(canonicalReport(evaluated.report)).toBe(canonicalReport(example.expectedReport));
    expect(resultOf(evaluated.report, 'r_f_badge_id_required').status).toBe('PASS');
    expect(resultOf(evaluated.report, 'r_gate_badge').status).toBe('FAIL');
    expect(fieldOf(state, 'f_badge_id').required).toBe(true);
    expect(fieldOf(state, 'f_badge_id').missingRequired).toBe('missing');
    expect(evaluated.readiness.verdict).toBe('BLOCKED');
    expect(evaluated.readiness.blockers).toContainEqual({
      kind: 'required',
      fieldId: 'f_badge_id',
      messageKey: 'validate.badge_required',
    });
  });

  it('leaves the same empty field unrequired when the condition is unsatisfied', () => {
    const notRequired = evaluateExample(example, { values: { f_needs_badge: false } });
    const state = describeFormState(example.artifact, { values: { f_needs_badge: false } });

    expect(resultOf(notRequired.report, 'r_f_badge_id_required').status).toBe('FAIL');
    expect(resultOf(notRequired.report, 'r_gate_badge').status).toBe('PASS');
    expect(fieldOf(state, 'f_badge_id').required).toBe(false);
    expect(fieldOf(state, 'f_badge_id').missingRequired).toBe('satisfied');
    expect(notRequired.readiness.verdict).toBe('SUBMIT');
    expect(notRequired.readiness.blockers).toEqual([]);
  });
});

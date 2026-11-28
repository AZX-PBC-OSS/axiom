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
 * A conditional field, and the same field's value not blocking while hidden.
 *
 * The rule on `f_notes` still folds `FAIL` when the field is hidden — a hidden field's rule
 * result is unchanged — so the case proves the *readiness* gate ignores a control the page does
 * not paint, rather than the rule silently changing its answer.
 */

const example = loadExample('conditional-field');

describe('the conditional field capability example', () => {
  it('compiles the authored document to the committed artifact', () => {
    const compiled = compileExampleSource(example);
    if (!compiled.ok) throw new Error(compiled.problems);
    expect(compiled.text).toBe(example.artifactText);
  });

  it('answers the visible case with the committed report and a named blocker', () => {
    const evaluated = evaluateExample(example);
    expect(canonicalReport(evaluated.report)).toBe(canonicalReport(example.expectedReport));
    expect(evaluated.report.status).toBe('FAIL');
    expect(resultOf(evaluated.report, 'r_notes_open').status).toBe('FAIL');
    expect(evaluated.readiness.verdict).toBe('BLOCKED');
    expect(evaluated.readiness.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_notes_open',
        fieldId: 'f_notes',
        messageKey: 'validate.notes_open',
      },
    ]);
  });

  it('does not block on the same value while the field is hidden', () => {
    const hidden = evaluateExample(example, {
      values: { f_include_notes: false, f_notes: 'blocked' },
    });
    const state = describeFormState(example.artifact, {
      values: { f_include_notes: false, f_notes: 'blocked' },
    });

    expect(fieldOf(state, 'f_notes').visible).toBe(false);
    // The rule's own answer is unchanged; only admission ignores the off-screen control.
    expect(resultOf(hidden.report, 'r_notes_open').status).toBe('FAIL');
    expect(hidden.readiness.verdict).toBe('SUBMIT');
    expect(hidden.readiness.blockers).toEqual([]);
  });
});

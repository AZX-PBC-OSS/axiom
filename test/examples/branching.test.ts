import { describe, expect, it } from 'vitest';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import {
  canonicalReport,
  compileExampleSource,
  evaluateExample,
  fieldOf,
  loadExample,
} from './support.js';

/**
 * Branching: the switch decides whether the follow-up page's two fields exist at all.
 *
 * The vector is the branch switched on. The second record is the same form with the switch off,
 * where the follow-up fields must leave the screen rather than merely stop being required.
 */

const branching = loadExample('branching');

describe('the branching capability example', () => {
  it('compiles the authored document to the committed artifact', () => {
    const compiled = compileExampleSource(branching);
    if (!compiled.ok) throw new Error(compiled.problems);
    expect(compiled.text).toBe(branching.artifactText);
  });

  it('answers the vector with the committed report and a clean readiness verdict', () => {
    const evaluated = evaluateExample(branching);
    expect(canonicalReport(evaluated.report)).toBe(canonicalReport(branching.expectedReport));
    expect(evaluated.report.status).toBe('PASS');
    expect(evaluated.readiness.verdict).toBe('SUBMIT');
    expect(evaluated.readiness.blockers).toEqual([]);
  });

  it('removes both follow-up fields when the branch is switched off', () => {
    const off = describeFormState(branching.artifact, {
      values: { f_request_ref: 'REQ-1', f_needs_follow_up: false },
    });
    const on = describeFormState(branching.artifact, {
      values: { f_request_ref: 'REQ-1', f_needs_follow_up: true },
    });

    expect(fieldOf(on, 'f_follow_up_owner').visible).toBe(true);
    expect(fieldOf(on, 'f_follow_up_note').visible).toBe(true);
    expect(fieldOf(off, 'f_follow_up_owner').visible).toBe(false);
    expect(fieldOf(off, 'f_follow_up_note').visible).toBe(false);
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { PublishGap } from '@azx-pbc/axiom-compiler';
import { removeScratchDirs, runAxiom, scratchDocument } from './cli-harness.js';

/**
 * One reading of a vector's expectation, shared by publish readiness and the CLI's verdict.
 *
 * A `SCREEN_*` string names a screen rule's own outcome. Against a `validate` rule it states
 * nothing, and the two paths used to disagree about that: readiness counted it as the rule
 * firing, so a rule could be published on evidence no run ever compared. These tests pin the
 * one answer both paths now give, including the sentence they refuse it with.
 */

afterEach(removeScratchDirs);

/** The refusal both paths state for a screen outcome on a check. */
const REFUSAL = 'a `validate` rule has no screen outcome, so "SCREEN_FAIL" states nothing about it';

/** A document whose one check embeds two screen outcomes and nothing else. */
function driftedDocument(): Record<string, unknown> {
  return {
    schemaId: 'publish_drift',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_age', primitive: 'integer', control: 'integer' }],
    rules: [
      {
        ruleId: 'r_age',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_age',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.age',
        expr: 'f_age >= 18',
        testCases: [
          { caseId: 'c_refused', values: { f_age: 10 }, expected: 'SCREEN_FAIL' },
          { caseId: 'c_passed', values: { f_age: 20 }, expected: 'SCREEN_PASS' },
        ],
      },
    ],
    messages: { 'validate.age': { en: 'An adult is required.' } },
  };
}

/** The gaps the compiler's declared evidence states for the drifted document. */
function gaps(): readonly PublishGap[] {
  const result = compile(JSON.stringify(driftedDocument()));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.declaredEvidence.gaps;
}

describe('the one expectation decoder', () => {
  it('refuses publish credit for a screen outcome on a check', () => {
    const details = gaps().map((gap) => gap.detail);
    expect(details).toContain(`2 cases did not hold; the first is ${REFUSAL}`);
    // Neither vector is a case where the rule fires, so readiness names that too.
    expect(details).toContain(
      '`r_age` has no case where a `validate` rule fires; requires at least one',
    );
  });

  it('refuses the same case with the same sentence in the CLI', async () => {
    const file = await scratchDocument('drifted.schema.json', driftedDocument());
    const run = runAxiom(['test', file]);
    expect(run.status).toBe(1);
    expect(`${run.stdout}${run.stderr}`).toContain(REFUSAL);
  });
});

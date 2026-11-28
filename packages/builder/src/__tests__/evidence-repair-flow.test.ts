import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compile, parseScenarioSuite, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { PublishVerification } from '@azx-pbc/axiom-compiler';
import {
  createAuthoringStore,
  declaredEvidenceRepairs,
  evidenceSummary,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringStore, EvidenceRepair } from '@azx-pbc/axiom-builder';

/**
 * The repair the Studio's "Add these cases" button performs, executed through the store.
 *
 * A repair exists to *prove* a rule, so the case it writes has to hold: its values must be the
 * ones under which the rule actually decides the branch, and its `expected` must be that decision
 * read back from the artifact rather than a value invented for the branch. These cases take the
 * first gallery template — the one the bug report reproduced in — ask the builder for its repairs,
 * and dispatch each case through `addRuleTestCase` exactly as the Studio does. The verdict they
 * assert is the publisher's, derived by `verifyPublishReadiness` over the executed cases.
 *
 * The flow is measured before and after every click because the reported defect was a repair that
 * *increased* the problem count: a case that could not hold is worse than no case, and a counter
 * that falls while the rule stays unproved is the author's only repair spent for nothing.
 */
const INTAKE_SCHEMA = fileURLToPath(
  new URL('../../../../spec/corpus/business-process/intake-request/schema.json', import.meta.url),
);

function templateStore(): AuthoringStore {
  const parsed: unknown = JSON.parse(readFileSync(INTAKE_SCHEMA, 'utf8'));
  const read = readDocument(parsed);
  if (!read.ok) {
    throw new Error(`the intake template is not an authoring document: ${read.refusal.code}`);
  }
  return createAuthoringStore(read.document);
}

function compileStore(store: AuthoringStore) {
  const compiled = compile(serializeDocument(store.getState().document));
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled;
}

function verifyStore(store: AuthoringStore): PublishVerification {
  return verifyPublishReadiness(compileStore(store).schema);
}

/** The verdict's gaps, or none: the `ready` branch states no gap member. */
function gapsOf(verification: PublishVerification) {
  return verification.ready ? [] : verification.gaps;
}

function dispatchOk(store: AuthoringStore, command: AuthoringCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    throw new Error(
      `${command.kind} was refused: ${outcome.refusal.path} ${outcome.refusal.detail}`,
    );
  }
}

/** One click of "Add these cases": every case the repair names, in the order it names them. */
function click(store: AuthoringStore, repair: EvidenceRepair): void {
  for (const suggested of repair.testCases) {
    dispatchOk(store, {
      kind: 'addRuleTestCase',
      ruleId: repair.ruleId,
      testCase: {
        caseId: suggested.caseId,
        expected: suggested.expected,
        values: suggested.values,
      },
    });
  }
}

/** How many repairs still offer the button, and how many cases they would write. */
function repairCounts(store: AuthoringStore): {
  readonly unproved: number;
  readonly offered: number;
} {
  const compiled = compileStore(store);
  const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);
  return {
    unproved: compiled.declaredEvidence.gaps.length,
    offered: repairs.filter((repair) => repair.testCases.length > 0).length,
  };
}

describe('the first template can be proved from its own publish panel', () => {
  it('writes cases that hold, and every repair closes a gap rather than opening one', () => {
    const store = templateStore();
    const compiled = compileStore(store);
    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);

    // The template reports one declared gap per rule, and every rule is one the repair can prove.
    expect(compiled.declaredEvidence.gaps).toHaveLength(10);
    expect(repairs).toHaveLength(10);
    expect(repairs.every((repair) => repair.testCases.length > 0)).toBe(true);

    let problems = gapsOf(verifyStore(store)).length;
    expect(problems).toBeGreaterThan(0);
    expect(verifyStore(store).ready).toBe(false);

    for (const repair of repairs) {
      const before = repairCounts(store);
      click(store, repair);
      const after = repairCounts(store);
      const verification = verifyStore(store);
      const now = gapsOf(verification).length;

      // A case that cannot hold would add a failed-vector gap. A repair must never do that, and
      // it must never leave the rule as unproved as it found it while taking the button away.
      expect(verification.vectors.flatMap((vector) => (vector.verdict.ok ? [] : [vector]))).toEqual(
        [],
      );
      expect(now).toBeLessThanOrEqual(problems);
      expect(after.offered).toBeLessThanOrEqual(before.offered);
      // The button may only disappear when the rule it repaired is no longer unproved: taking
      // the author's one repair away while the rule stays unproved is the reported defect.
      if (after.offered < before.offered) expect(after.unproved).toBeLessThan(before.unproved);
      problems = now;
    }

    const verification = verifyStore(store);
    expect(verification.ready).toBe(true);
    expect(gapsOf(verification)).toEqual([]);
    // The Tests panel and the Publish section read one summary: same cases, same failures,
    // nothing pending and nothing unverified.
    expect(evidenceSummary(compileStore(store).schema, verification)).toEqual({
      cases: 16,
      failed: 0,
      pending: 0,
      unverified: 0,
      allPassed: true,
    });
  });

  it('writes each case twice without writing it twice', () => {
    const store = templateStore();
    const compiled = compileStore(store);
    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);
    for (const repair of repairs) click(store, repair);

    const settled = serializeDocument(store.getState().document);
    for (const repair of repairs) {
      for (const suggested of repair.testCases) {
        const outcome = store.dispatch({
          kind: 'addRuleTestCase',
          ruleId: repair.ruleId,
          testCase: {
            caseId: suggested.caseId,
            expected: suggested.expected,
            values: suggested.values,
          },
        });
        expect(outcome).toMatchObject({ ok: false, refusal: { code: 'DUPLICATE_ID' } });
      }
    }

    expect(serializeDocument(store.getState().document)).toBe(settled);
    const recompiled = compileStore(store);
    expect(declaredEvidenceRepairs(recompiled.declaredEvidence, recompiled.schema)).toEqual([]);
    expect(verifyStore(store).ready).toBe(true);
  });

  it('does not claim all tests passed when an existing case fails', () => {
    const store = templateStore();
    dispatchOk(store, {
      kind: 'addRuleTestCase',
      ruleId: 'r_email_shape',
      testCase: {
        caseId: 'c_contradicted',
        values: { f_requester_email: 'a@example.co' },
        expected: 'FAIL',
      },
    });
    const schema = compileStore(store).schema;
    const summary = evidenceSummary(schema, verifyPublishReadiness(schema));

    expect(summary.failed).toBe(1);
    expect(summary.allPassed).toBe(false);
    expect(summary.pending).toBeGreaterThan(0);
  });

  it('does not claim all tests passed when a case exists that the run never verified', () => {
    const store = templateStore();
    const compiled = compileStore(store);
    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);
    for (const repair of repairs) click(store, repair);
    const schema = compileStore(store).schema;

    const verified = verifyPublishReadiness(schema);
    expect(evidenceSummary(schema, verified)).toEqual({
      cases: 16,
      failed: 0,
      pending: 0,
      unverified: 0,
      allPassed: true,
    });

    // A run refused before it executes anything still holds an artifact whose cases exist. The
    // summary must count those cases as unverified rather than report the last clean run.
    const parsed = parseScenarioSuite(
      JSON.stringify({
        suiteVersion: 1,
        defaults: { tier: 'client' },
        scenarios: [
          {
            scenarioId: 's_client',
            given: { values: {} },
            expect: { rules: [{ ruleId: 'r_email_shape', outcome: 'FAIL' }] },
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    const refused = verifyPublishReadiness(schema, {
      environment: { tier: 'server' },
      suites: [parsed.suite],
    });

    expect(refused.ready).toBe(false);
    expect(gapsOf(refused)).toContainEqual(
      expect.objectContaining({ kind: 'conflicting_environment' }),
    );
    const summary = evidenceSummary(schema, refused);
    expect(summary.unverified).toBe(16);
    expect(summary.allPassed).toBe(false);
  });
});

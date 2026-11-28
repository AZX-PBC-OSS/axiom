import { describe, expect, it } from 'vitest';
import { compile, parseScenarioSuite, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import {
  createAuthoringStore,
  createEmptySchema,
  declaredEvidenceRepairs,
  notCausalRepairs,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringStore } from '@azx-pbc/axiom-builder';

/**
 * The evidence a store-built document can produce.
 *
 * A command-authored form used to be `ready: false` by construction: `declaredEvidence.gaps`
 * named `$.rules[i].testCases`, and no command wrote that member. These cases prove the store
 * writes the vectors the publish gate executes, that a gate's own cases credit the gate, and
 * that a gate *verdict* assertion — which earns `not_causal` — is answered with the exact
 * gate-item assertion to write instead.
 */

function emptyStore(): AuthoringStore {
  return createAuthoringStore(
    createEmptySchema({ schemaId: 'evidenced_form', defaultLocale: 'en', locales: ['en'] }),
  );
}

function dispatchOk(store: AuthoringStore, command: AuthoringCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    throw new Error(
      `${command.kind} was refused: ${outcome.refusal.path} ${outcome.refusal.detail}`,
    );
  }
}

function suiteOf(scenarios: readonly Record<string, unknown>[]): ScenarioSuiteDocument {
  const parsed = parseScenarioSuite(JSON.stringify({ suiteVersion: 1, scenarios }));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  return parsed.suite;
}

/** One validated decimal field with both of its branches embedded as cases. */
function validatedStore(): AuthoringStore {
  const store = emptyStore();
  dispatchOk(store, {
    kind: 'addField',
    field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
  });
  dispatchOk(store, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_positive',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_measure',
      message: 'Measure must be positive',
      expression: { mode: 'advanced', source: 'f_measure > decimal "0"' },
      testCases: [
        { caseId: 'c_negative', values: { f_measure: '-1' }, expected: 'FAIL' },
        { caseId: 'c_positive', values: { f_measure: '1' }, expected: 'PASS' },
      ],
    },
  });
  return store;
}

/** One gate over one decimal field, with no evidence of its own. */
function gatedStore(): AuthoringStore {
  const store = emptyStore();
  dispatchOk(store, {
    kind: 'addField',
    field: { fieldId: 'f_amount', label: 'Amount', primitive: 'decimal', control: 'decimal' },
  });
  dispatchOk(store, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      message: 'The amount gate did not pass',
      expression: { mode: 'advanced', source: 'true' },
      gate: {
        hard: true,
        items: [
          {
            itemId: 'i_amount',
            message: 'The amount is too small',
            expression: { mode: 'advanced', source: 'f_amount > decimal "10"' },
          },
        ],
      },
    },
  });
  return store;
}

function compileStore(store: AuthoringStore) {
  const compiled = compile(serializeDocument(store.getState().document));
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled;
}

describe('a command-authored form and its evidence', () => {
  it('reaches ready:true from the vectors its own commands wrote', () => {
    const compiled = compileStore(validatedStore());

    expect(compiled.schema.rules?.[0]?.testCases).toHaveLength(2);
    expect(compiled.declaredEvidence.gaps).toEqual([]);

    const verification = verifyPublishReadiness(compiled.schema);
    expect(verification.ready).toBe(true);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_positive', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
    ]);
  });

  it('credits a gate through its own embedded cases', () => {
    const store = gatedStore();
    dispatchOk(store, {
      kind: 'addRuleTestCase',
      ruleId: 'r_gate',
      testCase: { caseId: 'c_small', values: { f_amount: '1' }, expected: 'FAIL' },
    });
    dispatchOk(store, {
      kind: 'addRuleTestCase',
      ruleId: 'r_gate',
      testCase: { caseId: 'c_large', values: { f_amount: '20' }, expected: 'PASS' },
    });
    const compiled = compileStore(store);

    expect(compiled.declaredEvidence.gaps).toEqual([]);
    const verification = verifyPublishReadiness(compiled.schema);
    expect(verification.ready).toBe(true);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_gate', kind: 'gate', attempts: 2, firing: true, nonFiring: true },
    ]);
  });

  it('names the exact rule assertion a gate verdict assertion cannot give', () => {
    const compiled = compileStore(gatedStore());
    // A gate has no cases of its own yet, so the compile names the path to repair.
    expect(compiled.declaredEvidence.gaps.map((gap) => gap.path)).toEqual(['$.rules[0].testCases']);

    const verification = verifyPublishReadiness(compiled.schema, {
      suites: [
        suiteOf([
          {
            scenarioId: 's_small',
            given: { values: { f_amount: '1' } },
            // A gate *verdict* assertion: it proves what happened, not which rule branch ran.
            expect: { gates: { r_gate: { status: 'FAIL' } } },
          },
        ]),
      ],
    });
    expect(verification.ready).toBe(false);
    expect(verification.observedOnly).toContainEqual({
      target: { kind: 'gateStatus', ruleId: 'r_gate' },
      refusal: 'not_causal',
    });

    const repairs = notCausalRepairs(verification, compiled.schema);
    expect(repairs).toHaveLength(1);
    expect(repairs[0]?.assertions).toEqual([
      { kind: 'rule', ruleId: 'r_gate', expected: 'FAIL' },
      { kind: 'rule', ruleId: 'r_gate', expected: 'PASS' },
    ]);
    expect(repairs[0]?.repair).toContain('expect.rules');
    expect(repairs[0]?.repair).toContain('r_gate');
  });

  it('names the assertion in the declared gap itself', () => {
    const compiled = compileStore(gatedStore());
    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);

    expect(repairs).toHaveLength(1);
    expect(repairs[0]?.gap.kind).toBe('no_evidence');
    expect(repairs[0]?.assertions).toEqual([
      { kind: 'rule', ruleId: 'r_gate', expected: 'FAIL' },
      { kind: 'rule', ruleId: 'r_gate', expected: 'PASS' },
    ]);
    expect(repairs[0]?.repair).toContain('r_gate');
    expect(repairs[0]?.repair).toContain('expect.rules');
  });

  it('credits a gate through the rule assertions the repair names', () => {
    const compiled = compileStore(gatedStore());
    const verification = verifyPublishReadiness(compiled.schema, {
      suites: [
        suiteOf([
          {
            scenarioId: 's_small',
            given: { values: { f_amount: '1' } },
            expect: { rules: [{ ruleId: 'r_gate', outcome: 'FAIL' }] },
          },
          {
            scenarioId: 's_large',
            given: { values: { f_amount: '20' } },
            expect: { rules: [{ ruleId: 'r_gate', outcome: 'PASS' }] },
          },
        ]),
      ],
    });

    expect(verification.ready).toBe(true);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_gate', kind: 'gate', attempts: 2, firing: true, nonFiring: true },
    ]);
  });
});

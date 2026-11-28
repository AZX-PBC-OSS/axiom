import { describe, expect, it } from 'vitest';
import { compile, parseScenarioSuite, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';
import type { AuthoringStore } from '@azx-pbc/axiom-builder';
import { commitTranslations } from './fixtures.js';

/**
 * Publishing a store-authored document.
 *
 * The authoring store declares fields, rules, messages and layout, and no test case: evidence is a
 * scenario suite executed against the compiled artifact. External suites are therefore the
 * supported publish channel — the document is publishable the moment a suite covers every rule it
 * declares, with no embedded case of its own.
 */

/** A store with one validated measure: the smallest authored document that carries a rule. */
function measureStore(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'measured', defaultLocale: 'en', locales: ['en'] }),
  );
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
  });
  store.dispatch({
    kind: 'addRule',
    rule: {
      ruleId: 'r_positive',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_measure',
      message: 'Measure must be positive',
      expression: { mode: 'advanced', source: 'f_measure > decimal "0"' },
    },
  });
  commitTranslations(store);
  return store;
}

/** A suite read through the closed document parser. */
function suiteOf(scenarios: readonly Record<string, unknown>[]): ScenarioSuiteDocument {
  const parsed = parseScenarioSuite(JSON.stringify({ suiteVersion: 1, scenarios }));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  return parsed.suite;
}

describe('a store-authored document', () => {
  it('declares no evidence of its own and is published through an external suite', () => {
    const store = measureStore();
    expect(store.getState().diagnostics).toEqual([]);
    const compiled = compile(JSON.stringify(store.getState().document));
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    // The store authors declarations, never cases, so a compile can only state the gap.
    expect(compiled.schema.rules?.[0]?.testCases).toBeUndefined();
    expect(compiled.declaredEvidence.gaps).toEqual([
      {
        kind: 'no_evidence',
        ruleId: 'r_positive',
        path: '$.rules[0].testCases',
        detail:
          '`r_positive` has no embedded vector and no scenario assertion; requires one firing and one non-firing case to publish (a validate rule fires FAIL)',
      },
    ]);

    const verification = verifyPublishReadiness(compiled.schema, {
      suites: [
        suiteOf([
          {
            scenarioId: 's_negative',
            given: { values: { f_measure: '-1' } },
            expect: { rules: [{ ruleId: 'r_positive', outcome: 'FAIL' }] },
          },
          {
            scenarioId: 's_positive',
            given: { values: { f_measure: '1' } },
            expect: { rules: [{ ruleId: 'r_positive', outcome: 'PASS' }] },
          },
        ]),
      ],
    });
    // Nothing embedded ran, and the suite is the evidence that published it.
    expect(verification.vectors).toEqual([]);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_positive', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
    ]);
    expect(verification.ready).toBe(true);
  });
});

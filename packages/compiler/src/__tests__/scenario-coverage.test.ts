import { describe, expect, it } from 'vitest';
import { compile, runScenarioSuite, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { AssertionCredit, ScenarioResult, ScenarioSuiteReport } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { adultScenario, runSuite, scenarioSuite, suiteOf } from './scenario-fixture.js';

/**
 * The coverage credit a passing assertion earns.
 *
 * Credit is evidence a publisher acts on, so this table is exhaustive in both directions: an
 * assertion about a rule the device evaluated is evidence, and every way a pass can be true
 * without proving what a rule did earns nothing and names why.
 */

/** The one scenario result a fixture suite holds. */
function onlyScenario(report: ScenarioSuiteReport): ScenarioResult {
  if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
  const [first, ...rest] = report.scenarios;
  if (first === undefined || rest.length > 0) throw new Error('expected one scenario');
  return first;
}

/** The credit one assertion on a rule earned. */
function creditOf(result: ScenarioResult, ruleId: string): AssertionCredit {
  const assertion = result.assertions.find(
    (entry) => entry.passed && entry.target.kind === 'rule' && entry.target.ruleId === ruleId,
  );
  if (assertion === undefined || !assertion.passed) {
    throw new Error(`no passing assertion on ${ruleId}: ${JSON.stringify(result.assertions)}`);
  }
  return assertion.credit;
}

/** The credit the assertion on one field earned. */
function fieldCreditOf(result: ScenarioResult, fieldId: string): AssertionCredit {
  const assertion = result.assertions.find(
    (entry) => entry.passed && 'fieldId' in entry.target && entry.target.fieldId === fieldId,
  );
  if (assertion === undefined || !assertion.passed) {
    throw new Error(`no passing assertion on ${fieldId}: ${JSON.stringify(result.assertions)}`);
  }
  return assertion.credit;
}

/** The credit a gate item assertion earned. */
function itemCreditOf(result: ScenarioResult, itemId: string): AssertionCredit {
  const assertion = result.assertions.find(
    (entry) => entry.passed && entry.target.kind === 'gateItem' && entry.target.itemId === itemId,
  );
  if (assertion === undefined || !assertion.passed) {
    throw new Error(`no passing assertion on item ${itemId}`);
  }
  return assertion.credit;
}

/** The record the fixture form is ready on: an adult, named, in a served region, with one row. */
const ADULT: Readonly<Record<string, unknown>> = {
  f_age: 30,
  f_name: 'Ada',
  f_region: 'AU',
  f_items: [{ f_code: 'a', f_qty: 3, f_ok: true }],
};

/** The record with some members replaced (a replaced member set to `undefined` is dropped). */
function recordOf(replaced: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  const record: Record<string, unknown> = { ...ADULT, ...replaced };
  for (const [fieldId, value] of Object.entries(record)) {
    if (value === undefined) delete record[fieldId];
  }
  return record;
}

/** A scenario over the fixture form with one record replaced. */
function scenarioWith(
  values: Readonly<Record<string, unknown>>,
  expect: Record<string, unknown>,
): Record<string, unknown> {
  return {
    scenarioId: 's_credit',
    given: { values, datasets: ['t_region'] },
    expect,
  };
}

/** One canonical money value. */
function money(minor: string, currency: string): Record<string, unknown> {
  return { minor, currency, scale: 2 };
}

/** A form whose one row member is enabled by a row-scoped rule. */
function rowEnabledSchema(): CompiledSchema {
  const compiled = compile(
    JSON.stringify({
      schemaId: 'demo_row_enabled',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_gate', primitive: 'boolean', control: 'checkbox' },
            { fieldId: 'f_ok', primitive: 'boolean', control: 'switch' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_ok_enabled',
          kind: 'enabled',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_ok',
          evaluateOn: 'client',
          expr: '$it.f_gate',
        },
      ],
    }),
  );
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled.schema;
}

/** One record of two rows over that form, read under the access the case names. */
function rowEnabledSuite(
  access: 'read_write' | 'read_only',
  facts: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return {
    suiteVersion: 1,
    defaults: { accessOverlay: { accessVersion: 1, defaultAccess: access, rules: [] } },
    scenarios: [
      {
        scenarioId: 's_rows',
        given: {
          values: {
            f_rows: [
              { f_code: 'a', f_gate: true, f_ok: true },
              { f_code: 'b', f_gate: false, f_ok: false },
            ],
          },
        },
        expect: { rows: { f_ok: facts } },
      },
    ],
  };
}

describe('credit an assertion about a rule earns', () => {
  it('credits a rule the device evaluated, and says whether it fired', () => {
    const firing = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(recordOf({ f_age: 10 }), { rules: [{ ruleId: 'r_age', outcome: 'FAIL' }] }),
        ]),
      ),
    );
    expect(creditOf(firing, 'r_age')).toEqual({
      coverageEligible: true,
      subject: { kind: 'rule', ruleId: 'r_age' },
      fired: true,
    });
    const holding = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(recordOf(), { rules: [{ ruleId: 'r_age', outcome: 'PASS' }] }),
        ]),
      ),
    );
    expect(creditOf(holding, 'r_age')).toEqual({
      coverageEligible: true,
      subject: { kind: 'rule', ruleId: 'r_age' },
      fired: false,
    });
  });

  it('credits the row an item assertion names', () => {
    const result = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(recordOf(), { rules: [{ ruleId: 'r_qty', rowKey: 'a', outcome: 'PASS' }] }),
        ]),
      ),
    );
    expect(creditOf(result, 'r_qty')).toEqual({
      coverageEligible: true,
      subject: { kind: 'rule', ruleId: 'r_qty', rowKey: 'a' },
      fired: false,
    });
  });

  it('credits a gate item assertion to that item', () => {
    const result = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(recordOf({ f_name: undefined, f_items: [] }), {
            gateItems: [{ ruleId: 'r_gate', itemId: 'g_name', outcome: 'FAIL' }],
          }),
        ]),
      ),
    );
    expect(itemCreditOf(result, 'g_name')).toEqual({
      coverageEligible: true,
      subject: { kind: 'gateItem', ruleId: 'r_gate', itemId: 'g_name' },
      fired: true,
    });
  });

  it('credits a computed value to the rule that wrote it', () => {
    const result = onlyScenario(
      runSuite(scenarioSuite([scenarioWith(recordOf(), { computed: { f_total: 1 } })])),
    );
    expect(fieldCreditOf(result, 'f_total')).toEqual({
      coverageEligible: true,
      subject: { kind: 'rule', ruleId: 'c_total' },
      fired: true,
    });
  });

  it('credits a default the record did not override', () => {
    const result = onlyScenario(
      runSuite(scenarioSuite([scenarioWith(recordOf(), { computed: { f_label: 'named' } })])),
    );
    expect(fieldCreditOf(result, 'f_label')).toEqual({
      coverageEligible: true,
      subject: { kind: 'rule', ruleId: 'd_label' },
      fired: true,
    });
  });

  it('credits a hidden field to the one visible rule that refused it', () => {
    const result = onlyScenario(
      runSuite(
        scenarioSuite([scenarioWith(recordOf({ f_age: null }), { hiddenFields: ['f_note'] })]),
      ),
    );
    expect(fieldCreditOf(result, 'f_note')).toEqual({
      coverageEligible: true,
      subject: { kind: 'rule', ruleId: 'r_note_visible' },
      fired: false,
    });
  });

  it('credits a shown field to the one visible rule that passed', () => {
    const result = onlyScenario(
      runSuite(scenarioSuite([scenarioWith(recordOf(), { visibleFields: ['f_note'] })])),
    );
    expect(fieldCreditOf(result, 'f_note')).toEqual({
      coverageEligible: true,
      subject: { kind: 'rule', ruleId: 'r_note_visible' },
      fired: true,
    });
  });

  it('credits a required field, missing or present, to the one required rule', () => {
    const missing = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(recordOf({ f_name: undefined }), { missingRequiredFields: ['f_name'] }),
        ]),
      ),
    );
    expect(fieldCreditOf(missing, 'f_name')).toEqual({
      coverageEligible: true,
      subject: { kind: 'rule', ruleId: 'r_name_required' },
      fired: true,
    });
    const present = onlyScenario(
      runSuite(scenarioSuite([scenarioWith(recordOf(), { requiredFields: ['f_name'] })])),
    );
    expect(fieldCreditOf(present, 'f_name')).toEqual({
      coverageEligible: true,
      subject: { kind: 'rule', ruleId: 'r_name_required' },
      fired: true,
    });
  });

  it('credits a disabled field to the one enabled rule that refused it', () => {
    const result = onlyScenario(
      runSuite(scenarioSuite([scenarioWith(recordOf(), { disabledFields: ['f_locked'] })])),
    );
    expect(fieldCreditOf(result, 'f_locked')).toEqual({
      coverageEligible: true,
      subject: { kind: 'rule', ruleId: 'r_lock' },
      fired: false,
    });
  });

  it('refuses credit for a field the access answer disabled, whatever its rule decided', () => {
    // A read-only record disables every field, so `disabledFields` passing there witnesses the
    // access answer rather than the rule — even when the rule also refused to enable it.
    const result = onlyScenario(
      runSuite({
        suiteVersion: 1,
        defaults: {
          accessOverlay: { accessVersion: 1, defaultAccess: 'read_only', rules: [] },
        },
        scenarios: [scenarioWith(recordOf(), { disabledFields: ['f_locked'] })],
      }),
    );
    expect(fieldCreditOf(result, 'f_locked')).toEqual({
      coverageEligible: false,
      refusal: 'ambiguous',
    });
  });

  it('credits a row’s enablement to the item rule that decided it', () => {
    // The same rule decided both rows, so each row fact proves the branch that row took.
    const report = runScenarioSuite(
      rowEnabledSchema(),
      suiteOf(rowEnabledSuite('read_write', { a: { enabled: true }, b: { enabled: false } })),
    );
    const result = onlyScenario(report);
    expect(
      result.assertions.map((assertion) => (assertion.passed ? assertion.credit : undefined)),
    ).toEqual([
      {
        coverageEligible: true,
        subject: { kind: 'rule', ruleId: 'r_ok_enabled', rowKey: 'a' },
        fired: true,
      },
      {
        coverageEligible: true,
        subject: { kind: 'rule', ruleId: 'r_ok_enabled', rowKey: 'b' },
        fired: false,
      },
    ]);
  });

  it('refuses credit for a row the access answer disabled', () => {
    // A read-only record leaves a row `enabled: false` whatever the rule decided, so row b's
    // refusal to enable is the access answer's fact, not the rule's.
    const report = runScenarioSuite(
      rowEnabledSchema(),
      suiteOf(rowEnabledSuite('read_only', { b: { enabled: false } })),
    );
    expect(fieldCreditOf(onlyScenario(report), 'f_ok')).toEqual({
      coverageEligible: false,
      refusal: 'ambiguous',
    });
  });

  it('credits each field one multi-target rule directly decides', () => {
    const compiled = compile(
      JSON.stringify({
        schemaId: 'demo_shared_visibility',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
          { fieldId: 'f_first', primitive: 'string', control: 'text' },
          { fieldId: 'f_second', primitive: 'string', control: 'text' },
        ],
        rules: [
          {
            ruleId: 'r_shared_visibility',
            kind: 'visible',
            scope: 'record',
            fieldIds: ['f_first', 'f_second'],
            evaluateOn: 'client',
            expr: 'f_flag',
          },
        ],
      }),
    );
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    const verification = verifyPublishReadiness(compiled.schema, {
      suites: [
        suiteOf({
          suiteVersion: 1,
          scenarios: [
            {
              scenarioId: 's_shown',
              given: { values: { f_flag: true } },
              expect: { visibleFields: ['f_first', 'f_second'] },
            },
            {
              scenarioId: 's_hidden',
              given: { values: { f_flag: false } },
              expect: { hiddenFields: ['f_first', 'f_second'] },
            },
          ],
        }),
      ],
    });
    expect(verification.coverage).toEqual([
      {
        ruleId: 'r_shared_visibility',
        kind: 'visible',
        attempts: 4,
        firing: true,
        nonFiring: true,
      },
    ]);
    expect(verification.ready).toBe(true);
  });

  it('refuses credit for a consequence no single rule decided', () => {
    // A field is visible without any `visible` rule, so a shown field names none of them.
    const result = onlyScenario(
      runSuite(scenarioSuite([scenarioWith(recordOf(), { visibleFields: ['f_age'] })])),
    );
    expect(fieldCreditOf(result, 'f_age')).toEqual({
      coverageEligible: false,
      refusal: 'ambiguous',
    });
  });

  it('credits a row fact to the item rule that decided that row', () => {
    const result = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(recordOf(), {
            rows: { f_qty: { a: { required: true, missingRequired: 'satisfied' } } },
          }),
        ]),
      ),
    );
    expect(
      result.assertions.map((assertion) => (assertion.passed ? assertion.credit : undefined)),
    ).toEqual([
      {
        coverageEligible: true,
        subject: { kind: 'rule', ruleId: 'r_qty_required', rowKey: 'a' },
        fired: true,
      },
      {
        coverageEligible: true,
        subject: { kind: 'rule', ruleId: 'r_qty_required', rowKey: 'a' },
        fired: true,
      },
    ]);
  });

  it('refuses to credit a field-level aggregate to the item rule beneath it', () => {
    // The member is required because its one addressed row is required. That aggregate does not
    // prove the item rule's folded branch: another row could take the other branch, and this
    // assertion names no row whose result could be evidence.
    const result = onlyScenario(
      runSuite(scenarioSuite([scenarioWith(recordOf(), { requiredFields: ['f_qty'] })])),
    );
    expect(fieldCreditOf(result, 'f_qty')).toEqual({
      coverageEligible: false,
      refusal: 'ambiguous',
    });
  });

  it('reads a satisfied row requirement’s branch from the rule, not from presence', () => {
    // Both rows hold a quantity, but only row a's rule requires it. If `satisfied` were treated
    // as proof of firing merely because a value is present, row b would mint the wrong branch.
    const result = onlyScenario(
      runSuite(
        scenarioSuite([
          adultScenario({
            rows: {
              f_qty: {
                a: { missingRequired: 'satisfied' },
                b: { missingRequired: 'satisfied' },
              },
            },
          }),
        ]),
      ),
    );
    expect(
      result.assertions.map((assertion) => (assertion.passed ? assertion.credit : undefined)),
    ).toEqual([
      {
        coverageEligible: true,
        subject: { kind: 'rule', ruleId: 'r_qty_required', rowKey: 'a' },
        fired: true,
      },
      {
        coverageEligible: true,
        subject: { kind: 'rule', ruleId: 'r_qty_required', rowKey: 'b' },
        fired: false,
      },
    ]);
  });

  it('refuses credit for a row fact that follows from no one rule', () => {
    // `fillable` folds visibility, enablement, writability and writers together, so no single
    // rule owns it.
    const result = onlyScenario(
      runSuite(
        scenarioSuite([scenarioWith(recordOf(), { rows: { f_qty: { a: { fillable: true } } } })]),
      ),
    );
    expect(fieldCreditOf(result, 'f_qty')).toEqual({
      coverageEligible: false,
      refusal: 'not_causal',
    });
  });

  it('refuses credit for a rule that raised an engine error', () => {
    const result = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(recordOf({ f_amount: money('100', 'AUD'), f_fee: money('200', 'USD') }), {
            rules: [{ ruleId: 'c_sum', outcome: 'UNKNOWN' }],
          }),
        ]),
      ),
    );
    expect(creditOf(result, 'c_sum')).toEqual({
      coverageEligible: false,
      refusal: 'engine_error',
    });
  });

  it('refuses credit for a default the record overrode', () => {
    const result = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(recordOf({ f_label: 'kept', f_label_override: 'mine' }), {
            computed: { f_label: 'kept' },
          }),
        ]),
      ),
    );
    expect(fieldCreditOf(result, 'f_label')).toEqual({
      coverageEligible: false,
      refusal: 'override',
    });
  });

  it('refuses credit for an explicit rule value an active default override supplied', () => {
    const result = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(recordOf({ f_label: 'kept', f_label_override: 'mine' }), {
            rules: [{ ruleId: 'd_label', value: 'kept' }],
          }),
        ]),
      ),
    );
    expect(creditOf(result, 'd_label')).toEqual({
      coverageEligible: false,
      refusal: 'override',
    });
  });

  it('distinguishes produced and overridden row values', () => {
    const result = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(
            recordOf({
              f_items: [
                { f_code: 'a', f_qty: 3, f_ok: true },
                {
                  f_code: 'b',
                  f_qty: 0,
                  f_ok: false,
                  f_row_label: 'kept',
                  f_row_override: 'mine',
                },
              ],
            }),
            {
              rules: [
                { ruleId: 'd_row_label', rowKey: 'a', value: 'generated' },
                { ruleId: 'd_row_label', rowKey: 'b', value: 'kept' },
              ],
            },
          ),
        ]),
      ),
    );
    expect(
      result.assertions.map((assertion) => (assertion.passed ? assertion.credit : undefined)),
    ).toEqual([
      {
        coverageEligible: true,
        subject: { kind: 'rule', ruleId: 'd_row_label', rowKey: 'a' },
        fired: true,
      },
      { coverageEligible: false, refusal: 'override' },
    ]);
  });

  it('refuses credit for a server rule the device deferred', () => {
    const result = onlyScenario(
      runSuite(
        scenarioSuite([
          {
            scenarioId: 's_client',
            given: { values: recordOf(), tier: 'client' },
            expect: { rules: [{ ruleId: 'r_server', outcome: 'DEFERRED' }] },
          },
        ]),
      ),
    );
    expect(creditOf(result, 'r_server')).toEqual({
      coverageEligible: false,
      refusal: 'deferred',
    });
  });

  it('refuses credit for a row rule over no rows', () => {
    const result = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(recordOf({ f_items: [] }), {
            rules: [{ ruleId: 'r_qty', outcome: 'PASS' }],
          }),
        ]),
      ),
    );
    expect(creditOf(result, 'r_qty')).toEqual({ coverageEligible: false, refusal: 'no_rows' });
  });

  it('refuses credit for a field hidden by its access state rather than a rule', () => {
    const result = onlyScenario(
      runSuite({
        suiteVersion: 1,
        defaults: {
          accessOverlay: {
            accessVersion: 2,
            defaultAccess: 'read_write',
            rules: [{ kind: 'exact', match: 'f_note', access: 'hidden' }],
          },
        },
        scenarios: [scenarioWith(recordOf(), { hiddenFields: ['f_note'] })],
      }),
    );
    expect(fieldCreditOf(result, 'f_note')).toEqual({
      coverageEligible: false,
      refusal: 'ambiguous',
    });
  });

  it('reports a firing no assertion covered as unasserted', () => {
    const result = onlyScenario(
      runSuite(scenarioSuite([scenarioWith(recordOf({ f_age: 10 }), { ready: false })])),
    );
    expect(result.unasserted).toContainEqual({
      target: { kind: 'rule', ruleId: 'r_age' },
      credit: { coverageEligible: false, refusal: 'unasserted' },
    });
  });

  it('reports the sibling gate item a suite did not assert', () => {
    const result = onlyScenario(
      runSuite(
        scenarioSuite([
          scenarioWith(recordOf({ f_name: undefined, f_items: [] }), {
            gateItems: [{ ruleId: 'r_gate', itemId: 'g_age', outcome: 'PASS' }],
            ready: false,
          }),
        ]),
      ),
    );
    expect(result.unasserted).toContainEqual({
      target: { kind: 'gateItem', ruleId: 'r_gate', itemId: 'g_name' },
      credit: { coverageEligible: false, refusal: 'unasserted' },
    });
  });

  it('never credits an ergonomic expectation about the form', () => {
    const result = onlyScenario(
      runSuite(scenarioSuite([scenarioWith(recordOf(), { ready: true })])),
    );
    const ready = result.assertions.find((assertion) => assertion.target.kind === 'ready');
    if (ready === undefined || !ready.passed) throw new Error('the ready assertion did not pass');
    expect(ready.credit).toEqual({ coverageEligible: false, refusal: 'not_causal' });
  });
});

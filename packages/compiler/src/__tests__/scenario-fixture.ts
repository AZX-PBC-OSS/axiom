import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { ScenarioSuiteDocument, ScenarioSuiteReport } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import { parseScenarioSuite, runScenarioSuite } from '@azx-pbc/axiom-compiler';

/**
 * The schema, the tables and the helpers a scenario-suite test reads.
 *
 * The document is one small form with a rule of every kind: a field check, a conditional
 * visibility, a requirement, a conditional enablement, a writer, a row-scoped requirement and
 * check, a gate with two items, a screen with a refer condition, a default writer that can be
 * overridden, a server-tier check, and a data-bound set. It is built as a value so a probe can
 * replace one member and a mutation can never pass by failing to find the text it meant.
 */

/** The declared table the data-bound rule reads. */
export const TABLES: readonly LookupTableDocument[] = [
  {
    tableId: 't_region',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'set',
    values: ['AU', 'NZ'],
  },
];

/** The same table one version later: a store serving it has drifted from the artifact's pin. */
export const TABLES_V2: readonly LookupTableDocument[] = [
  {
    tableId: 't_region',
    tableVersion: 2,
    binding: 'behavior',
    kind: 'set',
    values: ['AU', 'NZ', 'US'],
  },
];

/** The schema document a scenario suite is judged against, with one member replaced per probe. */
function scenarioDocument(): Record<string, unknown> {
  return {
    schemaId: 'demo_scenarios',
    schemaVersion: 3,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_name', primitive: 'string', control: 'text' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_locked', primitive: 'string', control: 'text' },
      { fieldId: 'f_region', primitive: 'string', control: 'text' },
      { fieldId: 'f_label', primitive: 'string', control: 'text' },
      { fieldId: 'f_label_override', primitive: 'string', control: 'text' },
      { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_amount', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
      { fieldId: 'f_fee', primitive: 'money', currency: 'USD', scale: 2, control: 'money' },
      { fieldId: 'f_sum', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
      {
        fieldId: 'f_items',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_ok', primitive: 'boolean', control: 'checkbox' },
          { fieldId: 'f_row_label', primitive: 'string', control: 'text' },
          { fieldId: 'f_row_override', primitive: 'string', control: 'text' },
        ],
      },
    ],
    messages: {
      'validate.age': { en: 'An adult is required.' },
      'validate.qty': { en: 'A quantity must be positive.' },
      'validate.region': { en: 'The region must be served.' },
      'validate.server': { en: 'The server check must pass.' },
      'gate.close': { en: 'Close-out.' },
      'gate.item.age': { en: 'The adult check must pass.' },
      'gate.item.name': { en: 'A name must be chosen.' },
      'screen.refer': { en: 'Eligibility needs review.' },
    },
    context: { roots: [{ path: 'region', primitive: 'string', nullability: 'optional' }] },
    datasets: [{ tableId: 't_region', tableVersion: 1 }],
    primaryGateId: 'r_gate',
    primaryScreenId: 'r_screen',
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
          { caseId: 'c_ok', values: { f_age: 20 }, expected: 'PASS' },
          { caseId: 'c_young', values: { f_age: 10 }, expected: 'FAIL' },
        ],
      },
      {
        ruleId: 'r_note_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_note',
        evaluateOn: 'client',
        expr: 'present(f_age)',
        testCases: [
          { caseId: 'c_shown', values: { f_age: 20 }, expected: true },
          { caseId: 'c_hidden', values: {}, expected: false },
        ],
      },
      {
        ruleId: 'r_name_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_name',
        evaluateOn: 'client',
        // A literal `true` predicate can never fail, so only the branch it takes has a case.
        expr: 'true',
        testCases: [{ caseId: 'c_unnamed', values: {}, expected: 'PASS' }],
      },
      {
        ruleId: 'r_lock',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_locked',
        evaluateOn: 'client',
        // A literal `false` predicate can never pass, so only its non-firing case exists.
        expr: 'false',
        testCases: [{ caseId: 'c_locked', values: {}, expected: false }],
      },
      {
        ruleId: 'c_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'count_where(i in f_items: i.f_qty > 0)',
      },
      {
        ruleId: 'd_label',
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_label',
        overrideFieldId: 'f_label_override',
        evaluateOn: 'client',
        expr: 'if(present(f_name), "named", "unnamed")',
      },
      {
        ruleId: 'd_row_label',
        kind: 'defaultCompute',
        scope: 'item',
        fieldId: 'f_items',
        targetFieldId: 'f_row_label',
        overrideFieldId: 'f_row_override',
        evaluateOn: 'client',
        expr: '"generated"',
      },
      {
        ruleId: 'r_qty_required',
        kind: 'required',
        scope: 'item',
        fieldId: 'f_items',
        targetFieldId: 'f_qty',
        evaluateOn: 'client',
        expr: '$it.f_ok',
        testCases: [
          { caseId: 'c_ok', values: { f_items: [{ f_code: 'a', f_ok: true }] }, expected: 'PASS' },
          {
            caseId: 'c_not_ok',
            values: { f_items: [{ f_code: 'a', f_ok: false }] },
            expected: 'FAIL',
          },
        ],
      },
      {
        ruleId: 'c_sum',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_sum',
        evaluateOn: 'client',
        // A zero divisor raises at run time, so the writer reports an engine error rather
        // than a value no rule produced. Both operands of the sum are AUD money. The divisor is
        // computed rather than a literal, because a literal zero is refused at compile time.
        expr: 'f_amount + money_from_minor(round(money_minor(f_fee) / (money_minor(f_fee) - money_minor(f_fee)), 0), "AUD", 2, "half_up")',
      },
      {
        ruleId: 'r_qty',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_items',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'validate.qty',
        expr: '$it.f_qty >= 0',
        testCases: [
          {
            caseId: 'c_positive',
            values: { f_items: [{ f_code: 'a', f_qty: 1 }] },
            expected: 'PASS',
          },
          {
            caseId: 'c_negative',
            values: { f_items: [{ f_code: 'a', f_qty: -1 }] },
            expected: 'FAIL',
          },
        ],
      },
      {
        ruleId: 'r_region',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_region',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.region',
        expr: 'in_set(t_region, f_region)',
        testCases: [
          { caseId: 'c_served', values: { f_region: 'AU' }, expected: 'PASS' },
          { caseId: 'c_unserved', values: { f_region: 'US' }, expected: 'FAIL' },
        ],
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.close',
        expr: 'rule_ok("r_age") and present(f_name)',
        gate: {
          hard: false,
          items: [
            { itemId: 'g_age', expr: 'rule_ok("r_age")', messageKey: 'gate.item.age' },
            { itemId: 'g_name', expr: 'present(f_name)', messageKey: 'gate.item.name' },
          ],
        },
      },
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'screen.refer',
        expr: 'f_age >= 18',
        referWhen: 'f_age < 21',
      },
      {
        ruleId: 'r_server',
        kind: 'validate',
        scope: 'record',
        severity: 'warn',
        evaluateOn: 'server',
        messageKey: 'validate.server',
        expr: 'f_age >= 18',
        testCases: [
          { caseId: 'c_adult', values: { f_age: 20 }, expected: 'PASS' },
          { caseId: 'c_child', values: { f_age: 10 }, expected: 'FAIL' },
        ],
      },
    ],
  };
}

/**
 * The compiled artifact the fixture document produces.
 *
 * The table is compiled into its declaration first, because an artifact declares the tables it
 * names rather than discovering them: the artifact's pin is what a store is held to.
 */
export function compiledScenarioSchema(): CompiledSchema {
  const table = compileDataset({ format: 'json', text: JSON.stringify(TABLES[0]) });
  if (table.ok === false) throw new Error(JSON.stringify(table.diagnostics));
  const result = compile(JSON.stringify(scenarioDocument()), {
    datasets: [table.dataset.declaration],
  });
  if (!result.ok) {
    throw new Error(`the scenario fixture did not compile:\n${JSON.stringify(result.diagnostics)}`);
  }
  return result.schema;
}

/**
 * One scenario reading the fixture form as an adult named Ada in a served region with two
 * measured rows.
 *
 * The record is ready on it: the age clears the screen, the name is recorded, the region
 * satisfies the data-bound check rather than leaving it undecided, and the first row's
 * requirement holds while the second row states none.
 */
export function adultScenario(
  expect: Record<string, unknown>,
  scenarioId = 's_adult',
): Record<string, unknown> {
  return {
    scenarioId,
    given: {
      values: {
        f_age: 30,
        f_name: 'Ada',
        f_region: 'AU',
        f_items: [
          { f_code: 'a', f_qty: 3, f_ok: true },
          { f_code: 'b', f_qty: 0, f_ok: false },
        ],
      },
      // The data-bound rule reads `t_region`; a record that exposes the table is the one whose
      // check is decided rather than undecided.
      datasets: ['t_region'],
    },
    expect,
  };
}

/** A suite over the fixture form, with the access overlay every scenario needs to write at all. */
export function scenarioSuite(
  scenarios: readonly Record<string, unknown>[],
): Record<string, unknown> {
  return {
    suiteVersion: 1,
    defaults: {
      accessOverlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    },
    scenarios,
  };
}

/** A parsed suite, or the reasons it is not one. */
export function suiteOf(document: Record<string, unknown>): ScenarioSuiteDocument {
  const parsed = parseScenarioSuite(JSON.stringify(document));
  if (!parsed.ok) {
    throw new Error(`the suite did not parse:\n${JSON.stringify(parsed.diagnostics)}`);
  }
  return parsed.suite;
}

/** The report one fixture suite produces. The declared table is installed unless a case says not. */
export function runSuite(
  document: Record<string, unknown>,
  datasets: readonly LookupTableDocument[] = TABLES,
): ScenarioSuiteReport {
  return runScenarioSuite(compiledScenarioSchema(), suiteOf(document), { datasets });
}

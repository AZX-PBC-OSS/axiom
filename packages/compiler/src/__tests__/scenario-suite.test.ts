import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompiledSchema, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import type {
  ScenarioDiagnostic,
  ScenarioResult,
  ScenarioSuiteDocument,
  ScenarioSuiteReport,
} from '@azx-pbc/axiom-compiler';
import { submissionCarriesValue, valueSubjectOf } from '../scenarios/evidence.js';

/**
 * The scenario-suite document and the runner that replays it.
 *
 * The suite is read as a closed document and then executed once per record. These tests pin the
 * two boundaries a caller depends on: which documents are refused, with the path an author can
 * repair, and what a run reports for every assertion kind. The credit table lives beside this
 * file, in `scenario-coverage.test.ts`.
 */

/**
 * The runtime calls whose counts pin one evaluation and one projection per passing scenario.
 *
 * The runner reaches the runtime through the package entry, so wrapping that entry counts the
 * calls without a production seam: a second evaluation anywhere in the path would show up here,
 * and every wrapped call delegates to the real implementation.
 */
const counters = { evaluateForm: 0, projectSubmission: 0, exportSubmission: 0 };

// The mock registry and module cache are shared by every file in a worker when isolation is off.
// Reset the module graph before registering the mock and loading the runtime, lookup and compiler
// entries so `importOriginal` and `@azx-pbc/axiom-runtime/lookup` share one `AxiomError` class and
// the mocked runtime binds even when an earlier file already loaded `@azx-pbc/axiom-compiler`.
// Reset again after unmocking so later files never inherit the wrapped module graph.
vi.resetModules();

vi.doMock('@azx-pbc/axiom-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@azx-pbc/axiom-runtime')>();
  return {
    ...actual,
    evaluateForm: (...args: Parameters<typeof actual.evaluateForm>) => {
      counters.evaluateForm += 1;
      return actual.evaluateForm(...args);
    },
    projectSubmission: (...args: Parameters<typeof actual.projectSubmission>) => {
      counters.projectSubmission += 1;
      return actual.projectSubmission(...args);
    },
    exportSubmission: (...args: Parameters<typeof actual.exportSubmission>) => {
      counters.exportSubmission += 1;
      return actual.exportSubmission(...args);
    },
  };
});

const runtimeModule = await import('@azx-pbc/axiom-runtime');
const { artifactBehaviour, canonicalizeRestricted, DEFAULT_EVIDENCE_TIER } = runtimeModule;
const { MemoryLookupStore, resolveDatasetPins } = await import('@azx-pbc/axiom-runtime/lookup');
const { compile, parseScenarioSuite, runScenarioSuite, verifyPublishReadiness } = await import(
  '@azx-pbc/axiom-compiler'
);
const {
  TABLES,
  TABLES_V2,
  adultScenario,
  compiledScenarioSchema,
  runSuite,
  scenarioSuite,
  suiteOf,
} = await import('./scenario-fixture.js');

afterAll(() => {
  vi.doUnmock('@azx-pbc/axiom-runtime');
  vi.resetModules();
});

/** One suite document as canonical text, the way a caller writes and reads it back. */
function textOf(document: Record<string, unknown>): string {
  return canonicalizeRestricted(document);
}

/** The diagnostics a parse refused with, failing loudly when the document parsed. */
function refusals(source: string): readonly ScenarioDiagnostic[] {
  const parsed = parseScenarioSuite(source);
  if (parsed.ok) throw new Error('the suite parsed when it should have been refused');
  return parsed.diagnostics;
}

/** The one scenario result a fixture suite holds. */
function onlyScenario(report: ScenarioSuiteReport): ScenarioResult {
  if (report.status === 'invalid') {
    throw new Error(`the run was refused: ${JSON.stringify(report.diagnostics)}`);
  }
  const [first, ...rest] = report.scenarios;
  if (first === undefined || rest.length > 0) throw new Error('expected exactly one scenario');
  return first;
}

/** The assertion targets a result named, in the order it produced them. */
function targetsOf(result: ScenarioResult): readonly string[] {
  return result.assertions.map((assertion) => {
    const target = assertion.target;
    switch (target.kind) {
      case 'rule':
        return `rule:${target.ruleId}${target.rowKey === undefined ? '' : `@${String(target.rowKey)}`}`;
      case 'gateItem':
        return `gateItem:${target.ruleId}/${target.itemId}`;
      case 'rowFact':
        return `row:${target.fieldId}@${String(target.rowKey)}.${target.fact}`;
      case 'screenReason':
        return `screenReason:${target.ruleId}.${target.code}`;
      case 'gateUndeterminedItem':
        return `gateUndeterminedItem:${target.ruleId}/${target.itemId}`;
      case 'gateStatus':
      case 'gateOutcome':
      case 'screenOutcome':
        return `${target.kind}:${target.ruleId}`;
      case 'exportIncludes':
      case 'exportExcludes':
      case 'exportValue':
      case 'computed':
      case 'fieldVisible':
      case 'fieldHidden':
      case 'fieldRequired':
      case 'fieldMissingRequired':
      case 'fieldDisabled':
        return `${target.kind}:${target.fieldId}`;
      case 'exportRefused':
        return `exportRefused:${target.code}`;
      default:
        return target.kind;
    }
  });
}

beforeEach(() => {
  counters.evaluateForm = 0;
  counters.projectSubmission = 0;
  counters.exportSubmission = 0;
});

describe('reading a scenario suite', () => {
  it.each([
    {
      name: 'an unknown root member',
      document: { ...scenarioSuite([]), extra: true },
      path: '$.extra',
    },
    {
      name: 'values in the suite defaults',
      document: { suiteVersion: 1, defaults: { values: { f_age: 20 } }, scenarios: [] },
      path: '$.defaults.values',
    },
    {
      name: 'a locale on a scenario',
      document: {
        suiteVersion: 1,
        scenarios: [
          { scenarioId: 's', given: { values: {}, locale: 'en' }, expect: { ready: true } },
        ],
      },
      path: '$.scenarios[0].given.locale',
    },
    {
      name: 'an empty expectation',
      document: {
        suiteVersion: 1,
        scenarios: [{ scenarioId: 's', given: { values: {} }, expect: {} }],
      },
      path: '$.scenarios[0].expect',
    },
    {
      name: 'an unknown member three levels down',
      document: scenarioSuite([
        {
          scenarioId: 's',
          given: { values: {} },
          expect: { screens: { r_screen: { outcome: 'SCREEN_PASS', bogus: true } } },
        },
      ]),
      path: '$.scenarios[0].expect.screens.r_screen.bogus',
    },
    {
      name: 'two tags on one assertion',
      document: scenarioSuite([
        {
          scenarioId: 's',
          given: { values: {} },
          expect: { rules: [{ ruleId: 'r_age', outcome: 'PASS', value: 1 }] },
        },
      ]),
      path: '$.scenarios[0].expect.rules[0]',
    },
    {
      name: 'a value on a gate item',
      document: scenarioSuite([
        {
          scenarioId: 's',
          given: { values: {} },
          expect: { gateItems: [{ ruleId: 'r_gate', itemId: 'g_age', value: 'x' }] },
        },
      ]),
      path: '$.scenarios[0].expect.gateItems[0]',
    },
    {
      name: 'a suite with no scenarios',
      document: { suiteVersion: 1, scenarios: [] },
      path: '$.scenarios',
    },
    {
      name: 'another contract version',
      document: { ...scenarioSuite([]), suiteVersion: 2 },
      path: '$.suiteVersion',
    },
  ])('refuses $name, naming the path', ({ document, path: expected }) => {
    const diagnostics = refusals(textOf(document));
    expect(diagnostics.map((diagnostic) => diagnostic.path)).toContain(expected);
    expect(diagnostics.every((diagnostic) => diagnostic.code === 'SCENARIOS_INVALID')).toBe(true);
    expect(diagnostics.every((diagnostic) => diagnostic.detail.length > 0)).toBe(true);
  });

  it('accepts the same document once the nested unknown member is removed', () => {
    const refused = scenarioSuite([
      {
        scenarioId: 's',
        given: { values: {} },
        expect: { screens: { r_screen: { outcome: 'SCREEN_PASS', bogus: true } } },
      },
    ]);
    expect(refusals(textOf(refused)).map((diagnostic) => diagnostic.path)).toContain(
      '$.scenarios[0].expect.screens.r_screen.bogus',
    );
    const repaired = scenarioSuite([
      {
        scenarioId: 's',
        given: { values: {} },
        expect: { screens: { r_screen: { outcome: 'SCREEN_PASS' } } },
      },
    ]);
    expect(parseScenarioSuite(textOf(repaired)).ok).toBe(true);
  });

  it('refuses a duplicate scenario id', () => {
    const diagnostics = refusals(
      textOf(
        scenarioSuite([
          adultScenario({ ready: true }, 's_a'),
          adultScenario({ ready: true }, 's_a'),
        ]),
      ),
    );
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'SCENARIOS_INVALID', path: '$.scenarios[1].scenarioId' }),
    ]);
  });

  it('refuses one target asserted twice', () => {
    const diagnostics = refusals(
      textOf(
        scenarioSuite([
          adultScenario({
            rules: [
              { ruleId: 'r_age', outcome: 'PASS' },
              { ruleId: 'r_age', outcome: 'FAIL' },
            ],
          }),
        ]),
      ),
    );
    expect(diagnostics).toEqual([
      expect.objectContaining({
        path: '$.scenarios[0].expect',
        detail: expect.stringContaining('asserted more than once'),
      }),
    ]);
  });

  it.each([
    ['visible and hidden', { visibleFields: ['f_note'], hiddenFields: ['f_note'] }],
    ['excluded and carried', { exportSubmission: { excludes: ['f_age'], includes: ['f_age'] } }],
  ])('refuses a field asserted %s', (_name, expectBlock) => {
    const diagnostics = refusals(textOf(scenarioSuite([adultScenario(expectBlock)])));
    expect(diagnostics).toEqual([
      expect.objectContaining({
        path: '$.scenarios[0].expect',
        detail: expect.stringContaining('asserted both'),
      }),
    ]);
  });

  it('refuses an access overlay the engine would not admit', () => {
    const diagnostics = refusals(
      textOf({
        suiteVersion: 1,
        defaults: {
          accessOverlay: { accessVersion: 1, defaultAccess: 'grant_everything', rules: [] },
        },
        scenarios: [{ scenarioId: 's', given: { values: {} }, expect: { ready: true } }],
      }),
    );
    expect(diagnostics).toEqual([
      expect.objectContaining({ path: '$.defaults.accessOverlay.defaultAccess' }),
    ]);
  });

  it('refuses a record date no civil date can carry', () => {
    const diagnostics = refusals(
      textOf({
        suiteVersion: 1,
        scenarios: [
          {
            scenarioId: 's',
            given: { values: {}, recordDate: '2026-02-30' },
            expect: { ready: true },
          },
        ],
      }),
    );
    expect(diagnostics).toEqual([
      expect.objectContaining({ path: '$.scenarios[0].given.recordDate' }),
    ]);
  });

  it('folds the suite defaults under the members a scenario states', () => {
    const parsed = parseScenarioSuite(
      textOf({
        suiteVersion: 1,
        defaults: {
          tier: 'client',
          recordDate: '2026-01-01',
          capabilities: ['approve'],
          datasets: ['t_region'],
          accessOverlay: { accessVersion: 4, defaultAccess: 'read_write', rules: [] },
        },
        scenarios: [
          { scenarioId: 's_a', given: { values: {} }, expect: { ready: true } },
          { scenarioId: 's_b', given: { values: {}, tier: 'server' }, expect: { ready: true } },
        ],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const [first, second] = parsed.suite.scenarios;
    expect(first?.env).toEqual({
      tier: 'client',
      recordDate: '2026-01-01',
      capabilities: ['approve'],
    });
    expect(second?.env.tier).toBe('server');
    expect(first?.datasets).toEqual(['t_region']);
    expect(first?.input.overlay?.accessVersion).toBe(4);
  });
});

describe('running a suite', () => {
  it('binds the run to the artifact behaviour it judged', () => {
    const report = runSuite(scenarioSuite([adultScenario({ ready: true })]));
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.behaviorHash).toBe(artifactBehaviour(compiledScenarioSchema()).behaviorHash);
  });

  it('pins every assertion kind in one scenario', () => {
    const report = runSuite(
      scenarioSuite([
        adultScenario(
          {
            rules: [
              { ruleId: 'r_age', outcome: 'PASS' },
              { ruleId: 'c_total', value: 1 },
              { ruleId: 'r_screen', screen: 'SCREEN_PASS' },
              { ruleId: 'r_qty', rowKey: 'a', outcome: 'PASS' },
            ],
            gateItems: [
              { ruleId: 'r_gate', itemId: 'g_age', outcome: 'PASS' },
              { ruleId: 'r_gate', itemId: 'g_name', outcome: 'PASS' },
            ],
            ready: true,
            visibleFields: ['f_age', 'f_note'],
            requiredFields: ['f_name'],
            disabledFields: ['f_locked'],
            rows: {
              f_qty: {
                a: { required: true, enabled: true, fillable: true, missingRequired: 'satisfied' },
                b: { required: false, enabled: true, missingRequired: 'satisfied' },
              },
            },
            computed: { f_total: 1 },
            gates: { r_gate: { status: 'PASS', outcome: 'OPEN' } },
            screens: { r_screen: { outcome: 'SCREEN_PASS' } },
            exportSubmission: {
              includes: ['f_age', 'f_total'],
              values: { f_total: 1 },
            },
          },
          's_kinds',
        ),
      ]),
    );
    const scenario = onlyScenario(report);
    const failed = scenario.assertions.filter((assertion) => !assertion.passed);
    expect({ failed }).toEqual({ failed: [] });
    expect(targetsOf(scenario)).toEqual([
      'rule:r_age',
      'rule:c_total',
      'rule:r_screen',
      'rule:r_qty@a',
      'gateItem:r_gate/g_age',
      'gateItem:r_gate/g_name',
      'ready',
      'fieldVisible:f_age',
      'fieldVisible:f_note',
      'fieldRequired:f_name',
      'fieldDisabled:f_locked',
      'row:f_qty@a.required',
      'row:f_qty@a.enabled',
      'row:f_qty@a.fillable',
      'row:f_qty@a.missingRequired',
      'row:f_qty@b.required',
      'row:f_qty@b.enabled',
      'row:f_qty@b.missingRequired',
      'computed:f_total',
      'gateStatus:r_gate',
      'gateOutcome:r_gate',
      'screenOutcome:r_screen',
      'exportIncludes:f_age',
      'exportIncludes:f_total',
      'exportValue:f_total',
    ]);
  });

  it('states what a scenario withholds from its submission', () => {
    const report = runSuite(
      scenarioSuite([
        {
          scenarioId: 's_redacted',
          given: {
            values: { f_age: 30, f_name: 'Ada', f_region: 'AU', f_items: [] },
            redacted: [{ fieldId: 'f_region' }],
          },
          expect: { exportSubmission: { excludes: ['f_region'], includes: ['f_age'] } },
        },
      ]),
    );
    expect(onlyScenario(report).status).toBe('passed');
  });

  it('names what was observed instead of the expectation that failed', () => {
    const report = runSuite(
      scenarioSuite([adultScenario({ rules: [{ ruleId: 'r_age', outcome: 'FAIL' }] })]),
    );
    const scenario = onlyScenario(report);
    expect(scenario.status).toBe('failed');
    expect(scenario.assertions).toEqual([
      {
        target: { kind: 'rule', ruleId: 'r_age' },
        passed: false,
        detail: 'expected FAIL, observed PASS',
      },
    ]);
    // A failed scenario carries the trace of the same record, bound to the same digest.
    expect(scenario.explanation?.reportHash).toBe(scenario.reportHash);
  });

  it('states a missing requirement and the gate it blocks', () => {
    const report = runSuite(
      scenarioSuite([
        {
          scenarioId: 's_missing',
          given: { values: { f_age: 30, f_items: [] } },
          expect: {
            ready: false,
            missingRequiredFields: ['f_name'],
            gates: { r_gate: { status: 'FAIL', outcome: 'BLOCKED' } },
            gateItems: [
              { ruleId: 'r_gate', itemId: 'g_age', outcome: 'PASS' },
              { ruleId: 'r_gate', itemId: 'g_name', outcome: 'FAIL' },
            ],
          },
        },
      ]),
    );
    expect(onlyScenario(report).status).toBe('passed');
  });

  it('states a screen referral and the referral keeps the form unready', () => {
    const report = runSuite(
      scenarioSuite([
        {
          scenarioId: 's_refer',
          given: { values: { f_age: 20, f_name: 'Ada', f_items: [] } },
          expect: {
            rules: [{ ruleId: 'r_screen', screen: 'SCREEN_REFER' }],
            screens: { r_screen: { outcome: 'SCREEN_REFER' } },
            ready: false,
          },
        },
      ]),
    );
    expect(onlyScenario(report).status).toBe('passed');
  });

  it('refuses a reference the artifact does not declare before anything runs', () => {
    const report = runSuite(
      scenarioSuite([
        adultScenario({
          rules: [{ ruleId: 'r_missing', outcome: 'PASS' }],
          visibleFields: ['f_missing'],
          gates: { r_not_a_gate: { status: 'PASS' } },
        }),
      ]),
    );
    expect(report.status).toBe('invalid');
    if (report.status !== 'invalid') return;
    expect(report.diagnostics.map((diagnostic) => diagnostic.detail)).toEqual([
      expect.stringContaining('no rule `r_missing`'),
      expect.stringContaining('no field `f_missing`'),
      expect.stringContaining('no gate `r_not_a_gate`'),
    ]);
    expect(report.diagnostics.every((diagnostic) => diagnostic.code === 'SCENARIOS_INVALID')).toBe(
      true,
    );
    // Nothing ran: a refused suite states no results at all.
    expect(counters.evaluateForm).toBe(0);
  });

  it.each([
    ['a screen outcome on a check', { rules: [{ ruleId: 'r_age', screen: 'SCREEN_FAIL' }] }],
    ['a value on a check', { rules: [{ ruleId: 'r_age', value: 1 }] }],
    ['a computed value no rule writes', { computed: { f_age: 1 } }],
    ['a row fact on a scalar', { rows: { f_age: { one: { required: true } } } }],
  ])('refuses %s', (_name, expectBlock) => {
    const report = runSuite(scenarioSuite([adultScenario(expectBlock)]));
    expect(report.status).toBe('invalid');
  });

  it.each([
    {
      tag: 'value',
      observation: { kind: 'value', value: 'x' },
      detail: 'states an outcome, not a value',
    },
    {
      tag: 'screen',
      observation: { kind: 'screen', outcome: 'SCREEN_FAIL' },
      detail: 'states an outcome, not a screen outcome',
    },
  ] as const)(
    'refuses a gate item a hand-built document gives a $tag',
    ({ observation, detail }) => {
      // `ScenarioSuiteDocument` is a public type, so a caller can construct one without the
      // parser. A gate item decides one outcome and states no value or screen outcome.
      const handBuilt = {
        suiteVersion: 1 as const,
        defaults: {},
        scenarios: [
          {
            scenarioId: 's_hand_built',
            input: { values: {} },
            env: { tier: 'server' as const },
            datasets: [],
            assertions: [
              {
                kind: 'gateItem' as const,
                ruleId: 'r_gate',
                itemId: 'g_age',
                observation,
              },
            ],
          },
        ],
      };
      const report = runScenarioSuite(compiledScenarioSchema(), handBuilt);
      expect(report.status).toBe('invalid');
      if (report.status !== 'invalid') return;
      expect(report.diagnostics).toEqual([
        expect.objectContaining({ detail: expect.stringContaining(detail) }),
      ]);
    },
  );

  it.each([
    {
      name: 'an undeclared context root',
      context: { regoin: 'AU' },
      path: '$.scenarios[0].given.context.regoin',
    },
    {
      name: 'a context value its declaration refuses',
      context: { region: 1 },
      path: '$.scenarios[0].given.context.region',
    },
  ])('refuses $name before anything runs', ({ context, path }) => {
    const report = runSuite(
      scenarioSuite([
        {
          scenarioId: 's_context',
          given: { values: {}, context },
          expect: { ready: false },
        },
      ]),
    );
    expect(report.status).toBe('invalid');
    if (report.status !== 'invalid') return;
    expect(report.diagnostics).toEqual([
      expect.objectContaining({ code: 'SCENARIOS_INVALID', path }),
    ]);
    expect(counters.evaluateForm).toBe(0);
  });

  it('accepts a context value against its declared root', () => {
    const report = runSuite(
      scenarioSuite([
        {
          scenarioId: 's_context_valid',
          given: { values: {}, context: { region: 'AU' } },
          expect: { ready: false },
        },
      ]),
    );
    expect(report.status).toBe('passed');
  });

  it('refuses values the artifact declarations refuse', () => {
    const report = runSuite(
      scenarioSuite([
        { scenarioId: 's_bad_value', given: { values: { f_age: '20' } }, expect: { ready: true } },
        { scenarioId: 's_unknown', given: { values: { f_other: 1 } }, expect: { ready: true } },
      ]),
    );
    expect(report.status).toBe('invalid');
    if (report.status !== 'invalid') return;
    expect(report.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '$.scenarios[0].given.values.f_age',
      '$.scenarios[1].given.values.f_other',
    ]);
  });

  it('evaluates once per passing scenario and projects each submission once', () => {
    const report = runSuite(
      scenarioSuite([
        adultScenario({ ready: true }),
        adultScenario({ ready: true }, 's_second'),
        adultScenario({ ready: true }, 's_third'),
      ]),
    );
    expect(report.status).toBe('passed');
    expect(counters.evaluateForm).toBe(3);
    expect(counters.projectSubmission).toBe(3);
    expect(counters.exportSubmission).toBe(0);
  });

  it('produces byte-identical canonical text for the same artifact and suite', () => {
    const document = scenarioSuite([adultScenario({ ready: true })]);
    expect(canonicalizeRestricted(runSuite(document))).toBe(
      canonicalizeRestricted(runSuite(document)),
    );
  });

  it('records the digest its own evaluation seals', () => {
    const document = scenarioSuite([adultScenario({ ready: true })]);
    const scenario = onlyScenario(runSuite(document));
    const suite = suiteOf(document);
    const only = suite.scenarios[0];
    if (only === undefined) throw new Error('expected one scenario');
    // Derived through the runtime's own entry points, not through the runner's answer. The
    // lookup store is the same table documents the run installed, so the data-bound rule is
    // decided in both evaluations rather than undecided in one.
    const snapshot = runtime().evaluateForm(compiledScenarioSchema(), only.input, {
      ...only.env,
      lookup: new MemoryLookupStore(TABLES),
    });
    expect(scenario.reportHash).toBe(runtime().sealReport(snapshot.report).reportHash);
  });
});

describe('the tables a run resolves', () => {
  it('hashes every pinned table the documents answer', () => {
    const report = runSuite(scenarioSuite([adultScenario({ ready: true })]), TABLES);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.datasetHashes).toEqual([
      {
        tableId: 't_region',
        tableVersion: 1,
        tableSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    ]);
  });

  it('derives the same pins from the artifact and the documents alone', () => {
    // The run's dataset commitment is the artifact's, not the evaluation's: the same pins are
    // resolved from the compiled artifact and the documents with no evaluation involved.
    const report = runSuite(scenarioSuite([adultScenario({ ready: true })]), TABLES);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.datasetHashes).toEqual(resolveDatasetPins(compiledScenarioSchema(), TABLES));
  });

  it('states a miss for a pinned table no document supplies', () => {
    const report = runSuite(scenarioSuite([adultScenario({ ready: false })]), []);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.datasetHashes).toEqual([{ tableId: 't_region', reason: 'missing_table' }]);
  });

  it('states a version mismatch for a store serving another version', () => {
    const report = runSuite(scenarioSuite([adultScenario({ ready: false })]), TABLES_V2);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.datasetHashes).toEqual([{ tableId: 't_region', reason: 'version_mismatch' }]);
  });

  it('reports stale data when a scenario does not expose the table its rule reads', () => {
    const report = runSuite(
      scenarioSuite([
        {
          scenarioId: 's_no_table',
          given: { values: { f_age: 30, f_name: 'Ada', f_region: 'AU', f_items: [] } },
          expect: { rules: [{ ruleId: 'r_region', outcome: 'UNKNOWN' }] },
        },
      ]),
      TABLES,
    );
    expect(onlyScenario(report).status).toBe('passed');
  });
  it('resolves the table a scenario exposes', () => {
    const report = runSuite(
      scenarioSuite([
        {
          scenarioId: 's_exposed',
          given: {
            values: { f_age: 30, f_name: 'Ada', f_region: 'AU', f_items: [] },
            datasets: ['t_region'],
          },
          expect: { rules: [{ ruleId: 'r_region', outcome: 'PASS' }] },
        },
      ]),
      TABLES,
    );
    expect(onlyScenario(report).status).toBe('passed');
  });

  it('refuses an uninstallable catalogue it can never name, before anything runs', () => {
    // The artifact pins `t_region`, so the run's data identity is unresolvable however the
    // scenario is written; a throw here would escape a call whose contract is a report.
    const overlapping = overlappingTableVersions();
    const report = runSuite(
      scenarioSuite([
        {
          // No exposure: the artifact's pin alone is what cannot be installed.
          scenarioId: 's_uninstallable',
          given: { values: { f_age: 30, f_name: 'Ada', f_region: 'AU', f_items: [] } },
          expect: { ready: false },
        },
      ]),
      overlapping,
    );
    expect(report.status).toBe('invalid');
    if (report.status !== 'invalid') return;
    expect(report.diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$',
        detail: expect.stringContaining('cannot be installed'),
      }),
    ]);
    expect(counters.evaluateForm).toBe(0);
  });

  it('ignores documents for a table the artifact does not pin', () => {
    // The artifact's data identity names only the tables it pins, so a catalogue for another
    // table cannot make the run unnameable or refuse it.
    const unrelated = [
      {
        tableId: 't_unrelated',
        tableVersion: 1,
        binding: 'data',
        kind: 'set',
        effectiveFrom: '2026-01-01',
        effectiveTo: '2026-12-31',
        values: ['AU'],
      },
      {
        tableId: 't_unrelated',
        tableVersion: 2,
        binding: 'data',
        kind: 'set',
        effectiveFrom: '2026-06-01',
        effectiveTo: '2027-06-01',
        values: ['AU', 'NZ'],
      },
    ] as const;
    const report = runSuite(
      scenarioSuite([adultScenario({ rules: [{ ruleId: 'r_age', outcome: 'PASS' }] })]),
      unrelated,
    );
    expect(report.status).toBe('passed');
    if (report.status === 'invalid') return;
    expect(report.datasetHashes).toEqual([{ tableId: 't_region', reason: 'missing_table' }]);
  });

  it('refuses a catalogue its exposures cannot install, once per scenario', () => {
    // Two data-bound versions of one table with overlapping windows cannot be one installation,
    // so the store is refused and every scenario that exposes it says why.
    const overlapping = overlappingTableVersions();
    const report = runSuite(
      {
        suiteVersion: 1,
        defaults: {
          accessOverlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
          datasets: ['t_region'],
          tier: 'server',
        },
        scenarios: [
          { scenarioId: 's_one', given: { values: { f_age: 30 } }, expect: { ready: false } },
          { scenarioId: 's_two', given: { values: { f_age: 31 } }, expect: { ready: false } },
        ],
      },
      overlapping,
    );
    expect(report.status).toBe('invalid');
    if (report.status !== 'invalid') return;
    expect(report.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
      '$.scenarios[0].given.datasets',
      '$.scenarios[1].given.datasets',
    ]);
    expect(report.diagnostics[0]?.detail).toContain('cannot be installed');
    // Nothing ran: an uninstallable catalogue is refused before the first evaluation.
    expect(counters.evaluateForm).toBe(0);
  });

  it('refuses an exposure the artifact does not declare', () => {
    const report = runSuite(
      scenarioSuite([
        {
          scenarioId: 's_unknown_table',
          given: { values: {}, datasets: ['t_other'] },
          expect: { ready: false },
        },
      ]),
      TABLES,
    );
    expect(report.status).toBe('invalid');
    if (report.status !== 'invalid') return;
    expect(report.diagnostics).toEqual([
      expect.objectContaining({ path: '$.scenarios[0].given.datasets' }),
    ]);
  });

  it('hints to omit the leading context. prefix when given.context keys a declared root with one', () => {
    const report = runSuite(
      scenarioSuite([
        {
          scenarioId: 's_prefixed_context',
          given: { values: {}, context: { 'context.region': 'AU' } },
          expect: { ready: false },
        },
      ]),
      TABLES,
    );
    expect(report.status).toBe('invalid');
    if (report.status !== 'invalid') return;
    expect(report.diagnostics[0]?.detail).toContain(
      'without the leading `context.` prefix as `region`',
    );
  });
});

describe('the tier a scenario runs on', () => {
  it('defers a server-tier rule on a client run and evaluates it on a server run', () => {
    const client = runSuite(
      scenarioSuite([
        {
          scenarioId: 's_client',
          given: { values: { f_age: 30 }, tier: 'client' },
          expect: { rules: [{ ruleId: 'r_server', outcome: 'DEFERRED' }] },
        },
      ]),
    );
    expect(onlyScenario(client).status).toBe('passed');
    const server = runSuite(
      scenarioSuite([
        {
          scenarioId: 's_server',
          given: { values: { f_age: 30 } },
          expect: { rules: [{ ruleId: 'r_server', outcome: 'PASS' }] },
        },
      ]),
    );
    expect(onlyScenario(server).status).toBe('passed');
  });
});

describe('a result states the environment its evaluation used', () => {
  it('commits the default tier the scenario started from', () => {
    const report = runSuite(
      scenarioSuite([
        adultScenario({ rules: [{ ruleId: 'r_age', outcome: 'PASS' }] }, 's_default'),
      ]),
    );
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.environment).toEqual({ tier: DEFAULT_EVIDENCE_TIER });
    expect(onlyScenario(report).environment).toEqual({ tier: DEFAULT_EVIDENCE_TIER });
  });

  it('lets a scenario given override every committed member, and says so', () => {
    const scenario = adultScenario(
      { rules: [{ ruleId: 'r_age', outcome: 'PASS' }] },
      's_overridden',
    );
    const given = scenario['given'] as Record<string, unknown>;
    scenario['given'] = {
      ...given,
      tier: 'client',
      recordDate: '2026-05-01',
      capabilities: ['z_audit', 'a_export', 'z_audit'],
    };
    const report = runSuite(scenarioSuite([scenario]));
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    // The suite states the baseline it started from; the scenario states what it actually used.
    expect(report.environment).toEqual({ tier: DEFAULT_EVIDENCE_TIER });
    expect(onlyScenario(report).environment).toEqual({
      tier: 'client',
      recordDate: '2026-05-01',
      capabilities: ['a_export', 'z_audit'],
    });
  });

  it('states each scenario’s own environment when two scenarios differ', () => {
    const baseline = adultScenario({ rules: [{ ruleId: 'r_age', outcome: 'PASS' }] }, 's_baseline');
    const overridden = adultScenario({ rules: [{ ruleId: 'r_age', outcome: 'PASS' }] }, 's_client');
    const given = overridden['given'] as Record<string, unknown>;
    overridden['given'] = { ...given, tier: 'client', recordDate: '2026-05-01' };
    const report = runSuite(scenarioSuite([baseline, overridden]));
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.environment).toEqual({ tier: DEFAULT_EVIDENCE_TIER });
    expect(report.scenarios.map((scenario) => scenario.environment)).toEqual([
      { tier: DEFAULT_EVIDENCE_TIER },
      { tier: 'client', recordDate: '2026-05-01' },
    ]);
  });
});

/** The runtime entry, through the same wrapper the counters read. */
function runtime(): typeof import('@azx-pbc/axiom-runtime') {
  return runtimeModule;
}

/** Two data-bound versions of the pinned table whose windows overlap, so no store installs both. */
function overlappingTableVersions(): readonly LookupTableDocument[] {
  return [
    {
      tableId: 't_region',
      tableVersion: 1,
      binding: 'data',
      kind: 'set',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-12-31',
      values: ['AU'],
    },
    {
      tableId: 't_region',
      tableVersion: 2,
      binding: 'data',
      kind: 'set',
      effectiveFrom: '2026-06-01',
      effectiveTo: '2027-06-01',
      values: ['AU', 'NZ'],
    },
  ];
}

describe('the environment a run judges under', () => {
  /** A parsed suite with no scenarios: the environment decisions are what these cases judge. */
  function emptySuite(defaults: Record<string, unknown> = {}): ScenarioSuiteDocument {
    const parsed = suiteOf(scenarioSuite([adultScenario({ ready: true }, 's_env')]));
    return { ...parsed, defaults: { ...parsed.defaults, ...defaults } } as ScenarioSuiteDocument;
  }

  it('refuses a tier outside the pair instead of rewriting it', () => {
    // The runner takes an already-parsed document, and a JavaScript caller can hand it one. The
    // report must not answer a tier the declaration never stated.
    const report = runScenarioSuite(compiledScenarioSchema(), emptySuite({ tier: 'Server' }));
    expect(report.status).toBe('invalid');
    if (report.status !== 'invalid') throw new Error('the run was not refused');
    expect(report.diagnostics.map((entry) => entry.path)).toContain('$.defaults.tier');
    expect(report.diagnostics.map((entry) => entry.detail).join(' ')).toMatch(/not a tier/u);
  });

  it('refuses a caller and a suite that declare different record dates', () => {
    // One report states one environment. Preferring one declaration would bind the report to an
    // environment the other declaration's evidence was not executed under.
    const report = runScenarioSuite(
      compiledScenarioSchema(),
      emptySuite({ recordDate: '2021-06-01' }),
      { environment: { recordDate: '2020-01-01' } },
    );
    expect(report.status).toBe('invalid');
    if (report.status !== 'invalid') throw new Error('the run was not refused');
    expect(report.diagnostics.map((entry) => entry.detail).join(' ')).toMatch(
      /different record dates/u,
    );
  });

  it('commits the one environment the declarations agree on', () => {
    const report = runScenarioSuite(
      compiledScenarioSchema(),
      emptySuite({ recordDate: '2021-06-01' }),
      { environment: { tier: 'server', recordDate: '2021-06-01' }, datasets: TABLES },
    );
    expect(report.status).toBe('passed');
    if (report.status !== 'passed') throw new Error('the run was refused');
    expect(report.environment).toEqual({ tier: 'server', recordDate: '2021-06-01' });
  });

  it('refuses a scenario’s own tier outside the pair instead of throwing', () => {
    // `resolveRunEnvironment` sees the run's and the suite's declarations, not a scenario's own
    // `given`. A JavaScript caller can still hand this door one, and this entry's contract is a
    // report: the run is refused with the author-facing path rather than escaping as an error.
    const parsed = suiteOf(scenarioSuite([adultScenario({ ready: true }, 's_bad_tier')]));
    const handBuilt = {
      ...parsed,
      scenarios: parsed.scenarios.map((scenario) => ({
        ...scenario,
        env: { ...scenario.env, tier: 'mobile' },
      })),
    } as unknown as ScenarioSuiteDocument;
    const report = runScenarioSuite(compiledScenarioSchema(), handBuilt);
    expect(report.status).toBe('invalid');
    if (report.status !== 'invalid') return;
    expect(report.diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$.scenarios[0].given.tier',
        detail: expect.stringContaining('not a tier'),
      }),
    ]);
  });
});

describe('the submission is the authority on a produced value', () => {
  const schema = compiledScenarioSchema();
  const rules = schema.rules ?? [];

  /** The parsed projection of a record, as the run's own submission reader states it. */
  function projected(values: Record<string, unknown>) {
    return { kind: 'values' as const, values };
  }

  it('reads a field writer and an item writer from the rule that declares them', () => {
    expect(valueSubjectOf(rules.find((rule) => rule.ruleId === 'c_total'))).toEqual({
      kind: 'field',
      fieldId: 'f_total',
    });
    expect(valueSubjectOf(rules.find((rule) => rule.ruleId === 'd_row_label'))).toEqual({
      kind: 'row',
      arrayFieldId: 'f_items',
      memberId: 'f_row_label',
    });
    // A rule that states an outcome rather than a value names no produced value at all.
    expect(valueSubjectOf(rules.find((rule) => rule.ruleId === 'r_age'))).toBeUndefined();
  });

  it('answers a field subject from the field the projection carries', () => {
    const subject = { kind: 'field' as const, fieldId: 'f_total' };
    expect(submissionCarriesValue(schema, projected({ f_total: 1 }), subject)).toBe(true);
    expect(submissionCarriesValue(schema, projected({ f_name: 'Ada' }), subject)).toBe(false);
    // A field inside a list has no addressable path: the projection carries it per row.
    expect(
      submissionCarriesValue(schema, projected({ f_items: [] }), {
        kind: 'field',
        fieldId: 'f_qty',
      }),
    ).toBeUndefined();
  });

  it('carries a row subject only when every projected row holds the member', () => {
    const subject = {
      kind: 'row' as const,
      arrayFieldId: 'f_items',
      memberId: 'f_row_label',
    };
    expect(
      submissionCarriesValue(
        schema,
        projected({ f_items: [{ f_row_label: 'a' }, { f_row_label: 'b' }] }),
        subject,
      ),
    ).toBe(true);
    // One row that withholds the member is enough: the observed row may be the withheld one.
    expect(
      submissionCarriesValue(
        schema,
        projected({ f_items: [{ f_row_label: 'a' }, { f_code: 'b' }] }),
        subject,
      ),
    ).toBe(false);
    expect(submissionCarriesValue(schema, projected({ f_name: 'Ada' }), subject)).toBe(false);
  });
});

describe('a withheld value never reaches a diagnostic', () => {
  /** A form whose `f_out` is computed, hidden by a rule and excluded from the submission. */
  function withheldComputedSchema(hidden: boolean): CompiledSchema {
    const result = compile(
      JSON.stringify({
        schemaId: 'demo_withheld_detail',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_name', primitive: 'string', control: 'text' },
          { fieldId: 'f_out', primitive: 'string', control: 'text', onHide: 'exclude' },
        ],
        rules: [
          {
            ruleId: 'c_out',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_out',
            evaluateOn: 'client',
            expr: 'f_name',
          },
          {
            ruleId: 'r_hide',
            kind: 'visible',
            scope: 'field',
            fieldId: 'f_out',
            evaluateOn: 'client',
            expr: hidden ? 'false' : 'true',
          },
        ],
      }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    return result.schema;
  }

  /** A suite whose one computed expectation is wrong, so the run states what it observed. */
  function wrongComputedSuite(): ScenarioSuiteDocument {
    const parsed = parseScenarioSuite(
      JSON.stringify({
        suiteVersion: 1,
        scenarios: [
          {
            scenarioId: 's_wrong',
            given: { values: { f_name: 'HUNTER5' } },
            expect: { computed: { f_out: 'expected-value' } },
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    return parsed.suite;
  }

  it('names the withheld value instead of spelling it in the run and the publish gap', () => {
    const schema = withheldComputedSchema(true);
    const suite = wrongComputedSuite();
    const report = runScenarioSuite(schema, suite);
    expect(JSON.stringify(report)).not.toContain('HUNTER5');
    if (report.status !== 'failed') throw new Error('the run did not fail');
    expect(report.scenarios[0]?.assertions[0]).toEqual({
      target: { kind: 'computed', fieldId: 'f_out' },
      passed: false,
      detail: 'expected "expected-value", observed a value the submission withholds',
    });
    const verdict = verifyPublishReadiness(schema, { suites: [suite] });
    expect(JSON.stringify(verdict)).not.toContain('HUNTER5');
    expect(verdict.ready).toBe(false);
    if (verdict.ready) return;
    expect(verdict.gaps[0]?.detail).toContain('observed a value the submission withholds');
  });

  it('still spells the observed value when the submission carries it', () => {
    // The control: a visible field is exported, so the comparison is reported in full. Removing
    // the projection from the judgement would leave this passing for the wrong reason.
    const schema = withheldComputedSchema(false);
    const report = runScenarioSuite(schema, wrongComputedSuite());
    if (report.status !== 'failed') throw new Error('the run did not fail');
    expect(report.scenarios[0]?.assertions[0]).toEqual({
      target: { kind: 'computed', fieldId: 'f_out' },
      passed: false,
      detail: 'expected "expected-value", observed "HUNTER5"',
    });
  });
});

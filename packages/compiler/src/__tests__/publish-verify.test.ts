import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  compile,
  compileDataset,
  parseScenarioSuite,
  publishReport,
  verifyPublishReadiness,
} from '@azx-pbc/axiom-compiler';
import type {
  BoundDatasetPin,
  BranchRefusal,
  DeclaredEvidence,
  DeclaredGap,
  DeclaredGapKind,
  PublishGapKind,
  PublishReadiness,
  PublishReport,
  PublishVerification,
  ScenarioSuiteDocument,
  ScenarioSuiteReport,
} from '@azx-pbc/axiom-compiler';
import { artifactBehaviour, canonicalHash } from '@azx-pbc/axiom-runtime';
import type { CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime';
import type {
  BoundDatasetPin as RuntimeBoundDatasetPin,
  ResolvedDatasetPin,
} from '@azx-pbc/axiom-runtime/lookup';
import { clientStub, isDeferredStub } from '../compile/rules.js';
import { embeddedEvidence, readinessGaps } from '../publish/readiness.js';
import { compareObservation } from '../scenarios/expectations.js';
import { compiledScenarioSchema, TABLES } from './scenario-fixture.js';

/**
 * Executed publish evidence: one verdict, derived from what a run actually executed.
 *
 * `compile()` states readiness over the vectors an artifact declares; these tests pin the other
 * half of the contract — that the same rule is decided from evidence a run produced, that a suite
 * can supply the branch an artifact's own vectors omit, that every failure class is a gap, and
 * that an observation nobody asserted is a hint rather than credit.
 */

/** A form whose two checks carry no embedded vector: a suite is the only evidence they can have. */
function suiteOnlyDocument(): Record<string, unknown> {
  return {
    schemaId: 'demo_verify',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_name', primitive: 'string', control: 'text' },
    ],
    messages: {
      'validate.age': { en: 'An adult is required.' },
      'validate.name': { en: 'A name is required.' },
    },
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
      },
      {
        ruleId: 'r_name',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_name',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.name',
        expr: 'present(f_name)',
      },
    ],
  };
}

/**
 * `suiteOnlyDocument` with `r_age` reading `t_region`.
 *
 * The artifact pins only the tables one of its rules can reach, so a pin this fixture wants the
 * artifact to carry needs a rule that reads it. The expression is a set test over the declaration
 * the caller supplies.
 */
function pinnedDocument(): Record<string, unknown> {
  const document = suiteOnlyDocument();
  const rules = document['rules'] as Record<string, unknown>[];
  const first = rules[0];
  if (first === undefined) throw new Error('the fixture lost its rule');
  first['expr'] = 'in_set(t_region, f_name)';
  document['datasets'] = [{ tableId: 't_region', tableVersion: 1 }];
  return document;
}

/** The compiled form of a document, or the diagnostics that stopped it. */
function compiled(
  document: Record<string, unknown>,
  options: Parameters<typeof compile>[1] = {},
): CompiledSchema {
  const result = compile(JSON.stringify(document), options);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

/** A suite over one or more records, read through the closed document parser. */
function suiteOf(
  scenarios: readonly Record<string, unknown>[],
  defaults?: Record<string, unknown>,
): ScenarioSuiteDocument {
  const parsed = parseScenarioSuite(
    JSON.stringify({ suiteVersion: 1, ...(defaults === undefined ? {} : { defaults }), scenarios }),
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  return parsed.suite;
}

/** One scenario asserting one rule outcome on one record. */
function ruleScenario(
  scenarioId: string,
  ruleId: string,
  values: Record<string, unknown>,
  outcome: string,
  datasets?: readonly string[],
): Record<string, unknown> {
  return {
    scenarioId,
    given: { values, ...(datasets === undefined ? {} : { datasets }) },
    expect: { rules: [{ ruleId, outcome }] },
  };
}

/** The gap kinds one readiness verdict states. */
function gapKinds(readiness: PublishReadiness): readonly PublishGapKind[] {
  return readiness.ready ? [] : readiness.gaps.map((gap) => gap.kind);
}

/** The gap kinds a verification reports. */
function kinds(verification: PublishVerification): readonly PublishGapKind[] {
  return gapKinds(verification);
}

/** The gaps a compile's declared evidence leaves, which is never a readiness verdict. */
function declaredKinds(declared: DeclaredEvidence): readonly PublishGapKind[] {
  return declared.gaps.map((gap) => gap.kind);
}

describe('one verdict, one gap derivation', () => {
  it('is not ready at compile time for a suite-only schema, and ready once a suite is executed', () => {
    const schema = compiled(suiteOnlyDocument());
    const declared = compile(JSON.stringify(suiteOnlyDocument()));
    expect(declared.ok).toBe(true);
    if (!declared.ok) return;
    // A compile states the evidence its vectors declare and the gaps they leave. It cannot claim
    // readiness: nothing ran, and no suite has been supplied.
    expect(
      declared.declaredEvidence.gaps.map((gap) => `${gap.kind} ${gap.path} ${gap.ruleId ?? ''}`),
    ).toEqual([
      'no_evidence $.rules[0].testCases r_age',
      'no_evidence $.rules[1].testCases r_name',
    ]);
    expect('ready' in declared.declaredEvidence).toBe(false);
    expect(schema.rules?.every((rule) => rule.testCases === undefined)).toBe(true);

    const verification = verifyPublishReadiness(schema, {
      suites: [
        suiteOf([
          ruleScenario('s_adult', 'r_age', { f_age: 20 }, 'PASS'),
          ruleScenario('s_minor', 'r_age', { f_age: 10 }, 'FAIL'),
          ruleScenario('s_named', 'r_name', { f_name: 'Ada' }, 'PASS'),
          ruleScenario('s_unnamed', 'r_name', {}, 'FAIL'),
        ]),
      ],
    });
    expect(verification.ready).toBe(true);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_age', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
      { ruleId: 'r_name', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
    ]);
    expect(verification.behaviorHash).toBe(artifactBehaviour(schema).behaviorHash);
  });

  it('binds the evidence it states to the artifact and the tables it resolved', () => {
    const table: LookupTableDocument = {
      tableId: 't_region',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['AU', 'NZ'],
    };
    const dataset = compileDataset({ format: 'json', text: JSON.stringify(table) });
    if (!dataset.ok) throw new Error(JSON.stringify(dataset.diagnostics));
    const document = suiteOnlyDocument();
    document['fields'] = [
      { fieldId: 'f_region', primitive: 'string', control: 'text' },
      ...(document['fields'] as readonly unknown[]),
    ];
    document['datasets'] = [{ tableId: 't_region', tableVersion: 1 }];
    document['rules'] = [
      {
        ruleId: 'r_region',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_region',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.age',
        expr: 'in_set(t_region, f_region)',
      },
      ...(document['rules'] as readonly unknown[]),
    ];
    const schema = compiled(document, { datasets: [dataset.dataset.declaration] });
    const verification = verifyPublishReadiness(schema, {
      datasets: [table],
      suites: [
        suiteOf([
          ruleScenario('s_au', 'r_region', { f_region: 'AU' }, 'PASS', ['t_region']),
          ruleScenario('s_us', 'r_region', { f_region: 'US' }, 'FAIL', ['t_region']),
          ruleScenario('s_adult', 'r_age', { f_age: 20 }, 'PASS'),
          ruleScenario('s_minor', 'r_age', { f_age: 10 }, 'FAIL'),
          ruleScenario('s_named', 'r_name', { f_name: 'Ada' }, 'PASS'),
          ruleScenario('s_unnamed', 'r_name', {}, 'FAIL'),
        ]),
      ],
    });
    expect(verification.ready).toBe(true);
    expect(verification.datasetHashes).toEqual([
      {
        tableId: 't_region',
        tableVersion: 1,
        tableSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    ]);
  });

  it('unions the artifact’s vectors with the suites it executed', () => {
    const document = suiteOnlyDocument();
    const rules = document['rules'] as Record<string, unknown>[];
    const first = rules[0];
    const second = rules[1];
    if (first === undefined || second === undefined) throw new Error('the fixture lost a rule');
    // `r_age` states its non-firing branch as a vector and leaves the firing branch to a suite;
    // `r_name` states both as vectors. Neither source alone covers the form.
    first['testCases'] = [{ caseId: 'c_ok', values: { f_age: 20 }, expected: 'PASS' }];
    second['testCases'] = [
      { caseId: 'c_named', values: { f_name: 'Ada' }, expected: 'PASS' },
      { caseId: 'c_unnamed', values: {}, expected: 'FAIL' },
    ];
    const schema = compiled(document);
    const verification = verifyPublishReadiness(schema, {
      suites: [suiteOf([ruleScenario('s_minor', 'r_age', { f_age: 10 }, 'FAIL')])],
    });
    expect(verification.ready).toBe(true);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_age', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
      { ruleId: 'r_name', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
    ]);
  });

  it('grants nothing to evidence executed against another artifact', () => {
    const schema = compiled(suiteOnlyDocument());
    const executed = verifyPublishReadiness(schema, {
      suites: [
        suiteOf([
          ruleScenario('s_adult', 'r_age', { f_age: 20 }, 'PASS'),
          ruleScenario('s_minor', 'r_age', { f_age: 10 }, 'FAIL'),
        ]),
      ],
    });
    // A suite executed against another artifact is what a stale evidence carrier looks like: the
    // behaviour hash binds it, so the fold discards every claim rather than counting it.
    const stale = readinessGaps(
      schema,
      {
        behaviorHash: 'not-this-artifact',
        coverage: executed.coverage,
        failures: [],
      },
      artifactBehaviour(schema),
    );
    expect(stale.ready).toBe(false);
    if (stale.ready) return;
    expect(stale.gaps[0]).toEqual({
      kind: 'stale_behavior',
      path: '$',
      detail: `the evidence was executed against behaviour not-this-artifact, not this artifact's ${artifactBehaviour(schema).behaviorHash}`,
    });
    expect(stale.gaps.every((gap) => gap.kind !== 'no_firing')).toBe(true);
    expect(stale.gaps.filter((gap) => gap.kind === 'no_evidence')).toHaveLength(2);
  });

  it('derives the compile-time verdict from the same rule as a verification', () => {
    const document = suiteOnlyDocument();
    const schema = compiled(document);
    const declared = embeddedEvidence(schema, artifactBehaviour(schema));
    const fromDeclared = readinessGaps(schema, declared, artifactBehaviour(schema));
    const fromRun = verifyPublishReadiness(schema);
    expect(fromDeclared.ready).toBe(false);
    expect(fromRun.ready).toBe(false);
    if (fromDeclared.ready || fromRun.ready) return;
    // Same rule, same gap for the same reason: only the evidence differs.
    expect(fromDeclared.gaps.map((gap) => `${gap.kind} ${gap.ruleId ?? ''}`)).toEqual(
      fromRun.gaps.map((gap) => `${gap.kind} ${gap.ruleId ?? ''}`),
    );
  });

  it('counts the artifact’s embedded vectors as executed evidence', () => {
    const document = suiteOnlyDocument();
    const rules = document['rules'] as Record<string, unknown>[];
    const first = rules[0];
    if (first === undefined) throw new Error('the fixture lost its rule');
    first['testCases'] = [
      { caseId: 'c_ok', values: { f_age: 20 }, expected: 'PASS' },
      { caseId: 'c_young', values: { f_age: 10 }, expected: 'FAIL' },
    ];
    const verification = verifyPublishReadiness(compiled(document));
    expect(verification.vectors).toEqual([
      {
        ruleId: 'r_age',
        path: '$.rules[0].testCases',
        position: 1,
        caseId: 'c_ok',
        environment: { tier: 'server' },
        verdict: { ok: true, credit: { coverageEligible: true, fired: false } },
      },
      {
        ruleId: 'r_age',
        path: '$.rules[0].testCases',
        position: 2,
        caseId: 'c_young',
        environment: { tier: 'server' },
        verdict: { ok: true, credit: { coverageEligible: true, fired: true } },
      },
    ]);
    // The vector pair satisfies its own rule; the rule nobody covers is still a gap.
    expect(verification.coverage[0]).toEqual({
      ruleId: 'r_age',
      kind: 'validate',
      attempts: 2,
      firing: true,
      nonFiring: true,
    });
    expect(kinds(verification)).toEqual(['no_evidence']);
  });
});

describe('every failure class is a gap', () => {
  it.each<{
    readonly name: string;
    readonly kind: PublishGapKind;
    readonly run: () => PublishVerification;
  }>([
    {
      name: 'a failed embedded vector',
      kind: 'failed_vector',
      run: () => {
        const document = suiteOnlyDocument();
        const rules = document['rules'] as Record<string, unknown>[];
        const first = rules[0];
        if (first === undefined) throw new Error('the fixture lost its rule');
        first['testCases'] = [
          { caseId: 'c_ok', values: { f_age: 20 }, expected: 'PASS' },
          { caseId: 'c_wrong', values: { f_age: 20 }, expected: 'FAIL' },
        ];
        return verifyPublishReadiness(compiled(document));
      },
    },
    {
      name: 'a failed scenario assertion',
      kind: 'failed_scenario',
      run: () =>
        verifyPublishReadiness(compiled(suiteOnlyDocument()), {
          suites: [suiteOf([ruleScenario('s_wrong', 'r_age', { f_age: 20 }, 'FAIL')])],
        }),
    },
    {
      name: 'a missing firing branch',
      kind: 'no_firing',
      run: () =>
        verifyPublishReadiness(compiled(suiteOnlyDocument()), {
          suites: [suiteOf([ruleScenario('s_adult', 'r_age', { f_age: 20 }, 'PASS')])],
        }),
    },
    {
      name: 'a missing non-firing branch',
      kind: 'no_non_firing',
      run: () =>
        verifyPublishReadiness(compiled(suiteOnlyDocument()), {
          suites: [suiteOf([ruleScenario('s_minor', 'r_age', { f_age: 10 }, 'FAIL')])],
        }),
    },
    {
      name: 'a stale dataset hash',
      kind: 'stale_dataset',
      run: () => {
        const dataset = compileDataset({
          format: 'json',
          text: JSON.stringify({
            tableId: 't_region',
            tableVersion: 1,
            binding: 'behavior',
            kind: 'set',
            values: ['AU'],
          }),
        });
        if (!dataset.ok) throw new Error(JSON.stringify(dataset.diagnostics));
        const document = pinnedDocument();
        return verifyPublishReadiness(
          compiled(document, { datasets: [dataset.dataset.declaration] }),
        );
      },
    },
    {
      name: 'a suite the artifact cannot accept',
      kind: 'invalid_suite',
      run: () =>
        verifyPublishReadiness(compiled(suiteOnlyDocument()), {
          suites: [suiteOf([ruleScenario('s_missing', 'r_absent', { f_age: 20 }, 'PASS')])],
        }),
    },
  ])('refuses publishing on $name', ({ kind, run }) => {
    const verification = run();
    expect(verification.ready).toBe(false);
    expect(kinds(verification)).toContain(kind);
  });

  it('states one reason when a table the artifact pins does not resolve', () => {
    // The run refused before it executed a claim, so it established nothing about the rules: a
    // per-rule "no embedded vector" gap would send the author to write the vectors already there.
    const dataset = compileDataset({
      format: 'json',
      text: JSON.stringify({
        tableId: 't_region',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: ['AU'],
      }),
    });
    if (!dataset.ok) throw new Error(JSON.stringify(dataset.diagnostics));
    const document = pinnedDocument();
    const rules = document['rules'] as Record<string, unknown>[];
    const first = rules[0];
    if (first === undefined) throw new Error('the fixture lost its rule');
    first['testCases'] = [
      { caseId: 'c_ok', values: { f_age: 20 }, expected: 'PASS' },
      { caseId: 'c_young', values: { f_age: 10 }, expected: 'FAIL' },
    ];
    const verification = verifyPublishReadiness(
      compiled(document, { datasets: [dataset.dataset.declaration] }),
    );
    expect(verification.ready).toBe(false);
    if (verification.ready) return;
    expect(verification.gaps).toEqual([
      {
        kind: 'stale_dataset',
        path: '$.datasets',
        detail: 'no supplied document answers the pinned version of `t_region` (missing_table)',
      },
    ]);
    // Nothing ran, and the report says so rather than claiming the vectors are absent.
    expect(verification.vectors).toEqual([]);
    expect(verification.coverage.map((entry) => entry.attempts)).toEqual([0, 0]);
  });
});

describe('coverage is causal', () => {
  it('flips one rule’s entry when its second branch is asserted and leaves the rest unchanged', () => {
    const schema = compiled(suiteOnlyDocument());
    const firing = ruleScenario('s_minor', 'r_age', { f_age: 10 }, 'FAIL');
    const nonFiring = ruleScenario('s_named', 'r_name', { f_name: 'Ada' }, 'PASS');
    const before = verifyPublishReadiness(schema, { suites: [suiteOf([firing, nonFiring])] });
    expect(before.coverage).toEqual([
      { ruleId: 'r_age', kind: 'validate', attempts: 1, firing: true, nonFiring: false },
      { ruleId: 'r_name', kind: 'validate', attempts: 1, firing: false, nonFiring: true },
    ]);
    const withSecond = verifyPublishReadiness(schema, {
      suites: [
        suiteOf([
          firing,
          nonFiring,
          ruleScenario('s_adult', 'r_age', { f_age: 20 }, 'PASS'),
          ruleScenario('s_unnamed', 'r_name', {}, 'FAIL'),
        ]),
      ],
    });
    expect(withSecond.coverage).toEqual([
      { ruleId: 'r_age', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
      { ruleId: 'r_name', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
    ]);
    expect(withSecond.ready).toBe(true);
  });
});

describe('a constant predicate states one branch', () => {
  /** A form whose one `required` rule is decided by `expr` on the tier it names. */
  function totalRequiredDocument(
    expr = 'true',
    evaluateOn: 'client' | 'server' = 'client',
  ): Record<string, unknown> {
    return {
      schemaId: 'demo_total_required',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_name', primitive: 'string', control: 'text' },
        { fieldId: 'f_other', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'r_name',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_name',
          evaluateOn,
          expr,
        },
      ],
    };
  }

  it('declares no gap for a literal-true rule whose one vector states the branch it takes', () => {
    const document = totalRequiredDocument();
    const rules = document['rules'] as Record<string, unknown>[];
    const first = rules[0];
    if (first === undefined) throw new Error('the fixture lost its rule');
    first['testCases'] = [{ caseId: 'c_required', values: { f_name: 'Ada' }, expected: 'PASS' }];
    const declared = compile(JSON.stringify(document));
    if (!declared.ok) throw new Error(JSON.stringify(declared.diagnostics));
    expect(declared.declaredEvidence.gaps).toEqual([]);
    // The executed gate reads the same rule, so the one branch it declares is enough to publish.
    const verification = verifyPublishReadiness(declared.schema);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_name', kind: 'required', attempts: 1, firing: true, nonFiring: false },
    ]);
    expect(verification.ready).toBe(true);
  });

  it('is ready from executed required, missing and present assertions with no case embedded', () => {
    const schema = compiled(totalRequiredDocument());
    const verification = verifyPublishReadiness(schema, {
      suites: [
        suiteOf([
          {
            scenarioId: 's_missing',
            given: { values: {} },
            expect: { requiredFields: ['f_name'], missingRequiredFields: ['f_name'] },
          },
          {
            scenarioId: 's_present',
            given: { values: { f_name: 'Ada' } },
            expect: { requiredFields: ['f_name'] },
          },
        ]),
      ],
    });
    expect(verification.coverage).toEqual([
      { ruleId: 'r_name', kind: 'required', attempts: 3, firing: true, nonFiring: false },
    ]);
    expect(verification.ready).toBe(true);
    // The consequence is credited to the rule that decided it, so the report names one subject.
    expect(verification.observedOnly).toEqual([]);
  });

  it('refuses a device artifact before it reads a stub as the rule', () => {
    // A client artifact replaces the server rule with a deferred stub and strips its cases. The
    // stub reports `DEFERRED`, which is the rule not running rather than the branch it takes —
    // and the artifact is not the one any publisher's evidence was executed against, so the run
    // is refused before a stub can be read as a decided check.
    const schema = compiled(totalRequiredDocument('true', 'server'), { target: 'client' });
    const verification = verifyPublishReadiness(schema, {
      suites: [
        suiteOf([
          {
            scenarioId: 's_deferred',
            given: { values: { f_name: 'Ada' }, tier: 'client' },
            expect: { rules: [{ ruleId: 'r_name', outcome: 'DEFERRED' }] },
          },
        ]),
      ],
    });
    expect(verification.ready).toBe(false);
    expect(kinds(verification)).toEqual(['client_artifact']);
    expect(verification.vectors).toEqual([]);
    expect(verification.suites).toEqual([]);
    expect(verification.observedOnly).toEqual([]);
  });

  it('still requires both branches of a conditional required rule', () => {
    // The relaxation is about the branch an expression can take, not about the kind: a condition
    // that can answer both ways leaves the non-firing branch unobserved, and the rule is a gap.
    const schema = compiled(totalRequiredDocument('present(f_other)'));
    const verification = verifyPublishReadiness(schema, {
      suites: [
        suiteOf([
          {
            scenarioId: 's_required',
            given: { values: { f_name: 'Ada', f_other: 'x' } },
            expect: { requiredFields: ['f_name'] },
          },
        ]),
      ],
    });
    expect(verification.coverage).toEqual([
      { ruleId: 'r_name', kind: 'required', attempts: 1, firing: true, nonFiring: false },
    ]);
    expect(kinds(verification)).toEqual(['no_non_firing']);
  });

  it('credits nothing for a consequence the device deferred', () => {
    // A server-tier rule evaluated on the client tier reports `DEFERRED`: the rule did not run,
    // so the field it would have disabled proves no branch either. The same artifact verified at
    // the server tier is where its evidence belongs.
    const document: Record<string, unknown> = {
      schemaId: 'demo_total_enabled',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      rules: [
        {
          ruleId: 'r_note_enabled',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'server',
          expr: 'true',
        },
      ],
    };
    const schema = compiled(document);
    const verification = verifyPublishReadiness(schema, {
      suites: [
        suiteOf(
          [
            {
              scenarioId: 's_disabled',
              given: {
                values: {},
                accessOverlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
              },
              expect: { disabledFields: ['f_note'] },
            },
          ],
          { tier: 'client' },
        ),
      ],
    });
    expect(verification.ready).toBe(false);
    expect(verification.observedOnly).toEqual([
      { target: { kind: 'fieldDisabled', fieldId: 'f_note' }, refusal: 'deferred' },
    ]);
  });
});

describe('a gate item is not the gate rule\u2019s own outcome', () => {
  /** A form whose only rule is a two-item gate: `g_age` and `g_name`, both required to open. */
  function gateDocument(): Record<string, unknown> {
    return {
      schemaId: 'demo_gate_credit',
      schemaVersion: 1,
      exprVersion: 1,
      primaryGateId: 'r_gate',
      fields: [
        { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_name', primitive: 'string', control: 'text' },
      ],
      messages: {
        'gate.close': { en: 'Close-out.' },
        'gate.item.age': { en: 'The adult check must pass.' },
        'gate.item.name': { en: 'A name must be chosen.' },
      },
      rules: [
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          messageKey: 'gate.close',
          expr: 'true',
          gate: {
            hard: false,
            items: [
              { itemId: 'g_age', expr: 'f_age >= 18', messageKey: 'gate.item.age' },
              { itemId: 'g_name', expr: 'present(f_name)', messageKey: 'gate.item.name' },
            ],
          },
        },
      ],
    };
  }

  it('never counts an item pass as the gate not firing, even when the gate failed', () => {
    // Both records decide a FAILED gate: the first misses `g_age`, the second misses `g_name`.
    // Asserting `g_age` in both states would credit a firing and a non-firing branch, so a
    // publisher would be told the gate is proven without any case observing it pass. An item's
    // PASS does not imply the gate passed, so only the gate's own assertion may prove a branch.
    const verification = verifyPublishReadiness(compiled(gateDocument()), {
      suites: [
        suiteOf([
          {
            scenarioId: 's_minor',
            given: { values: { f_age: 10, f_name: 'Ada' } },
            expect: { gateItems: [{ ruleId: 'r_gate', itemId: 'g_age', outcome: 'FAIL' }] },
          },
          {
            scenarioId: 's_unnamed',
            given: { values: { f_age: 20 } },
            expect: { gateItems: [{ ruleId: 'r_gate', itemId: 'g_age', outcome: 'PASS' }] },
          },
        ]),
      ],
    });
    // The assertions exist and are about this gate, so the gap names the missing branch rather
    // than claiming the artifact carries no evidence at all.
    expect(verification.coverage).toEqual([
      { ruleId: 'r_gate', kind: 'gate', attempts: 2, firing: false, nonFiring: false },
    ]);
    expect(verification.ready).toBe(false);
    expect(kinds(verification)).toEqual(['no_firing', 'no_non_firing']);
  });

  it('is ready from an assertion about the gate itself', () => {
    // The faithful route is the gate's own outcome, which the runner folds from its items: an
    // item cannot supply it, and this is how a gate is covered by a suite instead of a vector.
    const verification = verifyPublishReadiness(compiled(gateDocument()), {
      suites: [
        suiteOf([
          {
            scenarioId: 's_open',
            given: { values: { f_age: 20, f_name: 'Ada' } },
            expect: { rules: [{ ruleId: 'r_gate', outcome: 'PASS' }] },
          },
          {
            scenarioId: 's_closed',
            given: { values: { f_age: 10, f_name: 'Ada' } },
            expect: { rules: [{ ruleId: 'r_gate', outcome: 'FAIL' }] },
          },
        ]),
      ],
    });
    expect(verification.coverage).toEqual([
      { ruleId: 'r_gate', kind: 'gate', attempts: 2, firing: true, nonFiring: true },
    ]);
    expect(verification.ready).toBe(true);
  });
});

describe('every rule kind is coverable by the vectors it declares', () => {
  it('reaches readiness from one firing and one non-firing pair per kind', () => {
    // The executed path reads each kind's own expectation and firing answer, so a kind whose
    // observation the decoder or the firing table got wrong would be a rule this gate can never
    // publish. One form states a pair for all eight kinds, and the verdict must be ready.
    const document: Record<string, unknown> = {
      schemaId: 'demo_every_kind',
      schemaVersion: 1,
      exprVersion: 1,
      primaryGateId: 'r_gate',
      primaryScreenId: 'r_screen',
      fields: [
        { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_name', primitive: 'string', control: 'text' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        { fieldId: 'f_locked', primitive: 'string', control: 'text' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_label', primitive: 'string', control: 'text' },
        { fieldId: 'f_label_override', primitive: 'string', control: 'text' },
      ],
      messages: {
        'validate.age': { en: 'An adult is required.' },
        'gate.close': { en: 'Close-out.' },
        'gate.item.name': { en: 'A name must be chosen.' },
        'screen.refer': { en: 'Eligibility needs review.' },
      },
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
            { caseId: 'c_adult', values: { f_age: 20 }, expected: 'PASS' },
            { caseId: 'c_minor', values: { f_age: 10 }, expected: 'FAIL' },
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
          expr: 'f_age >= 18',
          testCases: [
            { caseId: 'c_required', values: { f_age: 20 }, expected: true },
            { caseId: 'c_optional', values: { f_age: 10 }, expected: false },
          ],
        },
        {
          ruleId: 'r_lock',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_locked',
          evaluateOn: 'client',
          expr: 'present(f_name)',
          testCases: [
            { caseId: 'c_unlocked', values: { f_name: 'Ada' }, expected: true },
            { caseId: 'c_locked', values: {}, expected: false },
          ],
        },
        {
          ruleId: 'c_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: 'f_age + 1',
          testCases: [
            { caseId: 'c_written', values: { f_age: 1 }, expected: 2 },
            { caseId: 'c_undetermined', values: {}, expected: 'UNKNOWN' },
          ],
        },
        {
          ruleId: 'd_label',
          kind: 'defaultCompute',
          scope: 'field',
          fieldId: 'f_label',
          overrideFieldId: 'f_label_override',
          evaluateOn: 'client',
          expr: 'f_name',
          testCases: [
            { caseId: 'c_written', values: { f_name: 'Ada' }, expected: 'Ada' },
            { caseId: 'c_undetermined', values: {}, expected: 'UNKNOWN' },
          ],
        },
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          messageKey: 'gate.close',
          expr: 'true',
          gate: {
            hard: false,
            items: [{ itemId: 'g_name', expr: 'present(f_name)', messageKey: 'gate.item.name' }],
          },
          testCases: [
            { caseId: 'c_open', values: { f_name: 'Ada' }, expected: 'PASS' },
            { caseId: 'c_closed', values: {}, expected: 'FAIL' },
          ],
        },
        {
          ruleId: 'r_screen',
          kind: 'screen',
          scope: 'record',
          evaluateOn: 'client',
          messageKey: 'screen.refer',
          expr: 'true',
          referWhen: 'f_age < 21',
          testCases: [
            { caseId: 'c_clear', values: { f_age: 30 }, expected: 'SCREEN_PASS' },
            { caseId: 'c_refer', values: { f_age: 10 }, expected: 'SCREEN_REFER' },
          ],
        },
      ],
    };
    const verification = verifyPublishReadiness(compiled(document));
    expect(
      verification.coverage.map((entry) => [entry.ruleId, entry.firing, entry.nonFiring]),
    ).toEqual([
      ['r_age', true, true],
      ['r_note_visible', true, true],
      ['r_name_required', true, true],
      ['r_lock', true, true],
      ['c_total', true, true],
      ['d_label', true, true],
      ['r_gate', true, true],
      ['r_screen', true, true],
    ]);
    expect(verification.ready).toBe(true);
  });
});

describe('the compile verdict is about the artifact the target produced', () => {
  it('states the declared gaps of a client artifact, whose server rules are stubs', () => {
    // A client artifact carries no vectors for a server-tier rule (the stub replaces it, and its
    // test payload does not travel to a device), so it declares no evidence for that rule while
    // the same document's server artifact declares both branches.
    const document: Record<string, unknown> = {
      schemaId: 'demo_client_publish',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_age', primitive: 'integer', control: 'integer' }],
      messages: { 'validate.age': { en: 'An adult is required.' } },
      rules: [
        {
          ruleId: 'r_age',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_age',
          severity: 'block',
          evaluateOn: 'server',
          messageKey: 'validate.age',
          expr: 'f_age >= 18',
          testCases: [
            { caseId: 'c_adult', values: { f_age: 20 }, expected: 'PASS' },
            { caseId: 'c_minor', values: { f_age: 10 }, expected: 'FAIL' },
          ],
        },
      ],
    };
    const server = compile(JSON.stringify(document));
    const client = compile(JSON.stringify(document), { target: 'client' });
    expect(server.ok).toBe(true);
    expect(client.ok).toBe(true);
    if (!server.ok || !client.ok) return;
    expect(server.declaredEvidence.gaps).toEqual([]);
    expect(declaredKinds(client.declaredEvidence)).toEqual(['no_evidence']);
    expect(client.declaredEvidence.gaps.map((gap) => `${gap.kind} ${gap.ruleId ?? ''}`)).toEqual([
      'no_evidence r_age',
    ]);
  });
});

describe('the verifier reads the compiler’s deferred stub', () => {
  /** A compiled validate rule with cases, so `clientStub` has something to defer. */
  function authoredRule(): CompiledRule {
    return {
      ruleId: 'r_age',
      kind: 'validate',
      scope: 'field',
      evaluateOn: 'server',
      severity: 'block',
      fieldId: 'f_age',
      messageKey: 'validate.age',
      expr: {
        kind: 'compare',
        op: '>=',
        args: [
          { kind: 'path', path: 'f_age' },
          { kind: 'literal', domain: 'integer', value: 18 },
        ],
      },
      testCases: [{ caseId: 'c_adult', values: { f_age: 20 }, expected: 'PASS' }],
    };
  }

  /** A compiled gate rule, whose items are the second half of the stub's shape. */
  function authoredGate(): CompiledRule {
    return {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'server',
      messageKey: 'gate.a',
      expr: { kind: 'path', path: 'f_age' },
      gate: {
        hard: true,
        items: [
          {
            itemId: 'i_age',
            messageKey: 'gate.item',
            expr: {
              kind: 'compare',
              op: '>=',
              args: [
                { kind: 'path', path: 'f_age' },
                { kind: 'literal', domain: 'integer', value: 18 },
              ],
            },
          },
        ],
      },
    };
  }

  /** The artifact as a device receives it, with its `target` stripped by a hand assembly. */
  function withoutTarget(schema: CompiledSchema): CompiledSchema {
    const { target: _target, ...rest } = schema;
    return rest;
  }

  it('is the compiler’s own reading, so every stub it produces is recognised', () => {
    for (const rule of [authoredRule(), authoredGate()]) {
      const stub = clientStub(rule);
      expect(isDeferredStub(stub), `${rule.kind} stub`).toBe(true);
      // A stub that kept its embedded cases is not what a device receives, and a rule that
      // evaluates on the client cannot be a deferred server rule.
      expect(isDeferredStub({ ...stub, testCases: rule.testCases ?? [{ caseId: 'c' }] })).toBe(
        false,
      );
      expect(isDeferredStub({ ...stub, evaluateOn: 'client' })).toBe(false);
    }
    const gate = clientStub(authoredGate());
    if (gate.kind !== 'gate') throw new Error('the gate stub lost its kind');
    const [item] = gate.gate.items;
    if (item === undefined) throw new Error('the gate stub lost its item');
    // One item left with its authored condition is not the stub: the gate would decide through
    // logic the device never received.
    expect(
      isDeferredStub({
        ...gate,
        gate: { ...gate.gate, items: [{ ...item, expr: { kind: 'path', path: 'f_age' } }] },
      }),
    ).toBe(false);
  });

  it('credits nothing for a compiler-produced stub even with its target stripped', () => {
    // A device artifact states `target: client` and is refused before any run. An artifact
    // assembled from the same stubs without that member must still be read as stubs: the `PASS`
    // the literal produces is the stub's answer, not the authored check's non-firing branch.
    const document = suiteOnlyDocument();
    document['rules'] = [authoredRule()];
    const client = compiled(document, { target: 'client' });
    const verification = verifyPublishReadiness(withoutTarget(client), {
      suites: [suiteOf([ruleScenario('s_stub', 'r_age', { f_age: 20 }, 'PASS')])],
    });
    expect(verification.coverage).toEqual([
      { ruleId: 'r_age', kind: 'validate', attempts: 1, firing: false, nonFiring: false },
    ]);
    expect(verification.observedOnly).toEqual([
      { target: { kind: 'rule', ruleId: 'r_age' }, refusal: 'undecided' },
    ]);
    expect(verification.ready).toBe(false);
  });

  it('credits nothing for a stub whose artifact relabels its target', () => {
    // `target` is packaging: a caller that edits the bytes to say `server` must not turn the
    // deferred stub into a decided check. The shape is read whatever the label says, so a suite
    // that asserts the stub's literal `PASS` earns no branch and the verdict stays fail-closed.
    const document = suiteOnlyDocument();
    document['rules'] = [authoredRule()];
    const client = compiled(document, { target: 'client' });
    const relabelled: CompiledSchema = { ...client, target: 'server' };
    const verification = verifyPublishReadiness(relabelled, {
      suites: [suiteOf([ruleScenario('s_stub', 'r_age', { f_age: 20 }, 'PASS')])],
    });
    expect(verification.coverage).toEqual([
      { ruleId: 'r_age', kind: 'validate', attempts: 1, firing: false, nonFiring: false },
    ]);
    expect(verification.observedOnly).toEqual([
      { target: { kind: 'rule', ruleId: 'r_age' }, refusal: 'undecided' },
    ]);
    expect(verification.ready).toBe(false);
    expect(kinds(verification)).toEqual(['no_non_firing']);
  });

  it('credits nothing for a stub when the relabelled artifact’s own rule could have covered it', () => {
    // The bypass that mattered: a literal-true server rule needs only one branch, so a suite
    // asserting the stub's `PASS` made a relabelled device artifact report `ready: true`.
    const document = suiteOnlyDocument();
    document['rules'] = [
      {
        ruleId: 'r_name',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_name',
        evaluateOn: 'server',
        expr: 'true',
        testCases: [{ caseId: 'c_present', values: { f_name: 'Ada' }, expected: 'PASS' }],
      },
    ];
    const client = compiled(document, { target: 'client' });
    const relabelled: CompiledSchema = { ...client, target: 'server' };
    const verification = verifyPublishReadiness(relabelled, {
      suites: [suiteOf([ruleScenario('s_stub', 'r_name', { f_name: 'Ada' }, 'PASS')])],
    });
    expect(verification.ready).toBe(false);
    expect(verification.observedOnly).toEqual([
      { target: { kind: 'rule', ruleId: 'r_name' }, refusal: 'undecided' },
    ]);
  });
});

describe('an observation grants no credit', () => {
  it('reports a deferred observation as a hint and leaves its rule a gap', () => {
    const document: Record<string, unknown> = {
      schemaId: 'demo_deferred',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_x', primitive: 'integer', control: 'integer' }],
      messages: { 'validate.x': { en: 'The check must pass.' } },
      rules: [
        {
          ruleId: 'r_remote',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_x',
          severity: 'warn',
          evaluateOn: 'server',
          messageKey: 'validate.x',
          expr: 'f_x > 0',
        },
      ],
    };
    // The artifact is the server one a publisher verifies; the case runs at the client tier, so
    // the server rule reports deferred rather than deciding its branch. A device stub would say
    // the same thing, and the artifact that carries one is refused before it is read.
    const schema = compiled(document);
    const verification = verifyPublishReadiness(schema, {
      suites: [
        suiteOf([ruleScenario('s_deferred', 'r_remote', { f_x: 1 }, 'DEFERRED')], {
          tier: 'client',
        }),
      ],
    });
    expect(verification.observedOnly).toEqual([
      { target: { kind: 'rule', ruleId: 'r_remote' }, refusal: 'deferred' },
    ]);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_remote', kind: 'validate', attempts: 1, firing: false, nonFiring: false },
    ]);
    expect(verification.ready).toBe(false);
    // The deferral proves neither branch, so the rule keeps the gap it left.
    expect(kinds(verification)).toEqual(['no_firing', 'no_non_firing']);
  });

  it('reports a firing no assertion covered as a hint and never as coverage', () => {
    const document = suiteOnlyDocument();
    const verification = verifyPublishReadiness(compiled(document), {
      // The record fires `r_age` as well, but the scenario asserts only `r_name`.
      suites: [suiteOf([ruleScenario('s_silent', 'r_name', { f_age: 10, f_name: 'Ada' }, 'PASS')])],
    });
    expect(verification.observedOnly).toEqual([
      { target: { kind: 'rule', ruleId: 'r_age' }, refusal: 'unasserted' },
    ]);
    expect(verification.coverage[0]).toEqual({
      ruleId: 'r_age',
      kind: 'validate',
      attempts: 0,
      firing: false,
      nonFiring: false,
    });
    expect(verification.ready).toBe(false);
    expect(kinds(verification)).toEqual(['no_evidence', 'no_firing']);
  });
});

describe('one credit authority for vectors and suites', () => {
  /** A form whose only rule can only be decided on the server. */
  function serverRuleDocument(): Record<string, unknown> {
    return {
      schemaId: 'demo_deferred_vector',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_x', primitive: 'integer', control: 'integer' }],
      messages: { 'validate.x': { en: 'Positive.' } },
      rules: [
        {
          ruleId: 'r_remote',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_x',
          severity: 'block',
          evaluateOn: 'server',
          messageKey: 'validate.x',
          expr: 'f_x > 0',
          testCases: [
            { caseId: 'c_fires', values: { f_x: 0 }, expected: 'FAIL' },
            { caseId: 'c_deferred', values: { f_x: 1 }, tier: 'client', expected: 'DEFERRED' },
          ],
        },
      ],
    };
  }

  it('does not credit a deferred vector as the rule’s non-firing branch', () => {
    // A client-tier deferral is proof the rule did not run, so it is the same fact `credit.ts`
    // refuses for a suite assertion: observed, never evidence. A rule whose only non-firing case
    // is a stub is therefore still a gap at both entries, and the stub is a hint.
    const document = serverRuleDocument();
    const verification = verifyPublishReadiness(compiled(document));
    expect(verification.coverage).toEqual([
      { ruleId: 'r_remote', kind: 'validate', attempts: 2, firing: true, nonFiring: false },
    ]);
    expect(verification.observedOnly).toEqual([
      { target: { kind: 'rule', ruleId: 'r_remote' }, refusal: 'deferred' },
    ]);
    expect(verification.ready).toBe(false);
    expect(kinds(verification)).toEqual(['no_non_firing']);

    const declared = compile(JSON.stringify(document));
    expect(declared.ok).toBe(true);
    if (!declared.ok) return;
    expect(declaredKinds(declared.declaredEvidence)).toEqual(['no_non_firing']);
  });

  it('states one failed_vector gap per rule, naming the count and the first case', () => {
    const document = suiteOnlyDocument();
    const rules = document['rules'] as Record<string, unknown>[];
    const first = rules[0];
    if (first === undefined) throw new Error('the fixture lost its rule');
    first['testCases'] = Array.from({ length: 5 }, (_, index) => ({
      caseId: `c_${String(index)}`,
      values: { f_age: 20 },
      expected: 'FAIL',
    }));
    const verification = verifyPublishReadiness(compiled(document));
    expect(verification.ready).toBe(false);
    if (verification.ready) return;
    const failed = verification.gaps.filter((gap) => gap.kind === 'failed_vector');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.detail).toContain('5 cases did not hold');
    expect(failed[0]?.detail).toContain('case `c_0`');
  });
});

describe('one expectation reader for both entries', () => {
  /** A form whose vector expectation states nothing about the rule that carries it. */
  function unreadableDocument(): Record<string, unknown> {
    return {
      schemaId: 'demo_unreadable',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      rules: [
        {
          ruleId: 'v_note',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          expr: 'true',
          testCases: [
            { caseId: 'c_one', values: {}, expected: 1 },
            { caseId: 'c_two', values: {}, expected: true },
          ],
        },
      ],
    };
  }

  it('states an unreadable expectation as the same gap from compile and from verify', () => {
    // A vector whose `expected` states nothing about its rule is one defect, not a failed case:
    // both entries name it with the same kind and the same detail, so a publisher repairing the
    // document reads one reason whichever command they ran.
    const document = unreadableDocument();
    const declared = compile(JSON.stringify(document));
    expect(declared.ok).toBe(true);
    if (!declared.ok) return;
    const verified = verifyPublishReadiness(compiled(document));
    expect(kinds(verified)).toEqual(declaredKinds(declared.declaredEvidence));
    expect(kinds(verified)).toContain('unreadable_expectation');
    if (verified.ready) return;
    const unreadable = verified.gaps.find((gap) => gap.kind === 'unreadable_expectation');
    const declaredGap = declared.declaredEvidence.gaps.find(
      (gap) => gap.kind === 'unreadable_expectation',
    );
    expect(unreadable?.detail).toBe(declaredGap?.detail);
    expect(unreadable?.detail).toBe('a `visible` rule asserts an outcome, not 1');
  });

  it('bounds declared unreadable expectations to one gap per rule, as execution does', () => {
    const document = unreadableDocument();
    const rules = document['rules'] as Record<string, unknown>[];
    const first = rules[0];
    if (first === undefined) throw new Error('the fixture lost its rule');
    first['testCases'] = [
      ...Array.from({ length: 5 }, (_, index) => ({
        caseId: `c_bad_${String(index)}`,
        values: {},
        expected: index,
      })),
      { caseId: 'c_valid', values: {}, expected: true },
    ];
    document['fields'] = [
      ...(document['fields'] as readonly unknown[]),
      { fieldId: 'f_other', primitive: 'string', control: 'text' },
    ];
    rules.push({ ...first, ruleId: 'v_other', fieldId: 'f_other' });
    const declared = compile(JSON.stringify(document));
    if (!declared.ok) throw new Error(JSON.stringify(declared.diagnostics));
    const verified = verifyPublishReadiness(declared.schema);
    if (verified.ready) throw new Error('unreadable expectations were reported ready');
    expect(declared.declaredEvidence.gaps).toEqual(verified.gaps);
    expect(declared.declaredEvidence.gaps.map((gap) => gap.ruleId)).toEqual(['v_note', 'v_other']);
    expect(
      declared.declaredEvidence.gaps.every((gap) => gap.detail.includes('5 cases did not hold')),
    ).toBe(true);
  });

  it('reads a screen with no reported section as the same observation in both paths', () => {
    // A declared screen's derived state defaults a missing report section to `UNKNOWN`. The
    // shared comparator is that one reading, so a vector and a suite never answer the same
    // absent section differently.
    expect(
      compareObservation(
        'r_screen',
        { kind: 'screen', results: [], screen: undefined },
        { kind: 'screen', outcome: 'SCREEN_PASS' },
      ),
    ).toBe('expected SCREEN_PASS, observed UNKNOWN');
    expect(
      compareObservation(
        'r_screen',
        { kind: 'screen', results: [], screen: 'SCREEN_REFER' },
        { kind: 'screen', outcome: 'SCREEN_REFER' },
      ),
    ).toBeUndefined();
  });
});

describe('the artifact states the tier it was built for', () => {
  it('refuses to verify a device artifact and leaves a server artifact unmarked', () => {
    const text = JSON.stringify(suiteOnlyDocument());
    const server = compile(text, { target: 'server' });
    const client = compile(text, { target: 'client' });
    if (!server.ok || !client.ok) throw new Error('the fixture did not compile');
    // The default is never materialised: only the tier that is not the default travels.
    expect(server.schema.target).toBeUndefined();
    expect(client.schema.target).toBe('client');
    // The tier is packaging, not a decision: this document's rules are all client-tier, so the
    // two artifacts decide the same record and share one behaviour hash.
    expect(artifactBehaviour(client.schema).behaviorHash).toBe(
      artifactBehaviour(server.schema).behaviorHash,
    );

    const verdict = verifyPublishReadiness(client.schema);
    expect(verdict.ready).toBe(false);
    expect(verdict.ready ? [] : verdict.gaps).toEqual([
      {
        kind: 'client_artifact',
        path: '$',
        detail: expect.stringContaining('compiled for a device'),
      },
    ]);
    // Nothing executed: the refusal comes before the run, so no rule is credited an attempt.
    expect(verdict.vectors).toEqual([]);
    expect(verdict.suites).toEqual([]);
    expect(verdict.coverage.map((entry) => entry.attempts)).toEqual([0, 0]);
    expect(verdict.evidenceHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('a stored report is a proposal', () => {
  it('is not an input any exported entry accepts, so a hand-edited one forges no verdict', () => {
    const schema = compiled(suiteOnlyDocument());
    const forged = {
      ready: true,
      behaviorHash: artifactBehaviour(schema).behaviorHash,
      datasetHashes: [],
      coverage: [],
      observedOnly: [],
      gaps: [],
    };
    // @ts-expect-error a report states what a run decided; the gate takes only what to run.
    const verdict = verifyPublishReadiness(schema, forged);
    expect(verdict.ready).toBe(false);
    expect(kinds(verdict)).toEqual(['no_evidence', 'no_evidence']);
  });
});

describe('declared evidence is not a verdict', () => {
  it('is discriminated and cannot stand where a verdict is expected, empty gaps or not', () => {
    const declared = compile(JSON.stringify(suiteOnlyDocument()));
    if (!declared.ok) throw new Error(JSON.stringify(declared.diagnostics));
    expect(declared.declaredEvidence.kind).toBe('declared');
    // A declared-only value states evidence, so it is not a `PublishReadiness` at all: the
    // discriminant is what stops a compile from being read as a verdict that ran nothing.
    // @ts-expect-error declared evidence has no `ready` member and a discriminant that says so
    const verdict: PublishReadiness = { kind: 'declared', gaps: [] };
    expect(verdict).toMatchObject({ kind: 'declared', gaps: [] });
  });

  it('states only the gap kinds a compile can observe', () => {
    // A compile executes nothing, so its gap vocabulary cannot include a failed case, a refused
    // suite or a lookup that did not resolve. The type says so; this pins the values too.
    const declared = compile(JSON.stringify(suiteOnlyDocument()));
    if (!declared.ok) throw new Error(JSON.stringify(declared.diagnostics));
    const declaredKinds: readonly PublishGapKind[] = [
      'no_evidence',
      'no_firing',
      'no_non_firing',
      'unreadable_expectation',
    ];
    for (const gap of declared.declaredEvidence.gaps) {
      expect(declaredKinds).toContain(gap.kind);
    }
  });
});

describe('a stale lookup is never evidence', () => {
  /** A data-bound set table version, the pin and window a record date resolves against. */
  function regionTable(
    tableVersion: number,
    effectiveFrom: string,
    effectiveTo: string,
  ): LookupTableDocument {
    return {
      tableId: 't_region',
      tableVersion,
      binding: 'data',
      kind: 'set',
      values: ['AU', 'NZ'],
      effectiveFrom,
      effectiveTo,
    };
  }

  /** A document whose one check reads the data-bound table, with the vectors under test. */
  function regionDocument(testCases: readonly Record<string, unknown>[]): Record<string, unknown> {
    return {
      schemaId: 'demo_stale_lookup',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_region', primitive: 'string', control: 'text' }],
      messages: { 'validate.region': { en: 'The region must be served.' } },
      datasets: [{ tableId: 't_region', tableVersion: 1 }],
      rules: [
        {
          ruleId: 'r_region',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_region',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.region',
          expr: 'in_set(t_region, f_region)',
          ...(testCases.length === 0 ? {} : { testCases }),
        },
      ],
    };
  }

  /** A compiled artifact pinning `version` of the data-bound table. */
  function regionSchema(
    document: Record<string, unknown>,
    table: LookupTableDocument,
  ): CompiledSchema {
    const dataset = compileDataset({ format: 'json', text: JSON.stringify(table) });
    if (!dataset.ok) throw new Error(JSON.stringify(dataset.diagnostics));
    return compiled(document, { datasets: [dataset.dataset.declaration] });
  }

  const OUTSIDE_WINDOW = {
    caseId: 'c_outside',
    values: { f_region: 'AU' },
    recordDate: '2022-06-01',
    expected: 'UNKNOWN',
  };
  const IN_VERSION_TWO = {
    caseId: 'c_drifted',
    values: { f_region: 'AU' },
    recordDate: '2021-06-01',
    expected: 'UNKNOWN',
  };

  it('names the case when the record date falls outside the pinned version', () => {
    const table = regionTable(1, '2020-01-01', '2021-01-01');
    const verification = verifyPublishReadiness(
      regionSchema(regionDocument([OUTSIDE_WINDOW]), table),
      { datasets: [table] },
    );
    expect(verification.ready).toBe(false);
    // The evaluation decides UNKNOWN and the vector's expectation agrees, so the comparison
    // passes — but the rule read a table that could not answer, so the case proves no branch.
    expect(verification.coverage).toEqual([
      { ruleId: 'r_region', kind: 'validate', attempts: 1, firing: false, nonFiring: false },
    ]);
    // The stale case is a failure, so it is stated first; the two branch gaps follow because the
    // case proved neither branch — the same shape a failed vector leaves.
    expect(kinds(verification)).toEqual(['stale_dataset', 'no_firing', 'no_non_firing']);
    if (verification.ready) return;
    const [gap] = verification.gaps;
    expect(gap?.detail).toContain('case `c_outside`');
    expect(gap?.detail).toContain('t_region');
    expect(gap?.detail).toContain('out_of_range');
  });

  it('names the case when the store serves another version than the artifact pins', () => {
    const pinned = regionTable(1, '2020-01-01', '2021-01-01');
    const drifted = regionTable(2, '2021-01-01', '2022-01-01');
    const verification = verifyPublishReadiness(
      regionSchema(regionDocument([IN_VERSION_TWO]), pinned),
      // Both versions install, the pin resolves, and the record date selects the version the
      // artifact was not compiled against: the dialect `pinLookup` refuses rather than falls back.
      { datasets: [pinned, drifted] },
    );
    expect(verification.ready).toBe(false);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_region', kind: 'validate', attempts: 1, firing: false, nonFiring: false },
    ]);
    expect(kinds(verification)).toEqual(['stale_dataset', 'no_firing', 'no_non_firing']);
    if (verification.ready) return;
    const [gap] = verification.gaps;
    expect(gap?.detail).toContain('case `c_drifted`');
    expect(gap?.detail).toContain('version_mismatch');
  });

  it('credits the same rule from a record date inside the pinned window', () => {
    // The refusal is about the lookup, not about the table: the same artifact is evidence when
    // the record date resolves the pinned version.
    const table = regionTable(1, '2020-01-01', '2021-01-01');
    const verification = verifyPublishReadiness(
      regionSchema(
        regionDocument([
          {
            caseId: 'c_inside',
            values: { f_region: 'AU' },
            recordDate: '2020-06-01',
            expected: 'PASS',
          },
          {
            caseId: 'c_served',
            values: { f_region: 'US' },
            recordDate: '2020-06-01',
            expected: 'FAIL',
          },
        ]),
        table,
      ),
      { datasets: [table] },
    );
    expect(verification.ready).toBe(true);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_region', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
    ]);
  });

  it('names the case when an executed suite was judged under the stale table', () => {
    // The suite path runs the same evaluation: the report states the stale table on the scenario,
    // the publish gap names the case, and the assertion that agreed with the undecided result
    // earns no branch.
    const table = regionTable(1, '2020-01-01', '2021-01-01');
    const verification = verifyPublishReadiness(regionSchema(regionDocument([]), table), {
      datasets: [table],
      suites: [
        suiteOf([
          {
            scenarioId: 's_outside',
            given: {
              values: { f_region: 'AU' },
              recordDate: '2022-06-01',
              // The scenario must expose the table for the store to install it; without that the
              // lookup is `missing_table`, which is a different (also stale) fact.
              datasets: ['t_region'],
            },
            expect: { rules: [{ ruleId: 'r_region', outcome: 'UNKNOWN' }] },
          },
        ]),
      ],
    });
    expect(verification.ready).toBe(false);
    expect(kinds(verification)).toEqual(['stale_dataset', 'no_firing', 'no_non_firing']);
    if (verification.ready) return;
    const gap = verification.gaps.find((entry) => entry.kind === 'stale_dataset');
    expect(gap?.path).toBe('$.suites[0].scenarios[0]');
    expect(gap?.detail).toContain('s_outside');
    expect(gap?.detail).toContain('t_region');
    expect(gap?.detail).toContain('out_of_range');
    expect(verification.coverage).toEqual([
      { ruleId: 'r_region', kind: 'validate', attempts: 1, firing: false, nonFiring: false },
    ]);
    expect(verification.observedOnly).toEqual([
      { target: { kind: 'rule', ruleId: 'r_region' }, refusal: 'undecided' },
    ]);
    const [suite] = verification.suites;
    if (suite === undefined || suite.status === 'invalid') {
      throw new Error('the suite did not run');
    }
    expect(suite.scenarios[0]?.stale).toEqual([{ tableId: 't_region', reason: 'out_of_range' }]);
  });
});

describe('an override-kept default is not evidence on either path', () => {
  /** Fields for a default writer and the companion that records a user override. */
  const FIELDS: readonly Record<string, unknown>[] = [
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_label', primitive: 'string', control: 'text' },
    { fieldId: 'f_label_override', primitive: 'string', control: 'text' },
  ];

  /** One default writer, with the embedded vectors under test. */
  function defaultDocument(testCases: readonly Record<string, unknown>[]): Record<string, unknown> {
    return {
      schemaId: 'demo_override',
      schemaVersion: 1,
      exprVersion: 1,
      fields: FIELDS,
      rules: [
        {
          ruleId: 'd_label',
          kind: 'defaultCompute',
          scope: 'field',
          fieldId: 'f_label',
          overrideFieldId: 'f_label_override',
          evaluateOn: 'client',
          expr: 'if(present(f_name), "named", "unnamed")',
          ...(testCases.length === 0 ? {} : { testCases }),
        },
      ],
    };
  }

  /** A record whose stored default value an override kept. */
  const KEPT = { f_name: 'Ada', f_label: 'kept', f_label_override: 'mine' };

  it('earns no firing credit from a vector that agrees with the retained value', () => {
    const verification = verifyPublishReadiness(
      compiled(defaultDocument([{ caseId: 'c_kept', values: KEPT, expected: 'kept' }])),
    );
    // The vector holds — the observed value is the record's — but the record supplied it, so the
    // case proves nothing the writer did.
    expect(verification.vectors).toEqual([
      {
        ruleId: 'd_label',
        path: '$.rules[0].testCases',
        position: 1,
        caseId: 'c_kept',
        environment: { tier: 'server' },
        verdict: { ok: true, credit: { coverageEligible: false, refusal: 'override' } },
      },
    ]);
    expect(verification.coverage).toEqual([
      { ruleId: 'd_label', kind: 'defaultCompute', attempts: 1, firing: false, nonFiring: false },
    ]);
    expect(verification.observedOnly).toEqual([
      { target: { kind: 'rule', ruleId: 'd_label' }, refusal: 'override' },
    ]);
    // A writer's non-firing case is `UNKNOWN`, and the retained value proves neither branch.
    expect(kinds(verification)).toEqual(['no_firing', 'no_non_firing']);
  });

  it('states the same refusal the suite path states', () => {
    const suiteRun = verifyPublishReadiness(compiled(defaultDocument([])), {
      suites: [
        suiteOf(
          [
            {
              scenarioId: 's_kept',
              given: { values: KEPT },
              expect: { computed: { f_label: 'kept' } },
            },
          ],
          { accessOverlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] } },
        ),
      ],
    });
    // Both entries refuse the same case for the same reason and neither proves a branch. The
    // `computed` target names the field its one writer owns, so its attempt is counted against
    // that writer exactly as the vector path counts it.
    expect(suiteRun.coverage).toEqual([
      { ruleId: 'd_label', kind: 'defaultCompute', attempts: 1, firing: false, nonFiring: false },
    ]);
    // The same refusal the vector path states, beside the hint that no assertion named the rule
    // itself: the computed fact was asserted and refused, so the rule's branch is still unproven.
    expect(suiteRun.observedOnly).toEqual([
      { target: { kind: 'computed', fieldId: 'f_label' }, refusal: 'override' },
      { target: { kind: 'rule', ruleId: 'd_label' }, refusal: 'unasserted' },
    ]);
    expect(suiteRun.ready).toBe(false);
    expect(kinds(suiteRun)).toEqual(['no_firing', 'no_non_firing']);
  });

  it('credits the writer when no override kept the stored value', () => {
    // The refusal is the overlay entry, not the shape of the case: without one the writer's value
    // is the rule's and the vector proves the firing branch.
    const verification = verifyPublishReadiness(
      compiled(
        defaultDocument([{ caseId: 'c_produced', values: { f_name: 'Ada' }, expected: 'named' }]),
      ),
    );
    expect(verification.vectors).toEqual([
      {
        ruleId: 'd_label',
        path: '$.rules[0].testCases',
        position: 1,
        caseId: 'c_produced',
        environment: { tier: 'server' },
        verdict: { ok: true, credit: { coverageEligible: true, fired: true } },
      },
    ]);
    expect(verification.observedOnly).toEqual([]);
  });
});

describe('the repaired fixture and the composing arms are pinned here', () => {
  it('executes every fixture vector without a failed or unreadable case', () => {
    // The fixture's vectors were proved only by `browser-pack.test.ts`, which asserts
    // `ready === false` — a claim already true before any repair. Here every embedded case is
    // read as the verdict it produces, so an impossible vector fails this test.
    const verification = verifyPublishReadiness(compiledScenarioSchema(), { datasets: TABLES });
    expect(verification.vectors.filter((vector) => !vector.verdict.ok)).toEqual([]);
    expect(kinds(verification)).not.toContain('failed_vector');
    expect(kinds(verification)).not.toContain('unreadable_expectation');
    const byCase = new Map(verification.vectors.map((vector) => [vector.caseId, vector.verdict]));
    // A literal-true requirement states the branch it takes, a literal-false enablement the one
    // it takes, and the server check reads the age its cases state.
    expect(byCase.get('c_unnamed')).toEqual({
      ok: true,
      credit: { coverageEligible: true, fired: true },
    });
    expect(byCase.get('c_locked')).toEqual({
      ok: true,
      credit: { coverageEligible: true, fired: false },
    });
    expect(byCase.get('c_adult')).toEqual({
      ok: true,
      credit: { coverageEligible: true, fired: false },
    });
    expect(byCase.get('c_child')).toEqual({
      ok: true,
      credit: { coverageEligible: true, fired: true },
    });
    // The fixture still has rules no vector covers; the point is that nothing it states fails.
    expect(verification.ready).toBe(false);
  });

  it('does not relax the branch requirement for a literal-true gate', () => {
    // A gate's outcome folds its items rather than its own expression, so a `true` gate still
    // needs both branches: one PASS vector proves only the non-firing one.
    const document: Record<string, unknown> = {
      schemaId: 'demo_literal_gate',
      schemaVersion: 1,
      exprVersion: 1,
      primaryGateId: 'r_gate',
      fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
      messages: {
        'gate.close': { en: 'Close-out.' },
        'gate.item.name': { en: 'A name must be chosen.' },
      },
      rules: [
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          messageKey: 'gate.close',
          expr: 'true',
          gate: {
            hard: false,
            items: [{ itemId: 'g_name', expr: 'present(f_name)', messageKey: 'gate.item.name' }],
          },
          testCases: [{ caseId: 'c_open', values: { f_name: 'Ada' }, expected: 'PASS' }],
        },
      ],
    };
    const verification = verifyPublishReadiness(compiled(document));
    expect(verification.coverage).toEqual([
      { ruleId: 'r_gate', kind: 'gate', attempts: 1, firing: false, nonFiring: true },
    ]);
    expect(verification.ready).toBe(false);
    expect(kinds(verification)).toEqual(['no_firing']);
  });

  it('counts duplicate case ids as the two cases they are', () => {
    // A case id names a case for a human; two vectors that share one are still two executions.
    // Collapsing them would let a duplicated pass stand in for the branch it never stated.
    const document = suiteOnlyDocument();
    const rules = document['rules'] as Record<string, unknown>[];
    const first = rules[0];
    if (first === undefined) throw new Error('the fixture lost its rule');
    first['testCases'] = [
      { caseId: 'c_same', values: { f_age: 20 }, expected: 'PASS' },
      { caseId: 'c_same', values: { f_age: 20 }, expected: 'PASS' },
    ];
    const verification = verifyPublishReadiness(compiled(document));
    expect(verification.vectors.map((vector) => vector.position)).toEqual([1, 2]);
    expect(verification.coverage[0]).toEqual({
      ruleId: 'r_age',
      kind: 'validate',
      attempts: 2,
      firing: false,
      nonFiring: true,
    });
    expect(kinds(verification)).toEqual(['no_firing', 'no_evidence']);
  });
});

describe('a report names the evidence it rests on', () => {
  it('gives three different suites three evidence hashes', () => {
    const schema = compiled(suiteOnlyDocument());
    const hashes = [
      verifyPublishReadiness(schema, {
        suites: [suiteOf([ruleScenario('s_adult', 'r_age', { f_age: 20 }, 'PASS')])],
      }),
      verifyPublishReadiness(schema, {
        suites: [suiteOf([ruleScenario('s_minor', 'r_age', { f_age: 10 }, 'FAIL')])],
      }),
      verifyPublishReadiness(schema, {
        suites: [suiteOf([ruleScenario('s_named', 'r_name', { f_name: 'Ada' }, 'PASS')])],
      }),
    ].map((verification) => verification.evidenceHash);
    // Before the digest, `behaviorHash` excluded `testCases` and the report carried no suite
    // identity, so these three runs stored byte-identical bytes.
    expect(new Set(hashes).size).toBe(3);
  });

  it('is stable for one run and carried into the stored report', () => {
    const schema = compiled(suiteOnlyDocument());
    const suite = suiteOf([ruleScenario('s_adult', 'r_age', { f_age: 20 }, 'PASS')]);
    const first = verifyPublishReadiness(schema, { suites: [suite] });
    const second = verifyPublishReadiness(schema, { suites: [suite] });
    expect(first.evidenceHash).toBe(second.evidenceHash);
    expect(first.evidenceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(publishReport(first).evidenceHash).toBe(first.evidenceHash);
    expect(publishReport(first).behaviorHash).toBe(first.behaviorHash);
  });

  it('commits each scenario’s effective environment and moves with it', () => {
    const schema = compiled(suiteOnlyDocument());
    const withEnvironment = (given: Record<string, unknown>): ScenarioSuiteDocument =>
      suiteOf([
        {
          scenarioId: 's_one',
          given: { values: { f_age: 20 }, ...given },
          expect: { rules: [{ ruleId: 'r_age', outcome: 'PASS' }] },
        },
      ]);

    const baseline = verifyPublishReadiness(schema, { suites: [withEnvironment({})] });
    const again = verifyPublishReadiness(schema, { suites: [withEnvironment({})] });
    expect(again.evidenceHash).toBe(baseline.evidenceHash);

    const date = verifyPublishReadiness(schema, {
      suites: [withEnvironment({ recordDate: '2026-04-01' })],
    });
    const tier = verifyPublishReadiness(schema, {
      suites: [withEnvironment({ tier: 'client' })],
    });
    const capabilities = verifyPublishReadiness(schema, {
      suites: [withEnvironment({ capabilities: ['audit'] })],
    });
    // A scenario that overrode the baseline is a different decision even when every verdict
    // reads the same, so the evidence identity names the environment it actually used.
    expect(
      new Set([
        baseline.evidenceHash,
        date.evidenceHash,
        tier.evidenceHash,
        capabilities.evidenceHash,
      ]).size,
    ).toBe(4);

    const suite = date.suites[0];
    if (suite === undefined || suite.status === 'invalid') throw new Error('the suite did not run');
    expect(suite.environment).toEqual({ tier: 'server' });
    expect(suite.scenarios[0]?.environment).toEqual({
      tier: 'server',
      recordDate: '2026-04-01',
    });

    // A stored report hands its baseline to a replay, and the per-scenario environment is
    // re-derived from the suite the replay runs.
    const stored = publishReport(date);
    const replay = verifyPublishReadiness(schema, {
      suites: [withEnvironment({ recordDate: '2026-04-01' })],
      environment: stored.environment,
    });
    expect(replay.evidenceHash).toBe(stored.evidenceHash);
    expect(publishReport(replay)).toEqual(stored);
  });

  it('changes when the same suite is judged against another table pin', () => {
    const table: LookupTableDocument = {
      tableId: 't_region',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['AU', 'NZ'],
    };
    const dataset = compileDataset({ format: 'json', text: JSON.stringify(table) });
    if (!dataset.ok) throw new Error(JSON.stringify(dataset.diagnostics));
    const document = pinnedDocument();
    const schema = compiled(document, { datasets: [dataset.dataset.declaration] });
    const suite = suiteOf([ruleScenario('s_adult', 'r_age', { f_age: 20 }, 'PASS')]);
    const resolved = verifyPublishReadiness(schema, { datasets: [table], suites: [suite] });
    const unresolved = verifyPublishReadiness(schema, { suites: [suite] });
    // One run bound its evidence to a table digest and the other could not state one; the digests
    // differ, so a gate comparing stored evidence sees the difference.
    expect(resolved.evidenceHash).not.toBe(unresolved.evidenceHash);
    expect(resolved.datasetHashes).not.toEqual(unresolved.datasetHashes);
  });
});

describe('every closed vocabulary is read whole', () => {
  function parsed(expect: unknown): boolean {
    return parseScenarioSuite(
      JSON.stringify({
        suiteVersion: 1,
        scenarios: [{ scenarioId: 's', given: { values: {} }, expect }],
      }),
    ).ok;
  }

  it.each(['PASS', 'FAIL', 'UNKNOWN', 'DEFERRED'])('reads `%s` as a gate status', (status) => {
    expect(parsed({ gates: { r_gate: { status } } })).toBe(true);
  });

  it.each(['OPEN', 'BLOCKED', 'DEFERRED', 'OVERRIDDEN', 'INACTIVE'])(
    'reads `%s` as a gate outcome',
    (outcome) => {
      expect(parsed({ gates: { r_gate: { outcome } } })).toBe(true);
    },
  );

  it.each(['SCREEN_PASS', 'SCREEN_FAIL', 'SCREEN_REFER', 'UNKNOWN', 'DEFERRED'])(
    'reads `%s` as a screen outcome',
    (outcome) => {
      expect(parsed({ screens: { r_screen: { outcome } } })).toBe(true);
    },
  );
});

describe('the entry states the vocabularies a publisher acts on', () => {
  it('exports the declared, refusal and gap kinds, including the device-artifact refusal', () => {
    // A consumer branches on these names, so the package entry must state them: a declared gap
    // kind is narrower than an executed one, a branch refusal now says `undecided` in the same
    // word a suite assertion uses, and a device artifact is a gap kind of its own.
    const declaredKinds: readonly DeclaredGapKind[] = [
      'no_evidence',
      'no_firing',
      'no_non_firing',
      'unreadable_expectation',
    ];
    const gap: DeclaredGap = { kind: 'no_firing', path: '$.rules[0].testCases', detail: 'x' };
    const refusal: BranchRefusal = 'undecided';
    const device: PublishGapKind = 'client_artifact';
    expect(declaredKinds).toContain(gap.kind);
    expect(refusal).toBe('undecided');
    expect(device).toBe('client_artifact');
  });
});

describe('a report commits the environment it judged', () => {
  /** A check that is ready from its own vectors, so the environment is the only variable. */
  function readyDocument(): Record<string, unknown> {
    return {
      schemaId: 'demo_environment',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_age', primitive: 'integer', control: 'integer' }],
      messages: { 'validate.age': { en: 'An adult is required.' } },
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
            { caseId: 'c_adult', values: { f_age: 20 }, expected: 'PASS' },
            { caseId: 'c_minor', values: { f_age: 10 }, expected: 'FAIL' },
          ],
        },
      ],
    };
  }

  /** One parsed suite whose scenario asserts a rule outcome. */
  function outcomeSuite(recordDate: string, outcome: 'PASS' | 'FAIL'): ScenarioSuiteDocument {
    return suiteOf([ruleScenario('s_one', 'r_age', { f_age: 20 }, outcome)], { recordDate });
  }

  it('moves environmentHash and evidenceHash for an unread record date, and stays ready', () => {
    const schema = compiled(readyDocument());
    const first = verifyPublishReadiness(schema, {
      environment: { recordDate: '2026-01-01' },
    });
    const second = verifyPublishReadiness(schema, {
      environment: { recordDate: '2026-02-01' },
    });
    // No rule or table read the date, so the evidence is the same and the verdict is still ready.
    expect(first.ready && second.ready).toBe(true);
    expect(first.environment).toEqual({ tier: 'server', recordDate: '2026-01-01' });
    expect(second.environment).toEqual({ tier: 'server', recordDate: '2026-02-01' });
    expect(first.environmentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.environmentHash).not.toBe(second.environmentHash);
    expect(first.evidenceHash).not.toBe(second.evidenceHash);
  });

  it('keeps one environment for identical declarations, however capabilities are spelled', () => {
    const schema = compiled(readyDocument());
    const first = verifyPublishReadiness(schema, {
      environment: {
        tier: 'server',
        recordDate: '2026-01-01',
        capabilities: ['z_cap', 'a_cap'],
      },
    });
    const second = verifyPublishReadiness(schema, {
      environment: { recordDate: '2026-01-01', capabilities: ['a_cap', 'z_cap', 'a_cap'] },
    });
    // A capability list is a set: order and duplicates are not decisions, so both commit one
    // environment in one spelling.
    expect(first.environment).toEqual({
      tier: 'server',
      recordDate: '2026-01-01',
      capabilities: ['a_cap', 'z_cap'],
    });
    expect(second.environment).toEqual(first.environment);
    expect(second.environmentHash).toBe(first.environmentHash);
    expect(second.evidenceHash).toBe(first.evidenceHash);
  });

  it('takes the environment from a suite default when the caller declares none', () => {
    const verification = verifyPublishReadiness(compiled(readyDocument()), {
      suites: [outcomeSuite('2026-03-01', 'PASS')],
    });
    expect(verification.environment).toEqual({ tier: 'server', recordDate: '2026-03-01' });
  });

  it('refuses two suites that declare different environments', () => {
    const schema = compiled(readyDocument());
    const verification = verifyPublishReadiness(schema, {
      suites: [outcomeSuite('2026-01-01', 'PASS'), outcomeSuite('2026-02-01', 'PASS')],
    });
    expect(verification.ready).toBe(false);
    expect(verification.ready ? [] : verification.gaps).toEqual([
      {
        kind: 'conflicting_environment',
        path: '$.environment',
        detail: expect.stringContaining('record date'),
      },
    ]);
    // Nothing ran, and the report states the baseline the caller asked for (none here).
    expect(verification.environment).toEqual({ tier: 'server' });
    expect(verification.vectors).toEqual([]);
    expect(verification.suites).toEqual([]);
    expect(verification.coverage.every((entry) => entry.attempts === 0)).toBe(true);
  });

  it('refuses a suite that contradicts the caller’s environment', () => {
    const verification = verifyPublishReadiness(compiled(readyDocument()), {
      environment: { tier: 'client' },
      suites: [outcomeSuite('2026-01-01', 'PASS')],
    });
    expect(verification.ready).toBe(false);
    expect(verification.ready ? [] : verification.gaps.map((gap) => gap.kind)).toEqual([
      'conflicting_environment',
    ]);
    if (verification.ready) return;
    expect(verification.gaps[0]?.detail).toContain('tier');
  });

  it('re-derives the verdict from a stored report and its environment', () => {
    const schema = compiled(readyDocument());
    const suite = outcomeSuite('2026-01-01', 'PASS');
    const first = verifyPublishReadiness(schema, {
      suites: [suite],
      environment: { capabilities: ['audit'] },
    });
    const stored = publishReport(first);
    expect(stored.environment).toEqual({
      tier: 'server',
      recordDate: '2026-01-01',
      capabilities: ['audit'],
    });
    const replay = verifyPublishReadiness(schema, {
      suites: [suite],
      environment: stored.environment,
    });
    expect(replay.ready).toBe(stored.ready);
    expect(replay.evidenceHash).toBe(stored.evidenceHash);
    expect(publishReport(replay)).toEqual(stored);
  });

  it('detects a forged or stale environment beside a stored digest', () => {
    const suite = outcomeSuite('2026-01-01', 'PASS');
    const schema = compiled(readyDocument());
    const stored = publishReport(
      verifyPublishReadiness(schema, {
        suites: [suite],
        environment: { recordDate: '2026-01-01' },
      }),
    );
    // The digest is the canonical hash of the environment the report states.
    expect(canonicalHash(stored.environment)).toBe(stored.environmentHash);
    const forged = { ...stored.environment, recordDate: '2025-12-31' };
    expect(canonicalHash(forged)).not.toBe(stored.environmentHash);
    // A replay under the forged environment reports the environment it actually judged, so its
    // digests are the forged ones rather than the stored ones.
    const replay = verifyPublishReadiness(schema, { suites: [suite], environment: forged });
    expect(replay.environmentHash).toBe(canonicalHash(forged));
    expect(replay.environmentHash).not.toBe(stored.environmentHash);
    expect(replay.evidenceHash).not.toBe(stored.evidenceHash);
  });

  it('executes a suite under the caller’s environment where the suite states none', () => {
    // The suite names no record date, so the run's declaration is what the scenario evaluates
    // under: the reserved root decides PASS rather than UNKNOWN.
    const document: Record<string, unknown> = {
      schemaId: 'demo_environment_suite',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_x', primitive: 'string', control: 'text' }],
      messages: { 'validate.env': { en: 'The date must match.' } },
      rules: [
        {
          ruleId: 'r_env',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_x',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.env',
          expr: 'context.record_date == date "2026-01-01"',
        },
      ],
    };
    const suite = suiteOf([
      {
        scenarioId: 's_env',
        given: { values: { f_x: 'a' } },
        expect: { rules: [{ ruleId: 'r_env', outcome: 'PASS' }] },
      },
    ]);
    const matching = verifyPublishReadiness(compiled(document), {
      suites: [suite],
      environment: { recordDate: '2026-01-01' },
    });
    expect(matching.suites[0]?.status).toBe('passed');
    const absent = verifyPublishReadiness(compiled(document), { suites: [suite] });
    expect(absent.suites[0]?.status).toBe('failed');
  });

  it('judges the declared record date rather than only labelling it', () => {
    // The rule's outcome is the reserved root, so a matching declared date decides PASS and no
    // declared date decides UNKNOWN: the commitment is the environment the run executed under.
    const document: Record<string, unknown> = {
      schemaId: 'demo_environment_judged',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_x', primitive: 'string', control: 'text' }],
      messages: { 'validate.env': { en: 'The date must match.' } },
      rules: [
        {
          ruleId: 'r_env',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_x',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.env',
          expr: 'context.record_date == date "2026-01-01"',
          testCases: [{ caseId: 'c_env', values: { f_x: 'a' }, expected: 'PASS' }],
        },
      ],
    };
    const schema = compiled(document);
    const matching = verifyPublishReadiness(schema, {
      environment: { recordDate: '2026-01-01' },
    });
    expect(matching.vectors[0]?.verdict).toEqual({
      ok: true,
      credit: { coverageEligible: true, fired: false },
    });
    const absent = verifyPublishReadiness(schema);
    expect(absent.vectors[0]?.verdict).toMatchObject({
      ok: false,
      kind: 'failed_vector',
      detail: 'expected PASS, observed UNKNOWN',
    });
    expect(absent.environment).toEqual({ tier: 'server' });
  });
});

describe('PublishReport and PublishVerification datasetHashes narrowing', () => {
  it('narrows ready: true datasetHashes to BoundDatasetPin at compile time while keeping ScenarioSuiteReport un-narrowed', () => {
    expectTypeOf<BoundDatasetPin>().toEqualTypeOf<RuntimeBoundDatasetPin>();
    expectTypeOf<Extract<PublishReport, { readonly ready: true }>['datasetHashes']>().toEqualTypeOf<
      readonly BoundDatasetPin[]
    >();
    expectTypeOf<
      Extract<PublishVerification, { readonly ready: true }>['datasetHashes']
    >().toEqualTypeOf<readonly BoundDatasetPin[]>();
    expectTypeOf<
      Extract<PublishReport, { readonly ready: false }>['datasetHashes']
    >().toEqualTypeOf<readonly ResolvedDatasetPin[]>();
    expectTypeOf<
      Extract<ScenarioSuiteReport, { readonly status: 'passed' | 'failed' }>['datasetHashes']
    >().toEqualTypeOf<readonly ResolvedDatasetPin[]>();
  });

  it('exposes BoundDatasetPin fields cast-free on ready: true and preserves misses on ready: false', () => {
    const table: LookupTableDocument = {
      tableId: 't_region',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['AU', 'NZ'],
    };
    const dataset = compileDataset({ format: 'json', text: JSON.stringify(table) });
    if (!dataset.ok) throw new Error(JSON.stringify(dataset.diagnostics));
    const document: Record<string, unknown> = {
      schemaId: 'demo_pin_narrowing',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_region', primitive: 'string', control: 'text' }],
      datasets: [{ tableId: 't_region', tableVersion: 1 }],
      messages: { 'validate.region': { en: 'Unsupported region.' } },
      rules: [
        {
          ruleId: 'r_region',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_region',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.region',
          expr: 'in_set(t_region, f_region)',
        },
      ],
    };
    const schema = compiled(document, { datasets: [dataset.dataset.declaration] });
    const suite = suiteOf([
      ruleScenario('s_au', 'r_region', { f_region: 'AU' }, 'PASS', ['t_region']),
      ruleScenario('s_us', 'r_region', { f_region: 'US' }, 'FAIL', ['t_region']),
    ]);
    const ready = verifyPublishReadiness(schema, { suites: [suite], datasets: [table] });
    expect(ready.ready).toBe(true);
    if (!ready.ready) return;
    // Narrowed to `readonly BoundDatasetPin[]` without any cast.
    const hashes: readonly BoundDatasetPin[] = ready.datasetHashes;
    expect(hashes).toHaveLength(1);
    expect(hashes[0]?.tableSha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(hashes[0]?.tableVersion).toBe(1);

    const report = publishReport(ready);
    expect(report.ready).toBe(true);
    if (!report.ready) return;
    const reportHashes: readonly BoundDatasetPin[] = report.datasetHashes;
    expect(reportHashes).toEqual(hashes);

    const missing = verifyPublishReadiness(schema, { suites: [suite], datasets: [] });
    expect(missing.ready).toBe(false);
    if (missing.ready) return;
    expect(missing.datasetHashes).toEqual([{ tableId: 't_region', reason: 'missing_table' }]);
    const missingReport = publishReport(missing);
    expect(missingReport.ready).toBe(false);
    if (missingReport.ready) return;
    expect(missingReport.datasetHashes).toEqual([{ tableId: 't_region', reason: 'missing_table' }]);
  });
});

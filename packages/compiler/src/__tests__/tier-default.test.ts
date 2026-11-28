import { describe, expect, it } from 'vitest';
import {
  captureScenario,
  compile,
  parseScenarioCsv,
  parseScenarioSuite,
  runScenarioSuite,
  verifyPublishReadiness,
} from '@azx-pbc/axiom-compiler';
import {
  DEFAULT_EVALUATION_TIER,
  DEFAULT_EVIDENCE_TIER,
  effectiveTier,
  evaluate,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { DeclaredEnvironment, ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';

/**
 * Every default path answers one of the two doors' defaults, never a local spelling.
 *
 * The local evaluation door is fail-closed (`client`): an omitted tier must not run a server
 * rule on a host that never claimed server authority. The evidence doors — compile, the suite
 * reader, the matrix reader, the capture, the suite runner and the publish verifier — execute
 * against an artifact's declared evidence, which is a server artifact unless its target says
 * otherwise (`RULES-3.1.2`). Both defaults are members of the one runtime vocabulary, so a
 * compiler or runtime site that spelled `'server'` or `'client'` again would be a second answer.
 */

/** A form with one client rule, enough for every default path to run. */
function document(): Record<string, unknown> {
  return {
    schemaId: 'demo_tier_default',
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
      },
    ],
  };
}

/** A form whose one rule is the server tier, so a device artifact must replace it with a stub. */
function serverRuleDocument(): Record<string, unknown> {
  const source = document();
  const rules = source['rules'] as Record<string, unknown>[];
  const [rule] = rules;
  if (rule === undefined) throw new Error('the fixture lost its rule');
  rule['evaluateOn'] = 'server';
  return source;
}

function compiled(source: Record<string, unknown> = document()): CompiledSchema {
  const result = compile(JSON.stringify(source));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

/** One parsed suite whose scenario asserts the fixture rule's outcome. */
function suiteOf(given: Record<string, unknown>): ScenarioSuiteDocument {
  const parsed = parseScenarioSuite(
    JSON.stringify({
      suiteVersion: 1,
      scenarios: [
        {
          scenarioId: 's_one',
          given,
          expect: { rules: [{ ruleId: 'r_age', outcome: 'PASS' }] },
        },
      ],
    }),
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  return parsed.suite;
}

describe('the two tier doors and their defaults', () => {
  it('reads an absent tier as the runtime model default, and an explicit value wins', () => {
    expect(DEFAULT_EVALUATION_TIER).toBe('client');
    expect(DEFAULT_EVIDENCE_TIER).toBe('server');
    expect(effectiveTier({})).toBe(DEFAULT_EVALUATION_TIER);
    expect(effectiveTier({ tier: 'client' })).toBe('client');
    expect(effectiveTier({ tier: 'server' })).toBe('server');
  });

  it('compiles for the default target and keeps a server rule; an explicit client stubs it', () => {
    const fallback = compiled(serverRuleDocument());
    expect(fallback.target).toBeUndefined();
    expect(fallback.rules?.[0]?.evaluateOn).toBe('server');

    const client = compile(JSON.stringify(serverRuleDocument()), { target: 'client' });
    if (!client.ok) throw new Error(JSON.stringify(client.diagnostics));
    expect(client.schema.target).toBe('client');
    expect(client.schema.rules?.[0]?.expr).toEqual({
      kind: 'literal',
      domain: 'boolean',
      value: true,
    });
  });

  it('starts a parsed scenario at the default tier, and an explicit given wins', () => {
    const fallback = suiteOf({ values: { f_age: 20 } });
    expect(fallback.scenarios[0]?.env.tier).toBe(DEFAULT_EVIDENCE_TIER);

    const client = suiteOf({ values: { f_age: 20 }, tier: 'client' });
    expect(client.scenarios[0]?.env.tier).toBe('client');
  });

  it('starts a parsed matrix at the default tier, and an explicit cell wins', () => {
    const schema = compiled();
    const fallback = parseScenarioCsv(
      'caseId,value.f_age,expect.rule.r_age\r\ns_one,20,outcome:PASS\r\n',
      schema,
    );
    if (!fallback.ok) throw new Error(JSON.stringify(fallback.diagnostics));
    expect(fallback.suite.scenarios[0]?.env.tier).toBe(DEFAULT_EVIDENCE_TIER);

    const client = parseScenarioCsv(
      'caseId,tier,value.f_age,expect.rule.r_age\r\ns_one,client,20,outcome:PASS\r\n',
      schema,
    );
    if (!client.ok) throw new Error(JSON.stringify(client.diagnostics));
    expect(client.suite.scenarios[0]?.env.tier).toBe('client');
  });

  it('captures under the default tier, and an explicit environment wins', () => {
    const schema = compiled();
    const input = { values: { f_age: 20 } };
    const options = {
      scenarioId: 's_capture',
      targets: [{ kind: 'rule' as const, ruleId: 'r_age' }],
    };

    const fallback = captureScenario(schema, input, {}, options);
    if (!fallback.ok) throw new Error(JSON.stringify(fallback.diagnostics));
    expect(fallback.suite.scenarios[0]?.env.tier).toBe(DEFAULT_EVIDENCE_TIER);

    const client = captureScenario(schema, input, { tier: 'client' }, options);
    if (!client.ok) throw new Error(JSON.stringify(client.diagnostics));
    expect(client.suite.scenarios[0]?.env.tier).toBe('client');
  });

  it('runs a suite from the default baseline, and a scenario override still wins', () => {
    const schema = compiled();

    const fallback = runScenarioSuite(schema, suiteOf({ values: { f_age: 20 } }));
    expect(fallback.status).toBe('passed');
    if (fallback.status === 'invalid') return;
    expect(fallback.environment.tier).toBe(DEFAULT_EVIDENCE_TIER);
    expect(fallback.scenarios[0]?.environment.tier).toBe(DEFAULT_EVIDENCE_TIER);

    const overridden = runScenarioSuite(schema, suiteOf({ values: { f_age: 20 }, tier: 'client' }));
    expect(overridden.status).toBe('passed');
    if (overridden.status === 'invalid') return;
    // The baseline is still the default; the scenario states the tier it actually used.
    expect(overridden.environment.tier).toBe(DEFAULT_EVIDENCE_TIER);
    expect(overridden.scenarios[0]?.environment.tier).toBe('client');
  });

  it('commits the default tier on a publish report', () => {
    const verification = verifyPublishReadiness(compiled());
    expect(verification.environment.tier).toBe(DEFAULT_EVIDENCE_TIER);
  });
});

describe('the local evaluation door fails closed', () => {
  /** A client artifact: the compiler replaced its server rule with a literal-true stub. */
  function clientArtifact(): CompiledSchema {
    const result = compile(JSON.stringify(serverRuleDocument()), { target: 'client' });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    return result.schema;
  }

  it('defers a server rule when no tier is stated, and never answers it PASS', () => {
    const artifact = clientArtifact();
    const report = evaluate(artifact, { values: { f_age: 20 } }, {});
    expect(report.rules[0]).toMatchObject({ ruleId: 'r_age', status: 'DEFERRED' });
    expect(report.status).toBe('DEFERRED');
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'DEFERRED_SERVER_CHECK' }),
    );
    // The client artifact holds a stub for the server check; answering it PASS would report a
    // check the host never ran. The fail-closed default is the security property.
    expect(report.rules[0]?.status).not.toBe('PASS');
  });

  it('refuses a client artifact when the host states the server tier', () => {
    const artifact = clientArtifact();
    // The device artifact holds a stub for every server rule, so a server verdict from it would
    // answer a check that never ran. The artifact states its target; the server host evaluates
    // the server artifact, whose rules travelled intact.
    expect(() => evaluate(artifact, { values: { f_age: 20 } }, { tier: 'server' })).toThrow(
      /client artifact cannot be evaluated at the server tier/,
    );
  });

  it('publishes under the evidence default, and its environment hash does not move', () => {
    const schema = compiled();
    const fallback = verifyPublishReadiness(schema);
    const explicit = verifyPublishReadiness(schema, { environment: { tier: 'server' } });
    expect(fallback.environment.tier).toBe(DEFAULT_EVIDENCE_TIER);
    expect(explicit.environment).toEqual(fallback.environment);
    expect(explicit.environmentHash).toBe(fallback.environmentHash);
  });
});

/**
 * A tier that is not one of the two is refused where it enters, not defaulted past.
 *
 * Every boundary below reads an untrusted string: a scenario document, a matrix cell and a
 * publish environment a JavaScript caller can construct. Each states the one refusal, so a
 * typo in a tier is a defect the run names rather than a decision taken at another tier.
 */
describe('an invalid tier is refused at every boundary', () => {
  it('refuses a scenario whose stated tier names no tier', () => {
    const parsed = parseScenarioSuite(
      JSON.stringify({
        suiteVersion: 1,
        scenarios: [
          {
            scenarioId: 's_one',
            given: { values: { f_age: 20 }, tier: 'device' },
            expect: { rules: [{ ruleId: 'r_age', outcome: 'PASS' }] },
          },
        ],
      }),
    );
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.diagnostics).toHaveLength(1);
    expect(parsed.diagnostics[0]?.code).toBe('SCENARIOS_INVALID');
    expect(parsed.diagnostics[0]?.path).toBe('$.scenarios[0].given.tier');
    expect(parsed.diagnostics[0]?.detail).toContain('tier must be "server" or "client"');
  });

  it('refuses a matrix tier cell that names no tier', () => {
    const refused = parseScenarioCsv(
      'caseId,tier,value.f_age,expect.rule.r_age\r\ns_one,device,20,outcome:PASS\r\n',
      compiled(),
    );
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.diagnostics).toHaveLength(1);
    expect(refused.diagnostics[0]?.detail).toBe('tier cells are `server` or `client`');
  });

  it('refuses a publish environment whose tier names no tier, before executing anything', () => {
    // The type does not reach a JavaScript caller; this is the shape one can hand the entry.
    const environment = { tier: 'device' } as unknown as DeclaredEnvironment;
    const verification = verifyPublishReadiness(compiled(), { environment });
    expect(verification.ready).toBe(false);
    expect(verification.vectors).toEqual([]);
    expect(verification.suites).toEqual([]);
    expect(verification.environment.tier).toBe(DEFAULT_EVIDENCE_TIER);
    if (verification.ready) return;
    expect(verification.gaps).toEqual([
      expect.objectContaining({
        kind: 'conflicting_environment',
        detail: '`device` is not a tier: a run judges at `server` or `client`',
      }),
    ]);
  });
});

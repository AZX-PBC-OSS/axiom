import { describe, expect, it } from 'vitest';
import {
  compile,
  parseScenarioSuite,
  runScenarioSuite,
  verifyPublishReadiness,
} from '@azx-pbc/axiom-compiler';
import type { ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import { AxiomError, artifactBehaviour } from '@azx-pbc/axiom-runtime';
import { artifactBehaviourDerivations } from '@azx-pbc/axiom-runtime/testing';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * How many times one artifact's behaviour identity is derived.
 *
 * `artifactBehaviour` hashes every rule and the artifact around them, and three callers state the
 * same identity for the same artifact: a compile (its declared evidence and the identity it is
 * bound to), a publish verification (its run, every suite report and the verdict), and a revision
 * diff (one identity per side). The counts below are the contract: a caller derives it once and
 * threads the value, so a second derivation is visible as a number rather than as a duration.
 */

/** A form with enough rules that a second derivation is measurable rather than plausible. */
function documentOf(): Record<string, unknown> {
  const fields = Array.from({ length: 8 }, (_unused, index) => ({
    fieldId: `f_${String(index)}`,
    primitive: 'integer',
    control: 'integer',
  }));
  const rules = fields.map((field, index) => ({
    ruleId: `r_${String(index)}`,
    kind: 'validate',
    scope: 'field',
    fieldId: field.fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: `validate.check_${String(index)}`,
    expr: `${String(field.fieldId)} >= 0`,
    testCases: [
      { caseId: `c_pass_${String(index)}`, values: { [field.fieldId]: 1 }, expected: 'PASS' },
      { caseId: `c_fail_${String(index)}`, values: { [field.fieldId]: -1 }, expected: 'FAIL' },
    ],
  }));
  return {
    schemaId: 'behaviour_count',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    messages: Object.fromEntries(
      fields.map((_field, index) => [
        `validate.check_${String(index)}`,
        { en: `Check ${String(index)}` },
      ]),
    ),
    rules,
  };
}

function compiledOf(document: Record<string, unknown>): CompiledSchema {
  const compiled = compile(JSON.stringify(document));
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled.schema;
}

/** One suite asserting a rule of the fixture form holds on one record. */
function suiteOf(index: number): ScenarioSuiteDocument {
  const parsed = parseScenarioSuite(
    JSON.stringify({
      suiteVersion: 1,
      scenarios: [
        {
          scenarioId: `s_${String(index)}`,
          given: { values: { [`f_${String(index)}`]: 1 } },
          expect: { rules: [{ ruleId: `r_${String(index)}`, outcome: 'PASS' }] },
        },
      ],
    }),
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  return parsed.suite;
}

describe('one compile derives one behaviour identity', () => {
  it('derives it once for the declared evidence and the hashes it states', () => {
    const document = documentOf();
    const before = artifactBehaviourDerivations();

    compiledOf(document);

    expect(artifactBehaviourDerivations() - before).toBe(1);
  });

  it('derives one identity per compile whatever notes annotate the rules', () => {
    const plain = documentOf();
    const annotated: Record<string, unknown> = {
      ...plain,
      rules: (plain['rules'] as readonly Record<string, unknown>[]).map((rule, index) => ({
        ...rule,
        note: `Why rule ${String(index)} exists, for the next engineer.`,
      })),
    };
    const before = artifactBehaviourDerivations();

    const withoutNote = compiledOf(plain);
    const withNote = compiledOf(annotated);

    // Two compiles, two derivations: a note adds no derivation of its own.
    expect(artifactBehaviourDerivations() - before).toBe(2);
    // ...and it changes nothing the identity covers.
    expect(artifactBehaviour(withNote).behaviorHash).toBe(
      artifactBehaviour(withoutNote).behaviorHash,
    );
  });

  it('derives none for a document the compile refuses before it has an artifact', () => {
    const document = { ...documentOf(), fields: [] };
    const before = artifactBehaviourDerivations();

    const refused = compile(JSON.stringify(document));

    expect(refused.ok).toBe(false);
    expect(artifactBehaviourDerivations() - before).toBe(0);
  });
});

describe('one verification derives one behaviour identity, however many suites it runs', () => {
  it('threads the identity through the run, both suite reports and the verdict', () => {
    const schema = compiledOf(documentOf());
    const before = artifactBehaviourDerivations();

    const verification = verifyPublishReadiness(schema, { suites: [suiteOf(0), suiteOf(1)] });

    // Two suites, one run report each and one fold: re-deriving per suite would count three.
    expect(artifactBehaviourDerivations() - before).toBe(1);
    expect(verification.suites).toHaveLength(2);
    for (const suite of verification.suites) {
      expect(suite.status === 'invalid' ? undefined : suite.behaviorHash).toBe(
        verification.behaviorHash,
      );
    }
  });

  it('derives the identity for a suite run on its own, which has no caller to thread it', () => {
    const schema = compiledOf(documentOf());
    const before = artifactBehaviourDerivations();

    const report = runScenarioSuite(schema, suiteOf(0));

    expect(artifactBehaviourDerivations() - before).toBe(1);
    // The standalone run states the one identity, derived from the artifact it judged.
    const behaviour = artifactBehaviour(schema);
    expect(report.status === 'invalid' ? undefined : report.behaviorHash).toBe(
      behaviour.behaviorHash,
    );
  });

  it('keeps a precomputed identity immutable while it is threaded', () => {
    const behaviour = artifactBehaviour(compiledOf(documentOf()));
    const rule = behaviour.rules[0];
    if (rule === undefined) throw new Error('the fixture has no rule identity');

    // Provenance answers which artifact produced the value; freezing answers whether the value is
    // still the identity that artifact produced. Both halves are needed when a caller holds it.
    expect(() => {
      (behaviour as unknown as { behaviorHash: string }).behaviorHash = 'edited';
    }).toThrow(TypeError);
    expect(() => {
      (rule as unknown as { ruleHash: string }).ruleHash = 'edited';
    }).toThrow(TypeError);
  });

  it('refuses a precomputed identity that belongs to another artifact', () => {
    const schema = compiledOf(documentOf());
    const other = compiledOf({ ...documentOf(), schemaVersion: 2 });
    const foreign = artifactBehaviour(other);

    // The report's hash is its binding to the artifact the assertions ran against. Accepting the
    // other edition's identity would produce a plausible report bound to something never run.
    expect(() => runScenarioSuite(schema, suiteOf(0), { behaviour: foreign })).toThrow(AxiomError);
  });
});

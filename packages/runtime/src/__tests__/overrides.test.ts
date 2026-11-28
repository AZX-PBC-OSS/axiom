import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  applyApprovedOverrides,
  evaluate,
  evaluateGate,
  gateInputHash,
  sealReport,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
  GateOverride,
} from '@azx-pbc/axiom-runtime';

/**
 * `applyApprovedOverrides`, the replay helper a host calls after its own approval step.
 *
 * The helper used to mark the gate id it was handed `PASS` from the id alone, so an empty
 * `accepted` list, or one naming another gate, approved a gate with nothing. These cases pin the
 * new contract: the helper weighs the three facts a report can state about an accepted record —
 * the gate it names, the gate rule's `ruleHash` and the report's `behaviorHash` — applies only
 * the records that survive, and refuses the whole call (typed `AxiomError`, report unchanged)
 * when none does. `inputHash` is the record's values, which the report deliberately does not
 * carry; `evaluateGate` is the door that weighs it, and the case below states that boundary.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const path = (name: string): ExprNode => ({ kind: 'path', path: name });

const GATE: CompiledRule = {
  ruleId: 'r_gate',
  kind: 'gate',
  scope: 'record',
  evaluateOn: 'client',
  severity: 'block',
  messageKey: 'gate.blocked',
  expr: TRUE,
  gate: {
    hard: false,
    items: [{ itemId: 'g_flag', expr: path('f_flag'), messageKey: 'gate.flag' }],
  },
};

const CHECK: CompiledRule = {
  ruleId: 'r_check',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_flag',
  severity: 'warn',
  evaluateOn: 'client',
  messageKey: 'validate.check',
  expr: path('f_flag'),
};

const COMPILED: CompiledSchema = {
  schemaId: 'override_replay_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  primaryGateId: 'r_gate',
  fields: [{ fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' }],
  rules: [CHECK, GATE],
};

const BLOCKED: EvaluationInput = { values: { f_flag: false } };

/** A well-formed approval of the blocked record, minted against the report it would satisfy. */
function approval(overrides: Partial<GateOverride> = {}): GateOverride {
  const report = evaluate(COMPILED, BLOCKED, {});
  const gateResult = report.rules.find((result) => result.ruleId === 'r_gate');
  return {
    gateId: 'r_gate',
    actor: 'operator_17',
    reasonCode: 'REVIEW_APPROVAL',
    inputHash: gateInputHash(COMPILED, BLOCKED, {}, report, 'r_gate'),
    ruleHash: gateResult?.ruleHash ?? '',
    behaviorHash: report.behaviorHash,
    ...overrides,
  };
}

function blockedReport() {
  const report = evaluate(COMPILED, BLOCKED, {});
  expect(report.status).toBe('FAIL');
  expect(report.gates?.['r_gate']).not.toHaveProperty('overrides');
  return report;
}

describe('applyApprovedOverrides only applies an approval that names the gate', () => {
  it('refuses an empty accepted list instead of approving the gate with nothing', () => {
    const report = blockedReport();
    expect(() => applyApprovedOverrides(report, 'r_gate', [], [])).toThrow(AxiomError);
    // The report the caller still holds is exactly the one the evaluation sealed: no status,
    // gate entry or diagnostic moved.
    expect(report.status).toBe('FAIL');
    expect(report.rules.find((result) => result.ruleId === 'r_gate')?.status).toBe('FAIL');
    expect(report.gates?.['r_gate']).not.toHaveProperty('overrides');
  });

  it('refuses an accepted list whose records name another gate', () => {
    const report = blockedReport();
    const foreign = approval({ gateId: 'r_other' });
    expect(() => applyApprovedOverrides(report, 'r_gate', [foreign], [])).toThrow(AxiomError);
    expect(report.status).toBe('FAIL');
    expect(report.gates?.['r_gate']).not.toHaveProperty('overrides');
  });

  it('refuses a gate id the report does not carry, gate or not', () => {
    const report = blockedReport();
    expect(() => applyApprovedOverrides(report, 'r_absent', [approval()], [])).toThrow(
      /carries no gate r_absent/,
    );
    // A rule that is not a gate has no gate section, so an approval naming it cannot rewrite it.
    expect(() =>
      applyApprovedOverrides(report, 'r_check', [approval({ gateId: 'r_check' })], []),
    ).toThrow(/carries no gate r_check/);
  });

  it.each<{ readonly name: string; readonly patch: Partial<GateOverride> }>([
    { name: 'rule hash', patch: { ruleHash: 'b'.repeat(64) } },
    { name: 'behaviour hash', patch: { behaviorHash: 'c'.repeat(64) } },
  ])('refuses a record whose $name is stale for this report', ({ patch }) => {
    const report = blockedReport();
    const stale = approval(patch);
    expect(() => applyApprovedOverrides(report, 'r_gate', [stale], [])).toThrow(
      /no accepted override approves gate r_gate/,
    );
    expect(report.status).toBe('FAIL');
  });

  it('cannot weigh inputHash, and evaluateGate is the door that does', () => {
    // `inputHash` is the record's own values and projection; a report does not carry the record
    // it was decided from, so a replay of a report can only weigh the two hashes the report
    // states. The authority that holds the record refuses a stale one, which is why a host with
    // an unvetted record calls that door and not this helper.
    const stale: GateOverride = { ...approval(), inputHash: 'a'.repeat(64) };
    const door = evaluateGate(COMPILED, BLOCKED, {}, [stale]);
    expect(door.overrides.accepted).toEqual([]);
    expect(door.overrides.refused).toEqual([{ override: stale, reason: 'stale' }]);
    expect(door.hasGate && door.outcome).toBe('BLOCKED');
  });
});

describe('applyApprovedOverrides applies a valid approval exactly as before', () => {
  it('records the approval, turns the gate pass and seals the same report as the gate door', () => {
    const report = blockedReport();
    const valid = approval();
    const applied = applyApprovedOverrides(report, 'r_gate', [valid], []);

    expect(applied.status).toBe('PASS');
    expect(applied.rules.find((result) => result.ruleId === 'r_gate')?.status).toBe('PASS');
    expect(applied.gates?.['r_gate']?.overrides).toEqual([valid]);
    // The item keeps the status it earned, so the record still states what failed.
    expect(applied.gates?.['r_gate']).toHaveProperty('items');

    // The authority that weighed all three hashes and the hard-gate declaration reaches the same
    // bytes, so the replay helper is not a weaker rewrite.
    const door = evaluateGate(COMPILED, BLOCKED, {}, [valid]);
    if (!door.hasGate) throw new Error('the fixture declares a primary gate');
    expect(door.outcome).toBe('OVERRIDDEN');
    expect(applied.reportHash).toBe(door.report.reportHash);
  });

  it('applies the records that match and drops the ones that do not', () => {
    const report = blockedReport();
    const valid = approval();
    const foreign = approval({ gateId: 'r_other' });
    const stale = approval({ ruleHash: 'd'.repeat(64) });
    const applied = applyApprovedOverrides(report, 'r_gate', [foreign, stale, valid], []);
    expect(applied.gates?.['r_gate']?.overrides).toEqual([valid]);
  });
});

/**
 * A layered artifact, `[EVOL-4.1.4]`.
 *
 * The composition is the report's record of which base edition and overlays produced it, and
 * `reportHash` is what makes that record evidence. The batch applier changes the verdict, the
 * rule results and the gate entries; everything else the evaluation stated — the composition
 * above all — must survive the re-seal unchanged.
 */
const COMPOSED: CompiledSchema = {
  ...COMPILED,
  schemaId: 'override_replay_composed_fixture',
  composition: {
    baseVersion: 1,
    overlays: [{ overlayId: 'tenant', schemaVersion: 2 }],
  },
};

function composedApproval(): GateOverride {
  const report = evaluate(COMPOSED, BLOCKED, {});
  const gateResult = report.rules.find((result) => result.ruleId === 'r_gate');
  return {
    gateId: 'r_gate',
    actor: 'operator_17',
    reasonCode: 'REVIEW_APPROVAL',
    inputHash: gateInputHash(COMPOSED, BLOCKED, {}, report, 'r_gate'),
    ruleHash: gateResult?.ruleHash ?? '',
    behaviorHash: report.behaviorHash,
  };
}

describe('an approved override re-seals the whole report body', () => {
  it('keeps the composition and covers it in the new reportHash', () => {
    const report = evaluate(COMPOSED, BLOCKED, {});
    expect(report.composition).toEqual({
      baseVersion: 1,
      overlays: [{ overlayId: 'tenant', schemaVersion: 2 }],
    });
    expect(report.status).toBe('FAIL');

    const applied = applyApprovedOverrides(report, 'r_gate', [composedApproval()], []);

    // The composition is a member of the body the digest covers, not presentation: dropping it
    // re-sealed a report that could no longer name the configuration that produced it.
    expect(applied.composition).toEqual(report.composition);
    expect(applied.behaviorHash).toBe(report.behaviorHash);
    expect(applied.status).toBe('PASS');

    // The digest is exactly a fresh seal of the body the approval returned.
    const { reportHash: _previous, ...body } = applied;
    expect(applied.reportHash).toBe(sealReport(body).reportHash);

    // Approving the gate moved the verdict, so the pre-override digest cannot describe it.
    expect(applied.reportHash).not.toBe(report.reportHash);
  });
});

import { describe, expect, it } from 'vitest';
import { compile, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { DeclaredEvidence, PublishGapKind } from '@azx-pbc/axiom-compiler';
import type {
  CompiledSchema,
  Observation,
  Outcome,
  RuleKind,
  ScreenOutcome,
} from '@azx-pbc/axiom-runtime';
import { branchCredit } from '../scenarios/branch.js';
import type { BranchCredit } from '../scenarios/branch.js';

/**
 * What one observation is worth as publish evidence, and the hole a "not firing" shortcut opens.
 *
 * The non-firing case is the kind's own answer (`RULES-3.1.2`): `FAIL` for a check, a gate or a
 * screen, `PASS` for a branch rule, and `UNKNOWN` for a writer. `UNKNOWN` for any other kind is a
 * case that decided nothing, so it is not the non-firing branch — counting it as one let a rule
 * publish without a single case in which it refuses, which is the one guarantee the gate exists
 * to state.
 */

/** The compiled form of a document, or the diagnostics that stopped it. */
function compiled(document: Record<string, unknown>): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

/** One check whose embedded vectors are the evidence under test. */
function checkDocument(testCases: readonly Record<string, unknown>[]): Record<string, unknown> {
  return {
    schemaId: 'demo_branch',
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
        testCases,
      },
    ],
  };
}

/** The gap kinds a verification states. */
function kinds(schema: CompiledSchema): readonly PublishGapKind[] {
  const verification = verifyPublishReadiness(schema);
  return verification.ready ? [] : verification.gaps.map((gap) => gap.kind);
}

/** The gap kinds a compile's declared evidence states. */
function declaredKinds(declared: DeclaredEvidence): readonly PublishGapKind[] {
  return declared.gaps.map((gap) => gap.kind);
}

/** The credit an eligible observation earns. */
function fired(fired: boolean): BranchCredit {
  return { coverageEligible: true, fired };
}

/** An observation that decided neither branch. */
const UNDECIDED: BranchCredit = { coverageEligible: false, refusal: 'undecided' };

/** An observation that proves the rule did not run. */
const DEFERRED: BranchCredit = { coverageEligible: false, refusal: 'deferred' };

describe('the branch one observation proves', () => {
  it.each<{
    readonly kind: RuleKind;
    readonly outcome: Outcome;
    readonly credit: BranchCredit;
  }>([
    { kind: 'validate', outcome: 'PASS', credit: fired(false) },
    { kind: 'validate', outcome: 'FAIL', credit: fired(true) },
    { kind: 'validate', outcome: 'UNKNOWN', credit: UNDECIDED },
    { kind: 'validate', outcome: 'DEFERRED', credit: DEFERRED },
    { kind: 'gate', outcome: 'PASS', credit: fired(false) },
    { kind: 'gate', outcome: 'FAIL', credit: fired(true) },
    { kind: 'gate', outcome: 'UNKNOWN', credit: UNDECIDED },
    { kind: 'gate', outcome: 'DEFERRED', credit: DEFERRED },
    { kind: 'screen', outcome: 'PASS', credit: fired(false) },
    { kind: 'screen', outcome: 'FAIL', credit: fired(true) },
    { kind: 'screen', outcome: 'UNKNOWN', credit: UNDECIDED },
    { kind: 'screen', outcome: 'DEFERRED', credit: DEFERRED },
    { kind: 'visible', outcome: 'PASS', credit: fired(true) },
    { kind: 'visible', outcome: 'FAIL', credit: fired(false) },
    { kind: 'visible', outcome: 'UNKNOWN', credit: UNDECIDED },
    { kind: 'visible', outcome: 'DEFERRED', credit: DEFERRED },
    { kind: 'required', outcome: 'PASS', credit: fired(true) },
    { kind: 'required', outcome: 'FAIL', credit: fired(false) },
    { kind: 'required', outcome: 'UNKNOWN', credit: UNDECIDED },
    { kind: 'required', outcome: 'DEFERRED', credit: DEFERRED },
    { kind: 'enabled', outcome: 'PASS', credit: fired(true) },
    { kind: 'enabled', outcome: 'FAIL', credit: fired(false) },
    { kind: 'enabled', outcome: 'UNKNOWN', credit: UNDECIDED },
    { kind: 'enabled', outcome: 'DEFERRED', credit: DEFERRED },
    // A writer's non-firing case is `UNKNOWN`; a `FAIL` is no writer branch.
    { kind: 'compute', outcome: 'PASS', credit: fired(true) },
    { kind: 'compute', outcome: 'FAIL', credit: UNDECIDED },
    { kind: 'compute', outcome: 'UNKNOWN', credit: fired(false) },
    { kind: 'compute', outcome: 'DEFERRED', credit: DEFERRED },
    { kind: 'defaultCompute', outcome: 'PASS', credit: fired(true) },
    { kind: 'defaultCompute', outcome: 'FAIL', credit: UNDECIDED },
    { kind: 'defaultCompute', outcome: 'UNKNOWN', credit: fired(false) },
    { kind: 'defaultCompute', outcome: 'DEFERRED', credit: DEFERRED },
  ])('$kind on $outcome earns $credit', ({ kind, outcome, credit }) => {
    expect(branchCredit(kind, { kind: 'outcome', outcome })).toEqual(credit);
  });

  it.each<{ readonly outcome: ScreenOutcome; readonly credit: BranchCredit }>([
    { outcome: 'SCREEN_PASS', credit: fired(false) },
    { outcome: 'SCREEN_FAIL', credit: fired(true) },
    { outcome: 'SCREEN_REFER', credit: fired(true) },
    { outcome: 'UNKNOWN', credit: UNDECIDED },
    { outcome: 'DEFERRED', credit: DEFERRED },
  ])('a screen stating $outcome earns $credit', ({ outcome, credit }) => {
    expect(branchCredit('screen', { kind: 'screen', outcome })).toEqual(credit);
  });

  it('credits a produced value to a writer and to no other kind', () => {
    const value: Observation = { kind: 'value', value: null };
    expect(branchCredit('compute', value)).toEqual(fired(true));
    expect(branchCredit('defaultCompute', value)).toEqual(fired(true));
    for (const kind of ['validate', 'gate', 'screen', 'visible', 'required', 'enabled'] as const) {
      expect(branchCredit(kind, value)).toEqual(UNDECIDED);
    }
  });
});

describe('a case that decided nothing is not the non-firing branch', () => {
  it('refuses to publish a check whose only non-firing claim is UNKNOWN', () => {
    // Both vectors pass: the record decides PASS and the absent operand decides UNKNOWN. The
    // second is not a case in which the check refuses, so the firing branch is still unproven —
    // and before the branch table named that case, this document published `ready: true`.
    const schema = compiled(
      checkDocument([
        { caseId: 'c_pass', values: { f_age: 20 }, expected: 'PASS' },
        { caseId: 'c_unknown', values: {}, expected: 'UNKNOWN' },
      ]),
    );
    const verification = verifyPublishReadiness(schema);
    expect(verification.ready).toBe(false);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_age', kind: 'validate', attempts: 2, firing: false, nonFiring: true },
    ]);
    expect(kinds(schema)).toEqual(['no_firing']);
  });

  it('keeps the declared gap in step with the executed one', () => {
    const declared = compile(
      JSON.stringify(
        checkDocument([
          { caseId: 'c_pass', values: { f_age: 20 }, expected: 'PASS' },
          { caseId: 'c_unknown', values: {}, expected: 'UNKNOWN' },
        ]),
      ),
    );
    if (!declared.ok) throw new Error(JSON.stringify(declared.diagnostics));
    expect(declaredKinds(declared.declaredEvidence)).toEqual(['no_firing']);
  });

  it('publishes the same check once the firing branch has a decided case', () => {
    const schema = compiled(
      checkDocument([
        { caseId: 'c_pass', values: { f_age: 20 }, expected: 'PASS' },
        { caseId: 'c_fail', values: { f_age: 10 }, expected: 'FAIL' },
      ]),
    );
    const verification = verifyPublishReadiness(schema);
    expect(verification.coverage).toEqual([
      { ruleId: 'r_age', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
    ]);
    expect(verification.ready).toBe(true);
  });

  it('refuses a branch rule whose only firing claim is UNKNOWN', () => {
    // A `required` rule fires on PASS; an UNKNOWN assertion is the requirement undetermined, not
    // the field being required.
    const document: Record<string, unknown> = {
      schemaId: 'demo_branch_required',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_name', primitive: 'string', control: 'text' },
        { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      ],
      rules: [
        {
          ruleId: 'r_name',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_name',
          evaluateOn: 'client',
          expr: 'f_flag',
          testCases: [
            { caseId: 'c_required', values: { f_flag: true }, expected: 'PASS' },
            { caseId: 'c_unknown', values: {}, expected: 'UNKNOWN' },
          ],
        },
      ],
    };
    const verification = verifyPublishReadiness(compiled(document));
    expect(verification.coverage).toEqual([
      { ruleId: 'r_name', kind: 'required', attempts: 2, firing: true, nonFiring: false },
    ]);
    expect(verification.ready).toBe(false);
    expect(verification.ready ? [] : verification.gaps.map((gap) => gap.kind)).toEqual([
      'no_non_firing',
    ]);
  });
});

describe('a constant predicate need not be a bare literal', () => {
  /** A `required` rule over `expr`, with the one case the branch it takes needs. */
  function foldedDocument(
    expr: string,
    values: Readonly<Record<string, unknown>> = { f_flag: true },
  ): Record<string, unknown> {
    return {
      schemaId: 'demo_folded_predicate',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
        { fieldId: 'f_other', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'r_allowed',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_flag',
          evaluateOn: 'client',
          expr,
          testCases: [{ caseId: 'c_required', values, expected: 'PASS' }],
        },
      ],
    };
  }

  it.each(['not false', 'true and true'])(
    'publishes a rule whose expression %s folds to one branch',
    (expr) => {
      // The relaxation reads the tree's answer, not a literal: before the fold these rules asked
      // for a non-firing case no record can state, so they could never publish.
      const verification = verifyPublishReadiness(compiled(foldedDocument(expr)));
      expect(verification.coverage).toEqual([
        { ruleId: 'r_allowed', kind: 'required', attempts: 1, firing: true, nonFiring: false },
      ]);
      expect(verification.ready).toBe(true);
    },
  );

  it('still asks both branches of an expression that reads the record', () => {
    const verification = verifyPublishReadiness(
      compiled(foldedDocument('present(f_other)', { f_flag: true, f_other: 'x' })),
    );
    expect(verification.ready).toBe(false);
    expect(verification.ready ? [] : verification.gaps.map((gap) => gap.kind)).toEqual([
      'no_non_firing',
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { firingBranch, isFiring, unreachableBranchOf } from '@azx-pbc/axiom-runtime';
import type {
  CompiledRule,
  ExprNode,
  Outcome,
  RuleKind,
  ScreenOutcome,
  UnreachableBranch,
} from '@azx-pbc/axiom-runtime';

/**
 * The two answers the firing table owns, pinned directly.
 *
 * `firingBranch` says which branch an observation proves and `unreachableBranchOf` says which
 * branch an expression can never state. Both are read by publish readiness, the CLI verdict and
 * every suite runner, so the matrix is pinned here rather than only through one caller: a branch
 * that quietly moved to `false` would report a rule publishable on no case at all, and a fold
 * that stopped recognising `not(false)` would make a total predicate permanently unpublishable.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };
const STRING: ExprNode = { kind: 'literal', domain: 'string', value: 'generated' };

const not = (arg: ExprNode): ExprNode => ({ kind: 'not', args: [arg] });
const and = (...args: readonly ExprNode[]): ExprNode => ({ kind: 'and', args });
const or = (...args: readonly ExprNode[]): ExprNode => ({ kind: 'or', args });

/** A comparison reads the record, so no record-independent answer exists for it. */
const conditional: ExprNode = {
  kind: 'compare',
  op: '>=',
  args: [
    { kind: 'path', path: 'f_n' },
    { kind: 'literal', domain: 'integer', value: 1 },
  ],
};

/** One compiled rule of `kind` whose expression is `expr`, with the members its kind requires. */
function ruleOf(kind: RuleKind, expr: ExprNode): CompiledRule {
  switch (kind) {
    case 'validate':
      return {
        ruleId: 'r_validate',
        kind,
        scope: 'field',
        fieldId: 'f_target',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.target',
        expr,
      };
    case 'visible':
    case 'required':
    case 'enabled':
      return {
        ruleId: `r_${kind}`,
        kind,
        scope: 'field',
        fieldId: 'f_target',
        evaluateOn: 'client',
        expr,
      };
    case 'compute':
    case 'defaultCompute':
      return {
        ruleId: `w_${kind}`,
        kind,
        scope: 'field',
        fieldId: 'f_target',
        evaluateOn: 'client',
        expr,
      };
    case 'gate':
      return {
        ruleId: 'r_gate',
        kind,
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.close',
        expr,
        gate: {
          hard: false,
          items: [{ itemId: 'g_name', expr: TRUE, messageKey: 'gate.item' }],
        },
      };
    case 'screen':
      return {
        ruleId: 'r_screen',
        kind,
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'screen.refer',
        expr,
        referWhen: FALSE,
      };
    default:
      throw new Error(`not a rule kind: ${String(kind)}`);
  }
}

/** The five-state observations a screen states. */
function screenOutcomes(): readonly ScreenOutcome[] {
  return ['SCREEN_PASS', 'SCREEN_FAIL', 'SCREEN_REFER', 'UNKNOWN', 'DEFERRED'];
}

describe('the firing branch of one observation', () => {
  it.each<{
    readonly kind: RuleKind;
    readonly outcome: Outcome;
    readonly branch: boolean | undefined;
  }>([
    // A check, a gate and a screen do their work by refusing.
    { kind: 'validate', outcome: 'PASS', branch: false },
    { kind: 'validate', outcome: 'FAIL', branch: true },
    { kind: 'validate', outcome: 'UNKNOWN', branch: undefined },
    { kind: 'validate', outcome: 'DEFERRED', branch: undefined },
    { kind: 'gate', outcome: 'PASS', branch: false },
    { kind: 'gate', outcome: 'FAIL', branch: true },
    { kind: 'gate', outcome: 'UNKNOWN', branch: undefined },
    { kind: 'gate', outcome: 'DEFERRED', branch: undefined },
    { kind: 'screen', outcome: 'PASS', branch: false },
    { kind: 'screen', outcome: 'FAIL', branch: true },
    { kind: 'screen', outcome: 'UNKNOWN', branch: undefined },
    { kind: 'screen', outcome: 'DEFERRED', branch: undefined },
    // A branch rule does its work by passing; `FAIL` is its non-firing case and `UNKNOWN`
    // decided neither branch.
    { kind: 'visible', outcome: 'PASS', branch: true },
    { kind: 'visible', outcome: 'FAIL', branch: false },
    { kind: 'visible', outcome: 'UNKNOWN', branch: undefined },
    { kind: 'visible', outcome: 'DEFERRED', branch: undefined },
    { kind: 'required', outcome: 'PASS', branch: true },
    { kind: 'required', outcome: 'FAIL', branch: false },
    { kind: 'required', outcome: 'UNKNOWN', branch: undefined },
    { kind: 'required', outcome: 'DEFERRED', branch: undefined },
    { kind: 'enabled', outcome: 'PASS', branch: true },
    { kind: 'enabled', outcome: 'FAIL', branch: false },
    { kind: 'enabled', outcome: 'UNKNOWN', branch: undefined },
    { kind: 'enabled', outcome: 'DEFERRED', branch: undefined },
    // A writer's non-firing case is `UNKNOWN` (`RULES-3.1.2`); a `FAIL` is no writer branch.
    { kind: 'compute', outcome: 'PASS', branch: true },
    { kind: 'compute', outcome: 'FAIL', branch: undefined },
    { kind: 'compute', outcome: 'UNKNOWN', branch: false },
    { kind: 'compute', outcome: 'DEFERRED', branch: undefined },
    { kind: 'defaultCompute', outcome: 'PASS', branch: true },
    { kind: 'defaultCompute', outcome: 'FAIL', branch: undefined },
    { kind: 'defaultCompute', outcome: 'UNKNOWN', branch: false },
    { kind: 'defaultCompute', outcome: 'DEFERRED', branch: undefined },
  ])('$kind on $outcome proves $branch', ({ kind, outcome, branch }) => {
    expect(firingBranch(kind, { kind: 'outcome', outcome })).toBe(branch);
    expect(isFiring(kind, { kind: 'outcome', outcome })).toBe(branch === true);
  });

  it.each(screenOutcomes())('reads a screen outcome %s', (outcome) => {
    const expected =
      outcome === 'SCREEN_FAIL' || outcome === 'SCREEN_REFER'
        ? true
        : outcome === 'SCREEN_PASS'
          ? false
          : undefined;
    expect(firingBranch('screen', { kind: 'screen', outcome })).toBe(expected);
  });

  it('reads a produced value as the firing branch of the writer kinds only', () => {
    // `null` is a value a writer produced, not the absence of one.
    for (const kind of ['compute', 'defaultCompute'] as const) {
      expect(firingBranch(kind, { kind: 'value', value: null })).toBe(true);
    }
    for (const kind of ['validate', 'gate', 'visible', 'required', 'enabled', 'screen'] as const) {
      expect(firingBranch(kind, { kind: 'value', value: 1 })).toBeUndefined();
    }
  });

  it('states no branch for a screen outcome on a rule that is not a screen', () => {
    for (const kind of ['validate', 'gate', 'visible', 'required', 'enabled', 'compute'] as const) {
      expect(firingBranch(kind, { kind: 'screen', outcome: 'SCREEN_FAIL' })).toBeUndefined();
    }
  });
});

describe('the branch an expression can never take', () => {
  it.each<{
    readonly kind: RuleKind;
    readonly value: boolean;
    readonly unreachable: UnreachableBranch;
  }>([
    { kind: 'validate', value: true, unreachable: 'firing' },
    { kind: 'validate', value: false, unreachable: 'non_firing' },
    { kind: 'visible', value: true, unreachable: 'non_firing' },
    { kind: 'visible', value: false, unreachable: 'firing' },
    { kind: 'required', value: true, unreachable: 'non_firing' },
    { kind: 'required', value: false, unreachable: 'firing' },
    { kind: 'enabled', value: true, unreachable: 'non_firing' },
    { kind: 'enabled', value: false, unreachable: 'firing' },
  ])(
    '$kind fixed to $value can never take its $unreachable branch',
    ({ kind, value, unreachable }) => {
      expect(unreachableBranchOf(ruleOf(kind, value ? TRUE : FALSE))).toBe(unreachable);
    },
  );

  it.each<{ readonly expr: ExprNode; readonly unreachable: UnreachableBranch }>([
    // The fold is the tree's answer, not a search for a literal: these state one branch too.
    { expr: not(FALSE), unreachable: 'non_firing' },
    { expr: not(TRUE), unreachable: 'firing' },
    { expr: and(TRUE, TRUE), unreachable: 'non_firing' },
    { expr: and(TRUE, FALSE), unreachable: 'firing' },
    { expr: or(FALSE, FALSE), unreachable: 'firing' },
    { expr: or(FALSE, TRUE), unreachable: 'non_firing' },
    { expr: not(and(TRUE, not(FALSE))), unreachable: 'firing' },
  ])('folds $expr to one branch', ({ expr, unreachable }) => {
    const folded = unreachableBranchOf(ruleOf('required', expr));
    expect(folded).toBe(unreachable);
    // A boolean expression that folds also fixes a check's branch, read by that kind's own table.
    const check = unreachableBranchOf(ruleOf('validate', expr));
    expect(check).toBe(unreachable === 'non_firing' ? 'firing' : 'non_firing');
  });

  it('states nothing for an expression that reads the record', () => {
    for (const kind of ['validate', 'visible', 'required', 'enabled'] as const) {
      expect(unreachableBranchOf(ruleOf(kind, conditional))).toBeUndefined();
      // One operand the walk cannot fold leaves the connective undecided rather than constant.
      expect(unreachableBranchOf(ruleOf(kind, and(TRUE, conditional)))).toBeUndefined();
      expect(unreachableBranchOf(ruleOf(kind, or(FALSE, conditional)))).toBeUndefined();
    }
  });

  it.each<RuleKind>(['gate', 'screen'])('states no fixed branch for a literal %s', (kind) => {
    // A gate folds its items and a screen its `referWhen`, so its own expression alone decides
    // neither branch: publishing still asks for both.
    expect(unreachableBranchOf(ruleOf(kind, TRUE))).toBeUndefined();
    expect(unreachableBranchOf(ruleOf(kind, FALSE))).toBeUndefined();
  });

  it.each<RuleKind>(['compute', 'defaultCompute'])(
    'states the non-firing branch of a %s that always produces a value',
    (kind) => {
      // A constant expression can never report the writer's non-firing `UNKNOWN`, so asking for
      // one would make the rule permanently unpublishable.
      expect(unreachableBranchOf(ruleOf(kind, STRING))).toBe('non_firing');
      expect(unreachableBranchOf(ruleOf(kind, TRUE))).toBe('non_firing');
      expect(unreachableBranchOf(ruleOf(kind, not(FALSE)))).toBe('non_firing');
    },
  );

  it('states both branches of a writer that can report UNKNOWN', () => {
    for (const kind of ['compute', 'defaultCompute'] as const) {
      expect(unreachableBranchOf(ruleOf(kind, conditional))).toBeUndefined();
    }
  });
});

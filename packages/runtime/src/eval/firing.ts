import { assertNever } from '../model/errors.js';
import { RULE_KINDS } from '../model/types.js';
import type {
  CompiledRule,
  ExprNode,
  Outcome,
  RuleKind,
  ScreenOutcome,
  WireValue,
} from '../model/types.js';

/** Every rule kind as a membership test, built once from the vocabulary tuple. */
const RULE_KIND_SET: ReadonlySet<string> = new Set(RULE_KINDS);

/** Whether a text names one of the rule kinds the contract declares. */
export function isRuleKind(value: string): value is RuleKind {
  return RULE_KIND_SET.has(value);
}

/**
 * What an evaluation observed about one rule.
 *
 * The union is tagged because the three observations are not one scale: an outcome is the
 * four-state fold a rule result carries, a screen states its own `SCREEN_PASS`/`SCREEN_FAIL`/
 * `SCREEN_REFER` so a referral is distinguishable from a refusal, and a writer states the
 * value it produced — `null` included, which is a produced value rather than an absence.
 */
export type Observation =
  | { readonly kind: 'outcome'; readonly outcome: Outcome }
  | { readonly kind: 'screen'; readonly outcome: ScreenOutcome }
  | { readonly kind: 'value'; readonly value: WireValue | null };

/**
 * The branch one four-state outcome proves, indexed by the closed outcome union so a new
 * variant is a type error rather than a case the table silently answers `false` for.
 */
type BranchOf<T extends string> = Readonly<Record<T, boolean | undefined>>;

/** `visible`, `required` and `enabled` fire on `PASS`; `UNKNOWN` decided neither branch. */
const PASS_BRANCH: BranchOf<Outcome> = {
  PASS: true,
  FAIL: false,
  UNKNOWN: undefined,
  DEFERRED: undefined,
};

/** `validate` and `gate` fire on `FAIL`; `UNKNOWN` decided neither branch. */
const FAIL_BRANCH: BranchOf<Outcome> = {
  PASS: false,
  FAIL: true,
  UNKNOWN: undefined,
  DEFERRED: undefined,
};

/** A screen fires on a refusal and on a referral, and an undecided screen is not a pass. */
const SCREEN_BRANCH: BranchOf<ScreenOutcome> = {
  SCREEN_PASS: false,
  SCREEN_FAIL: true,
  SCREEN_REFER: true,
  UNKNOWN: undefined,
  DEFERRED: undefined,
};

/** A writer fires by producing a value; `UNKNOWN` is its one non-firing case. */
const WRITER_BRANCH: BranchOf<Outcome> = {
  PASS: true,
  FAIL: undefined,
  UNKNOWN: false,
  DEFERRED: undefined,
};

/**
 * Which branch of its firing table one observation proves, `spec/semantics/rules-v1.md`.
 *
 * `true` is the firing branch, `false` the non-firing branch, and `undefined` an observation
 * that proves neither: a rule that deferred did not run, and an `UNKNOWN` result decided
 * nothing. The table is one answer shared by the compiler's publish-readiness check, the CLI's
 * vector verdict and every downstream scenario runner: a `visible`/`required`/`enabled` rule
 * is doing its work when it passes, a writer is doing its work when it produces a value, and a
 * `validate`, `gate` or `screen` rule is doing its work when it refuses. A second copy of this
 * table is how a rule's vectors could be counted as firing for publishing while the same case
 * counted as non-firing in a runner.
 *
 * The non-firing branch is the kind's own answer rather than "any observation that is not
 * firing": `UNKNOWN` beside a `validate` rule is a case that decided nothing, while `UNKNOWN`
 * is exactly a writer's non-firing branch (`RULES-3.1.2`), and a `screen` states its branch
 * through its own outcome.
 *
 * A screen fires on a referral as well as a refusal, and a writer's `PASS` is the same fact as
 * a produced value, so both spellings of one observation answer alike.
 */
export function firingBranch(kind: RuleKind, observation: Observation): boolean | undefined {
  switch (kind) {
    case 'visible':
    case 'required':
    case 'enabled':
      return passFires(observation);
    case 'validate':
    case 'gate':
      return failFires(observation);
    case 'screen':
      return screenBranch(observation);
    case 'compute':
    case 'defaultCompute':
      return writerBranch(observation);
    default:
      return assertNever(kind);
  }
}

/** Whether a rule kind fires at one observation; an observation that decides neither is not firing. */
export function isFiring(kind: RuleKind, observation: Observation): boolean {
  return firingBranch(kind, observation) === true;
}

/** A kind whose firing branch is `PASS` (`visible`, `required`, `enabled`). */
function passFires(observation: Observation): boolean | undefined {
  switch (observation.kind) {
    case 'outcome':
      return PASS_BRANCH[observation.outcome];
    case 'screen':
    case 'value':
      return undefined;
    default:
      return assertNever(observation);
  }
}

/** A kind whose firing branch is `FAIL` (`validate`, `gate`). */
function failFires(observation: Observation): boolean | undefined {
  switch (observation.kind) {
    case 'outcome':
      return FAIL_BRANCH[observation.outcome];
    case 'screen':
    case 'value':
      return undefined;
    default:
      return assertNever(observation);
  }
}

/** A screen's own five-state outcome, with the four-state spelling read the same way. */
function screenBranch(observation: Observation): boolean | undefined {
  switch (observation.kind) {
    case 'screen':
      return SCREEN_BRANCH[observation.outcome];
    case 'outcome':
      return failFires(observation);
    case 'value':
      return undefined;
    default:
      return assertNever(observation);
  }
}

/**
 * A writer's branch: a produced value fires, and `UNKNOWN` is the non-firing case
 * (`RULES-3.1.2`). `FAIL` is no writer branch — a writer whose expression raised reports
 * `UNKNOWN` (`RULES-2.1.9`) — and a deferral means the writer never ran.
 */
function writerBranch(observation: Observation): boolean | undefined {
  switch (observation.kind) {
    case 'value':
      return true;
    case 'outcome':
      return WRITER_BRANCH[observation.outcome];
    case 'screen':
      return undefined;
    default:
      return assertNever(observation);
  }
}

/** The branch of its firing table a rule's expression can never take. */
export type UnreachableBranch = 'firing' | 'non_firing';

/**
 * The branch of its firing table a rule's expression can never take, when it fixes that answer.
 *
 * A `validate`, `visible`, `required` or `enabled` rule's outcome is its expression's answer, so
 * an expression that folds to a constant boolean fixes that answer for every record: `true`
 * passes and can never fail, and `false` fails and can never pass. A writer's result is a value
 * or `UNKNOWN`, so an expression that folds to a constant produces a value on every record and
 * can never report the non-firing case. Publishing asks for a case on each branch a rule can
 * take (`spec/semantics/rules-v1.md` `RULES-3.1.2`), and no record can state the branch this
 * rule can never reach — so stating one is the requirement being unmet rather than a case
 * being missing.
 *
 * The fold is the tree's own answer, not a search for a literal: `not(false)` and
 * `true and true` state one branch as plainly as the literal does. A `gate` or `screen` decides
 * through composition as well — a gate's items, a screen's `referWhen` — so neither states a
 * fixed branch from its expression alone.
 *
 * Kind and expression together decide it, so this is the one answer a publisher and a diff read
 * rather than each re-reading the rule's tree.
 */
export function unreachableBranchOf(rule: CompiledRule): UnreachableBranch | undefined {
  switch (rule.kind) {
    case 'validate':
    case 'visible':
    case 'required':
    case 'enabled': {
      const decided = constantBooleanOf(rule.expr);
      if (decided === undefined) return undefined;
      const outcome: Outcome = decided ? 'PASS' : 'FAIL';
      return firingBranch(rule.kind, { kind: 'outcome', outcome }) === true
        ? 'non_firing'
        : 'firing';
    }
    case 'compute':
    case 'defaultCompute':
      // A constant expression always produces a value, so only the firing branch is reachable.
      return producesConstant(rule.expr) ? 'non_firing' : undefined;
    case 'gate':
    case 'screen':
      return undefined;
    default:
      return assertNever(rule);
  }
}

/**
 * The boolean an expression folds to with no record at all, or `undefined`.
 *
 * Only the connectives over constants fold. An operand the walk cannot fold leaves the whole
 * connective undecided: evaluation may still have to run it, and a value whose producing rule
 * is undecided is not the literal answer. A comparison, a call, an `if` and a comprehension all
 * read something, so none of them is constant.
 */
function constantBooleanOf(expr: ExprNode): boolean | undefined {
  switch (expr.kind) {
    case 'literal':
      return expr.domain === 'boolean' && typeof expr.value === 'boolean' ? expr.value : undefined;
    case 'not': {
      const inner = constantBooleanOf(expr.args[0]);
      return inner === undefined ? undefined : !inner;
    }
    case 'and':
    case 'or': {
      const values: boolean[] = [];
      for (const arg of expr.args) {
        const value = constantBooleanOf(arg);
        if (value === undefined) return undefined;
        values.push(value);
      }
      return expr.kind === 'and' ? values.every((value) => value) : values.some((value) => value);
    }
    case 'path':
    case 'list':
    case 'compare':
    case 'if':
    case 'coalesce':
    case 'call':
    case 'comprehension':
      return undefined;
    default:
      return assertNever(expr);
  }
}

/** Whether an expression produces the same value on every record, `null` included. */
function producesConstant(expr: ExprNode): boolean {
  return expr.kind === 'literal' || constantBooleanOf(expr) !== undefined;
}

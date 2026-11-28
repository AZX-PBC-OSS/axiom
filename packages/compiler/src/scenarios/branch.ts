import { assertNever, firingBranch } from '@azx-pbc/axiom-runtime';
import type { Observation, RuleKind } from '@azx-pbc/axiom-runtime';
import type { CreditRefusal } from './report.js';

/**
 * Why one observation proves no branch of a rule's firing table.
 *
 * The same vocabulary a scenario assertion records, so a vector and a suite state one fact one
 * way: `deferred` means the rule did not run, and `undecided` means it ran and decided nothing.
 * They are kept apart because a publisher repairs them differently — one is an environment, the
 * other a record the case should have stated.
 */
export type BranchRefusal = CreditRefusal;

/**
 * Whether one observation is evidence of a rule's firing table, and of which branch.
 *
 * This is the one answer both evidence paths read: an embedded vector's declared or executed
 * observation, and a scenario assertion the runner credited. The branch comes from the runtime
 * firing table, so a kind's non-firing case is the kind's own answer (`UNKNOWN` is a writer's
 * non-firing case, and a case that decided nothing for every other kind), never "any outcome
 * that is not firing".
 */
export type BranchCredit =
  | { readonly coverageEligible: true; readonly fired: boolean }
  | { readonly coverageEligible: false; readonly refusal: BranchRefusal };

/** Whether the observation states that the rule deferred rather than decided. */
function isDeferred(observation: Observation): boolean {
  switch (observation.kind) {
    case 'outcome':
      return observation.outcome === 'DEFERRED';
    case 'screen':
      return observation.outcome === 'DEFERRED';
    case 'value':
      return false;
    default:
      return assertNever(observation);
  }
}

/**
 * The branch one observation proves, or the refusal that it proves none.
 *
 * An observation that decides neither branch is not counted as the non-firing one: a
 * `visible`/`required`/`enabled` rule asserted `UNKNOWN` would otherwise report a rule publishable
 * without any case in which it ever refuses, which is the guarantee publishing exists to state.
 */
export function branchCredit(kind: RuleKind, observation: Observation): BranchCredit {
  if (isDeferred(observation)) return { coverageEligible: false, refusal: 'deferred' };
  const fired = firingBranch(kind, observation);
  return fired === undefined
    ? { coverageEligible: false, refusal: 'undecided' }
    : { coverageEligible: true, fired };
}

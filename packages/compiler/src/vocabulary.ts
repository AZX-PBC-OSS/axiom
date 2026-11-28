import type { Outcome } from '@azx-pbc/axiom-runtime';

/**
 * The closed vocabularies both the dataset compiler and the evidence readers test text against.
 *
 * These predicates live above both directories because a CSV cell's outcome and a scenario
 * assertion's outcome are one vocabulary (`spec/semantics/rules-v1.md`): a second list in the CSV
 * front-end could gain or lose a member without the other noticing. The rest of
 * `scenarios/vocabulary.ts` stays scenario-specific and re-exports the outcome predicate from
 * here, so its callers read one import either way.
 */

/**
 * The four rule outcomes, stated as a totality gate: `satisfies Record<Outcome, Outcome>` stops
 * compiling when the runtime union gains a variant this table does not name.
 */
const OUTCOME_TEXT = {
  PASS: 'PASS',
  FAIL: 'FAIL',
  UNKNOWN: 'UNKNOWN',
  DEFERRED: 'DEFERRED',
} as const satisfies Record<Outcome, Outcome>;

/** Whether a text names one of the four rule outcomes. */
export function isOutcome(text: string): text is Outcome {
  return Object.hasOwn(OUTCOME_TEXT, text);
}

/** The four outcome names, in the order the vocabulary declares them. */
export const OUTCOME_NAMES: readonly Outcome[] = Object.values(OUTCOME_TEXT);

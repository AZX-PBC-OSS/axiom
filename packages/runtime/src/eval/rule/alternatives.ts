import type { CompiledRule } from '../../model/types.js';
import { evaluateSuggestions } from '../suggestions.js';
import type { EvaluatedAlternatives } from '../suggestions.js';
import { statedRowKey } from './current-row.js';
import type { EvaluationState } from './state.js';

/**
 * The evaluation alternatives are read on, built once per pass.
 *
 * One rule may fail on every row of a large list, and each of those verdicts offers the same
 * alternatives. The state is built on first use and shared, because it is a reader rather than an
 * answer: the rows it reads for one verdict do not change what it reads for the next.
 */
const ALTERNATIVES = new WeakMap<EvaluationState, EvaluationState>();

function alternativesStateOf(state: EvaluationState): EvaluationState {
  const cached = ALTERNATIVES.get(state);
  if (cached !== undefined) return cached;
  const created = state.isolate();
  ALTERNATIVES.set(state, created);
  return created;
}

/**
 * The alternatives one `validate` rule offers for the verdict it just reached, `RULES-6.1.3`.
 *
 * Only a `FAIL` has alternatives to offer, so this is called for that status and no other: a rule
 * that passed, could not decide, or defers to the server states none, and an artifact is never
 * charged for evaluating an expression nobody can act on.
 *
 * The alternatives are read on a dedicated evaluation of this pass's inputs, access answer and
 * writer overlay, exactly as an option's availability condition is (`RULES-7.1.2`): an expression
 * that reads a value the report must withhold is how the filter learns to omit that alternative,
 * and a report may not carry the read, the refusal or the lookup it took to find out. The row in
 * force travels with them, so an `item`-scoped rule's `$it` and its `current` row still name the
 * row that failed.
 *
 * A cost refusal from an alternative is returned with the answer rather than parked on the
 * artifact, so the rule's result builder records it exactly once and no second evaluation of the
 * same rule can inherit it.
 */
export function ruleAlternatives(
  state: EvaluationState,
  rule: CompiledRule,
): EvaluatedAlternatives {
  const suggestions = rule.suggests;
  if (suggestions === undefined || suggestions.length === 0) return { suggestions: [] };
  const isolated = alternativesStateOf(state);
  // The row is an argument of this call, not a field of the shared isolate: the isolate is
  // cached for the pass, and writing the row into it would let one verdict's row survive into
  // the next reader of a state nobody re-derived. It is the identity the report may state, not
  // the row being judged: an alternative can only be applied to a row the caller can name, so a
  // key the access answer refuses states no alternative rather than a target nobody can address.
  return isolated.evaluator.withBinderScopes(state.evaluator.scopes, () =>
    evaluateSuggestions(isolated, suggestions, statedRowKey(state)),
  );
}

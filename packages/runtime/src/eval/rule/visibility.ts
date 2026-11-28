import { andAll } from '../../expr/logic.js';
import { AxiomError } from '../../model/errors.js';
import type { CompiledRule, Outcome } from '../../model/types.js';
import { isHiddenBy } from '../visibility.js';
import { recordEngineError } from './diagnostics.js';
import { evaluateRuleOnce } from './execution.js';
import type { EvaluationState } from './state.js';

/**
 * Whether the `visible` rules naming one field leave it visible. Only a
 * decided `FAIL` hides: an undecided rule leaves the field visible, and a rule this device
 * was not given defers rather than hides.
 *
 * The rules are evaluated through the same memoised path every other reader of an outcome
 * uses, so `is_relevant` inside one rule neither re-runs a rule nor loops: a rule that asks
 * about the very field it hides meets the cycle guard and answers visible.
 */
export function isFieldVisible(state: EvaluationState, fieldId: string): boolean {
  // No visibility decision is available while the computed values are being produced: a
  // `visible` rule may itself read a computed field, and memoising it against a base value
  // would make its answer depend on where the writer walk started. A writer sees its inputs
  // as visible, which is the same fail-open answer an `UNKNOWN` rule gives.
  if (state.resolvingWriters) return true;
  // A `visible` rule that reads the field it hides asks this question from inside its own
  // evaluation. Leaving the field visible is the documented fail-open answer, and the guard
  // makes it the answer without re-entering the rule.
  if (state.visibilityInProgress.has(fieldId)) return true;
  // The same question arrives through a value read (the disclosure-taint path) before any
  // visibility walk has started, so `visibilityInProgress` does not know the field yet. A
  // `visible` rule that is evaluating right now and reaches its own target must answer the
  // same way here; re-entering it would raise the cycle guard, record an `ENGINE_ERROR`
  // against a legal document and fold the record's status to `UNKNOWN`.
  for (const rule of state.prepared.visibility.byField.get(fieldId) ?? []) {
    if (state.rulesInProgress.has(rule)) return true;
  }
  state.visibilityInProgress.add(fieldId);
  try {
    return !isHiddenBy(state.prepared.visibility, (rule) => visibleStatusOf(state, rule), fieldId);
  } finally {
    state.visibilityInProgress.delete(fieldId);
  }
}

/**
 * Whether a value at `fieldId` is hidden *and* excluded from the report: the one state in
 * which quoting the value anywhere but the submission would disclose it. A field with no
 * `visible` rule that reaches it, or one the rules leave visible, is never withheld.
 */
export function isWithheldField(state: EvaluationState, fieldId: string): boolean {
  if (!state.prepared.withholdable.has(fieldId)) return false;
  if (isFieldVisible(state, fieldId)) return false;
  const field = state.prepared.fieldById.get(fieldId);
  const policy = field?.onHide ?? state.compiled.onHide ?? 'preserve';
  return policy === 'exclude';
}

function visibleStatusOf(state: EvaluationState, rule: CompiledRule): Outcome {
  const previous = state.answeringRelevance;
  state.answeringRelevance = true;
  try {
    return andAll(evaluateRuleOnce(state, rule).results.map((result) => result.status));
  } catch (error) {
    // The only refusal `evaluateRuleOnce` raises itself is its cycle guard; a rule whose
    // expression raised is already folded to `UNKNOWN` there. Both leave the field visible
    // and both are reported: the answer was a documented default rather
    // than a decision, and silence would leave a rule that could not be answered
    // indistinguishable from one that passed ( reports the same cycle).
    if (!(error instanceof AxiomError)) throw error;
    recordEngineError(state, rule.ruleId, error);
    return 'UNKNOWN';
  } finally {
    state.answeringRelevance = previous;
  }
}

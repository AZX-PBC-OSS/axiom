import type { FieldRef } from '../../model/types.js';
import type { EvaluationState } from './state.js';

/**
 * Whether the report may state the value a writer produced for one reference,
 * `[ACCESS-7.1.6]`.
 *
 * A writer's result is engine output, but it is not confidential on its own: the report states
 * it exactly where the control would show the field. The window's delivery answer is that
 * question, resolved once for the evaluation; it weighs every declaration the target sits under
 * and a host redaction the same way it weighs delivery. An undeclared target is a hand-built
 * artifact's shape error rather than an access answer, so it stays deliverable and its own
 * refusal is stated where the rule runs.
 *
 * The writer resolution and the pre-override evidence read one answer here, so a value the
 * report states and the default it explains can never disagree about deliverability.
 */
export function writtenDeliverable(
  state: EvaluationState,
  fieldId: string,
  rowKey: string | number | undefined,
): boolean {
  if (!state.prepared.fieldById.has(fieldId)) return true;
  const ref: FieldRef = rowKey === undefined ? { fieldId } : { fieldId, rowKey };
  return state.accessWindow.enclosingDelivers(ref);
}

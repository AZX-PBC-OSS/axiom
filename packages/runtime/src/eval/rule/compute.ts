import { AxiomError } from '../../model/errors.js';
import type { CompiledRule, ComputedValue, Undetermined } from '../../model/types.js';
import { isUndetermined, UNKNOWN } from '../../model/types.js';
import { toWireValue, wireDeclarationOf } from '../../model/wire.js';
import { renderComputedValue, undeterminedValue } from '../computed.js';
import type { PreOverrideDefaultEvidence } from '../default-evidence.js';
import type { Evaluated } from '../expression.js';
import { preOverrideDefaultOf } from './pre-override.js';
import type { EvaluationState, RuleEvaluation } from './state.js';

/** What one writer produced: its semantic result, and whether that result shadows the field. */
export interface WriterResolution {
  readonly value: ComputedValue;
  /** `true` when the writer owns the target and its result replaces the submitted value. */
  readonly overlay: boolean;
  /** `true` when a `defaultCompute` companion override was active (`RULES-2.1.8`). */
  readonly overridden?: true;
  /**
   * What the default would have produced had its override been inactive, on a caller that
   * opted into pre-override evidence. Absent on every other resolution.
   */
  readonly preOverrideDefault?: PreOverrideDefaultEvidence;
}

/**
 * Produces every writer's value once, in the graph's order, before the ordinary rules run.
 *
 * Evaluation is memoised by rule, so the declaration-order pass below reuses these results
 * and reports them where they were declared. An item-scoped writer is evaluated once per row
 * through the same item path as any other row-scoped rule, writing each decided value to
 * `(targetFieldId, rowKey)`.
 */
export function prepareComputed(
  state: EvaluationState,
  evaluateOnce: (rule: CompiledRule) => RuleEvaluation,
): void {
  if (state.computedPrepared) return;
  state.computedPrepared = true;
  const order = state.prepared.computedOrder;
  if (order === undefined) {
    state.computedUnorderable = true;
    return;
  }
  prepareWriters(state, order, evaluateOnce);
}

/**
 * Produces the values of the writers a caller selected, in the graph's order.
 *
 * A session that retains the computed overlay between passes re-runs only the writers in the
 * change set's closure; every other writer's entry is still the value its own last evaluation
 * produced, so a read of an untouched computed field does not fall back to the submission.
 */
export function prepareWriters(
  state: EvaluationState,
  order: readonly CompiledRule[],
  evaluateOnce: (rule: CompiledRule) => RuleEvaluation,
): void {
  state.resolvingWriters = true;
  try {
    for (const rule of order) {
      // The writer is the authority for its target in this pass. Clearing first is what makes a
      // writer that now produces nothing (a `defaultCompute` whose override became active)
      // stop shadowing the submitted value with the entry its last evaluation left.
      const written = rule.scope === 'item' ? rule.targetFieldId : rule.fieldId;
      if (written !== undefined) state.computed.clear(written);
      try {
        evaluateOnce(rule);
      } finally {
        // A `compute` that produced no entry did not write its field: a re-entered rule or a
        // refusal outside the compute branch leaves the result undetermined, and a read must
        // not fall back to the submitted value. A `defaultCompute` with no entry is the
        // override case the language defines, so only `compute` is enforced here.
        if (
          rule.kind === 'compute' &&
          rule.scope !== 'item' &&
          rule.fieldId !== undefined &&
          state.computed.get(rule.fieldId) === undefined
        ) {
          markComputedUndetermined(state, rule, UNKNOWN);
        }
      }
    }
  } finally {
    state.resolvingWriters = false;
  }
}

/**
 * Records the sentinel a writer could not resolve, so a read of its target propagates the
 * undetermined state instead of falling back to a submitted value the writer never approved.
 * A `defaultCompute` is only overlaid when its default applies; its callers decide that.
 *
 * An item-scoped writer records the entry for the row in force: a row's failed write is that
 * row's answer, not a verdict about its siblings.
 */
export function markComputedUndetermined(
  state: EvaluationState,
  rule: CompiledRule,
  sentinel: Undetermined,
): void {
  if (rule.fieldId === undefined) return;
  if (rule.scope === 'item') {
    const target = rule.targetFieldId;
    const rowKey = state.currentRowKey;
    if (target === undefined || !state.prepared.writerIds.has(target)) return;
    // A refusal before the rows are read — notably a server-tier writer on a client — has
    // no row to key. The declaration-wide entry makes every row's target undetermined
    // without reading those rows; a row entry, when one exists, remains more specific.
    if (rowKey === undefined) {
      state.computed.set(target, undeterminedValue(sentinel));
      return;
    }
    state.computed.setRow(target, rowKey, undeterminedValue(sentinel));
    return;
  }
  if (!state.prepared.writerIds.has(rule.fieldId)) return;
  state.computed.set(rule.fieldId, undeterminedValue(sentinel));
}

/** The field one writer writes: the row member for an item writer, the field otherwise. */
function writerTargetId(rule: CompiledRule): string | undefined {
  return rule.scope === 'item' ? rule.targetFieldId : rule.fieldId;
}

/**
 * One field a writer reads by identifier. A row-scoped writer reads the member through its
 * item binder, because the declaration path of an array member is not a path a record holds;
 * every other writer reads the declaration as usual.
 */
function readWriterField(state: EvaluationState, rule: CompiledRule, fieldId: string): Evaluated {
  if (rule.scope === 'item') {
    return state.evaluator.evaluate({ kind: 'path', path: `$it.${fieldId}` });
  }
  return state.reader.read(state.reader.declarationPathOf(fieldId));
}

/**
 * One writer's semantic result.
 *
 * `compute` is the sole authority for its target: the expression's value, or the sentinel
 * that says it could not be produced, always shadows the submitted value.
 * `defaultCompute` states the exception the language defines: while an override record is
 * active the field keeps the value it already holds, so no overlay entry is recorded. An
 * override record this device cannot read leaves the default unapplied — the engine cannot
 * tell whether one is active — and records nothing rather than overwriting a stored value.
 */
export function resolveWriter(
  state: EvaluationState,
  rule: CompiledRule,
  prepareEvidenceVisibility: (isolated: EvaluationState) => void,
): WriterResolution {
  if (state.computedUnorderable) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `computed field ${rule.fieldId ?? rule.ruleId} has no recalculation order, so its value cannot be produced`,
      rule.ruleId,
    );
  }
  if (rule.scope === 'item' && rule.targetFieldId === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'an item-scoped computed rule declares the row member it writes',
      rule.ruleId,
    );
  }
  const targetId = writerTargetId(rule);
  const target = targetId === undefined ? undefined : state.prepared.fieldById.get(targetId);
  const path =
    targetId === undefined ? `$.rules.${rule.ruleId}` : state.reader.declarationPathOf(targetId);
  if (rule.kind === 'defaultCompute' && rule.overrideFieldId !== undefined) {
    // The companion is named by its immutable `fieldId`, which is not always the path it is
    // declared at, so it is resolved like any other field a rule names rather than read as one.
    const override = readWriterField(state, rule, rule.overrideFieldId);
    if (override.kind === 'value' && isUndetermined(override.value)) {
      return { value: undeterminedValue(override.value), overlay: false };
    }
    if (override.kind === 'value' && override.value !== null) {
      // An active override: the stored value is the field's value, and the report records it
      // for the same reason a read delivers it.
      if (targetId === undefined) {
        return { value: { kind: 'decided', value: null }, overlay: false, overridden: true };
      }
      const evidence = state.includePreOverrideDefaults
        ? preOverrideDefaultOf(state, rule, prepareEvidenceVisibility)
        : undefined;
      const preOverrideDefault = evidence === undefined ? {} : { preOverrideDefault: evidence };
      const current = readWriterField(state, rule, targetId);
      if (current.kind === 'absent') {
        return {
          value: { kind: 'decided', value: null },
          overlay: false,
          overridden: true,
          ...preOverrideDefault,
        };
      }
      if (isUndetermined(current.value)) {
        return {
          value: undeterminedValue(current.value),
          overlay: false,
          overridden: true,
          ...preOverrideDefault,
        };
      }
      const value =
        target === undefined
          ? current.value
          : toWireValue(current.value, path, wireDeclarationOf(target));
      return {
        value: { kind: 'decided', value },
        overlay: false,
        overridden: true,
        ...preOverrideDefault,
      };
    }
  }
  return {
    value: renderComputedValue(target, state.evaluator.evaluate(rule.expr), path),
    overlay: true,
  };
}

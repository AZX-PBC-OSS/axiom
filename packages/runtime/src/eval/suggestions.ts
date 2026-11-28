import { AxiomError, assertNever } from '../model/errors.js';
import type {
  CompiledField,
  CompiledSuggestion,
  CompiledSuggestionOperation,
  ExprNode,
  FieldRef,
  EvaluatedSuggestion,
  SuggestedOperation,
  WireValue,
} from '../model/types.js';
import { isUndetermined } from '../model/types.js';
import { valueDomainOf } from '../model/domain.js';
import {
  RESERVED_ROW_KEY,
  toWireValue,
  wireDeclarationOf,
  wireDeclarationOfDomain,
} from '../model/wire.js';
import { declarationOf } from './addressing.js';
import { BudgetExceededError } from './budget.js';
import type { Evaluated } from './expr/value.js';
import { withScopedDelivery } from './rule/result.js';
import { noteRowTemplateMemberWalk } from './state/measurement.js';
import type { EvaluationState } from './rule/state.js';

/**
 * The alternatives one owner offers, evaluated against the record and filtered by access,
 * `RULES-6.1.3` and `RULES-7.1.4`.
 *
 * A `validate` rule and a declared option state alternatives in one compiled shape, so they are
 * evaluated here and nowhere else: the operations, the access filter and the row resolution are
 * one contract, and a second walk would let one owner offer a write the other refuses.
 *
 * The answer is data. Nothing is applied, no value is cleared and no second evaluation is
 * started: a host applies exactly the operations of the alternative a person accepted.
 */

/** The reserved row spelling `current`: the row the owner judged, `RULES-6.1.2`. */
const CURRENT_ROW = RESERVED_ROW_KEY;

/**
 * The declared member of one array, by `fieldId`, one index per artifact.
 *
 * A row template names its members and every failing row offers the same alternative, so resolving
 * each name by scanning the declaration list was the template's entries times the array's members,
 * per row. The prepared schema's `fieldById` map is stable for the artifact's lifetime, so the
 * index is keyed by that map and shared by every pass and every session over the artifact.
 */
const MEMBER_INDEXES: WeakMap<
  ReadonlyMap<string, CompiledField>,
  Map<string, ReadonlyMap<string, CompiledField>>
> = new WeakMap();

/** The array's declared members by id, built once per artifact and reused for every template. */
function templateMembers(
  state: EvaluationState,
  fieldId: string,
): ReadonlyMap<string, CompiledField> {
  const byField = state.prepared.fieldById;
  let perArray = MEMBER_INDEXES.get(byField);
  if (perArray === undefined) {
    perArray = new Map();
    MEMBER_INDEXES.set(byField, perArray);
  }
  const cached = perArray.get(fieldId);
  if (cached !== undefined) return cached;
  const members = byField.get(fieldId)?.fields ?? [];
  const index = new Map(members.map((member) => [member.fieldId, member] as const));
  perArray.set(fieldId, index);
  noteRowTemplateMemberWalk(members.length);
  return index;
}

/** How one operation target stands under this evaluation's access answer. */
type TargetAccess = 'writable' | 'read_only' | 'withheld';

/**
 * The alternatives one owner offers, and the cost refusal that stopped them.
 *
 * The refusal is returned rather than parked on module state keyed by the artifact's `suggests`
 * array: it belongs to one evaluation, and a throw between the park and the flush would leave it
 * waiting for the next evaluation of that rule in any session.
 */
export interface EvaluatedAlternatives {
  readonly suggestions: readonly EvaluatedSuggestion[];
  readonly budgetError?: BudgetExceededError;
}

/** Every alternative that survives the filter, in the order the owner declared them. */
export function evaluateSuggestions(
  state: EvaluationState,
  suggestions: readonly CompiledSuggestion[],
  currentRowKey: string | number | undefined,
): EvaluatedAlternatives {
  return withScopedDelivery(
    state,
    () => {
      const evaluated: EvaluatedSuggestion[] = [];
      let budgetError: BudgetExceededError | undefined;
      for (const suggestion of suggestions) {
        // One alternative is one rule-like unit of work. An item rule can fail on every row, so
        // sharing one expression allowance across those rows makes later alternatives disappear
        // after earlier rows spend it. The pass ceiling still bounds all of them.
        const previous = state.evaluator.beginRule();
        let alternative: EvaluatedSuggestion | undefined;
        try {
          alternative = evaluateSuggestion(state, suggestion, currentRowKey);
        } catch (error) {
          if (!(error instanceof BudgetExceededError)) throw error;
          // The owner's decision already stands: the answer was a decided `FAIL` or a decided
          // unavailable code, and only an auxiliary alternative could not be produced. Return the
          // cost refusal once and stop offering alternatives, never rewrite the decision as
          // undecided (`RULES-6.1.3`, `RULES-7.1.4`). An item rule offers the same alternatives
          // for every failing row, so the result builder records it at most once per rule.
          budgetError = error;
          break;
        } finally {
          state.evaluator.endRule(previous);
        }
        if (alternative !== undefined) evaluated.push(alternative);
      }
      return {
        suggestions: evaluated,
        ...(budgetError === undefined ? {} : { budgetError }),
      };
    },
    currentRowKey,
  );
}

/**
 * One alternative, or `undefined` when it must be omitted whole.
 *
 * An omitted alternative is not a refusal to report: a disabled stub naming a withheld target is
 * still an answer about a value the reader may not see, so the alternative is absent rather than
 * present and empty (`RULES-6.1.3`).
 */
function evaluateSuggestion(
  state: EvaluationState,
  suggestion: CompiledSuggestion,
  currentRowKey: string | number | undefined,
): EvaluatedSuggestion | undefined {
  const operations: SuggestedOperation[] = [];
  let readOnly = false;
  for (const operation of suggestion.operations) {
    const target = targetOf(operation, currentRowKey);
    if (target === undefined) return undefined;
    // An append writes a row this record does not hold yet, so it has no key to weigh a member
    // against: every template member is asked field-wide, exactly as the write guard asks it.
    // The report is the stricter surface here. `ACCESS-2.1.6` leaves an apply governed by the
    // container's own access, independently of the row members, so a writable container accepts
    // a row whose member this reader may not see. This check is therefore report policy, not an
    // apply refusal: the report does not offer an alternative that writes a member the reader may
    // not see, even though the container governs the apply.
    const access =
      operation.kind === 'append'
        ? meetTargetAccess(
            targetAccess(state, target),
            rowTemplateAccess(state, operation.fieldId, operation.row),
          )
        : targetAccess(state, target);
    if (access === 'withheld') return undefined;
    if (access === 'read_only') readOnly = true;
    const evaluated = evaluateOperation(
      state,
      operation,
      target,
      suggestion.labelKey,
      currentRowKey,
    );
    if (evaluated === undefined) return undefined;
    operations.push(evaluated);
  }
  return {
    labelKey: suggestion.labelKey,
    operations,
    ...(readOnly ? { disabledReason: 'read_only' } : {}),
  };
}

/**
 * The reference one operation writes, with the symbolic `current` row resolved.
 *
 * `undefined` means the operation names the row its owner judged and this evaluation has no such
 * row: an alternative whose target cannot be named is omitted rather than pointed at row zero.
 */
function targetOf(
  operation: CompiledSuggestionOperation,
  currentRowKey: string | number | undefined,
): FieldRef | undefined {
  if (operation.kind === 'append') return { fieldId: operation.fieldId };
  if (operation.kind === 'removeRow') {
    const rowKey = operation.rowKey === CURRENT_ROW ? currentRowKey : operation.rowKey;
    return rowKey === undefined ? undefined : { fieldId: operation.fieldId, rowKey };
  }
  const ref = operation.ref;
  if (ref.rowKey === undefined) return { fieldId: ref.fieldId };
  if (ref.rowKey !== CURRENT_ROW) return { fieldId: ref.fieldId, rowKey: ref.rowKey };
  return currentRowKey === undefined ? undefined : { fieldId: ref.fieldId, rowKey: currentRowKey };
}

/**
 * How one target stands under this evaluation's access answer, `RULES-6.1.3`.
 *
 * The resolved access is the answer a control was rendered with, and every declaration the target
 * sits under meets, so a member of a record the access answer hides is not writable because its
 * own entry says `read_write`. The window owns that fold: a target the artifact does not declare,
 * one no single declaration path answers, a host redaction and a `read_only`/`write_only` pair
 * that meets to `hidden` all fail closed there rather than in a second reading of the overlay.
 * `write_only` stays writable, because a write to it is exactly what the overlay permits.
 */
function targetAccess(state: EvaluationState, ref: FieldRef): TargetAccess {
  if (!state.prepared.fieldById.has(ref.fieldId)) return 'withheld';
  return state.accessWindow.target(ref);
}

/** The more restrictive of two answers: withheld beats read_only beats writable. */
function meetTargetAccess(left: TargetAccess, right: TargetAccess): TargetAccess {
  switch (left) {
    case 'withheld':
      return 'withheld';
    case 'read_only':
      switch (right) {
        case 'withheld':
          return 'withheld';
        case 'read_only':
        case 'writable':
          return 'read_only';
        default:
          return assertNever(right);
      }
    case 'writable':
      switch (right) {
        case 'withheld':
        case 'read_only':
        case 'writable':
          return right;
        default:
          return assertNever(right);
      }
    default:
      return assertNever(left);
  }
}

/**
 * How the members one `append` template writes stand under this access answer.
 *
 * The new row carries no identity yet, so every member is asked field-wide. A member the
 * artifact does not declare is left to `evaluateRowTemplate`, which omits the alternative when
 * the row is not one the array can hold.
 */
function rowTemplateAccess(
  state: EvaluationState,
  fieldId: string,
  template: Readonly<Record<string, ExprNode>>,
): TargetAccess {
  const members = templateMembers(state, fieldId);
  let resolved: TargetAccess = 'writable';
  for (const memberId of Object.keys(template)) {
    if (!members.has(memberId)) continue;
    resolved = meetTargetAccess(resolved, targetAccess(state, { fieldId: memberId }));
    if (resolved === 'withheld') return resolved;
  }
  return resolved;
}

/** One operation with the concrete values it writes, or `undefined` when it cannot be stated. */
function evaluateOperation(
  state: EvaluationState,
  operation: CompiledSuggestionOperation,
  target: FieldRef,
  labelKey: string,
  currentRowKey: string | number | undefined,
): SuggestedOperation | undefined {
  switch (operation.kind) {
    case 'value': {
      const value = evaluateValue(state, operation.value, target, labelKey);
      return value === undefined ? undefined : { kind: 'value', ref: target, value };
    }
    case 'null':
      return { kind: 'null', ref: target };
    case 'remove':
      return { kind: 'remove', ref: target };
    case 'append': {
      const row = evaluateRowTemplate(state, operation.fieldId, operation.row, labelKey);
      return row === undefined ? undefined : { kind: 'append', fieldId: operation.fieldId, row };
    }
    case 'removeRow': {
      const rowKey = operation.rowKey === CURRENT_ROW ? currentRowKey : operation.rowKey;
      return rowKey === undefined
        ? undefined
        : { kind: 'removeRow', fieldId: operation.fieldId, rowKey };
    }
    default:
      return assertNever(operation);
  }
}

/**
 * The row an `append` adds, member by member, as the wire values the record will hold.
 *
 * A member the array does not declare, or an expression the device cannot state, omits the whole
 * alternative: a row missing a member the record's rows carry is not a row a host can append.
 */
function evaluateRowTemplate(
  state: EvaluationState,
  fieldId: string,
  template: Readonly<Record<string, ExprNode>>,
  labelKey: string,
): Readonly<Record<string, WireValue>> | undefined {
  const members = templateMembers(state, fieldId);
  if (members.size === 0) return undefined;
  const row: Record<string, WireValue> = {};
  for (const [memberId, node] of Object.entries(template)) {
    const member: CompiledField | undefined = members.get(memberId);
    if (member === undefined) return undefined;
    const value = evaluateValue(state, node, { fieldId: memberId }, labelKey);
    if (value === undefined) return undefined;
    row[memberId] = value;
  }
  return row;
}

/**
 * One expression's concrete wire value, or `undefined` when the alternative cannot offer it.
 *
 * Three answers omit the alternative: an expression that raised, one that decided neither way,
 * and one that read a value the report may not state. The last is the access filter rather than a
 * failure: the device may apply what it may read, and it may not quote what it may not.
 *
 * The result is read against the target's own declaration, so a value the record could not hold
 * (a money scale, a quantity unit) omits the alternative instead of shipping it. A cause is not
 * recorded: an alternative is not a decision about the record, and the rule result or the
 * blocker it rides on is already the answer to why none is offered.
 */
function evaluateValue(
  state: EvaluationState,
  node: ExprNode,
  targetRef: FieldRef,
  labelKey: string,
): WireValue | undefined {
  const target = state.prepared.fieldById.get(targetRef.fieldId);
  if (target === undefined) return undefined;
  const mark = state.reader.taintMark();
  const binderMark = state.evaluator.binderTaintMark();
  let evaluated: Evaluated;
  try {
    evaluated = state.evaluator.evaluate(node);
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    // A cost refusal is not an ordinary expression failure. Swallowing it would truncate the
    // alternatives and disguise an over-budget evaluation as an access-filtered one.
    if (error instanceof BudgetExceededError) throw error;
    return undefined;
  }
  if (evaluated.kind === 'absent' || isUndetermined(evaluated.value)) return undefined;
  // A binder reads from the row its owner already read, not through this reader. Its taint mark
  // covers values derived from a withheld record too: `values`, `len` and aggregates can discard
  // the source metadata while retaining an answer the access boundary did not permit.
  if (
    state.evaluator.touchedBinderWithheld(binderMark) ||
    evaluated.withheldMembers !== undefined ||
    evaluated.withheldRows !== undefined ||
    state.reader.taintedSince(mark).length > 0
  ) {
    return undefined;
  }
  try {
    return toWireValue(
      evaluated.value,
      `$.suggestions.${labelKey}.${targetRef.fieldId}`,
      targetWireDeclaration(state, target, targetRef),
    );
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return undefined;
  }
}

/** The declaration a suggested value writes: one top-level array's item, or the target itself. */
function targetWireDeclaration(
  state: EvaluationState,
  target: CompiledField,
  ref: FieldRef,
): ReturnType<typeof wireDeclarationOf> {
  const item = target.items;
  if (
    ref.rowKey !== undefined &&
    item !== undefined &&
    declarationOf(state.compiled, target.fieldId)?.topLevel === true
  ) {
    return wireDeclarationOfDomain(valueDomainOf(item));
  }
  return wireDeclarationOf(target);
}

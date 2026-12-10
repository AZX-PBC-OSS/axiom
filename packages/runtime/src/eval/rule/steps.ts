import type { CompiledField, CompiledRule, FieldRef, Outcome } from '../../model/types.js';
import { DEFERRED } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { LayoutNode, LayoutStep } from '../../model/layout.js';
import { AxiomError, assertNever } from '../../model/errors.js';
import { andAll } from '../../expr/logic.js';
import { isRecord, isWireArray } from '../../model/values.js';
import { rowKeyToken, rowKeyValue, toWireValue, wireDeclarationOf } from '../../model/wire.js';
import { rowKeyOfItem } from '../addressing.js';
import type { Presence } from '../expr/value.js';
import { admissionOutcome, isBlocking } from '../seal.js';
import { evaluateFoldedRule, isRelevantRule } from './execution.js';
import type { EvaluationState } from './state.js';

/**
 * Step-scoped rule folds, `spec/semantics/rules-v1.md` `[RULES-1.1.12]`.
 *
 * Layout is presentation, but a wizard step is also the unit an author groups rules by. A step
 * names a set of field placements, and a rule is *in* that step when the fields it decides are
 * placed there. The index is derived from the artifact once, so a gate item can ask
 * "does every rule in this step pass?" without the author hand-listing rule ids, and the
 * answer cannot drift when a rule is added.
 *
 * A step the artifact does not declare is not a scope: the fold refuses it rather than
 * answering `true` over an empty set, because silence must never read as permission.
 */

interface FoldTarget {
  readonly targetId: string;
  readonly fieldIds: ReadonlySet<string>;
}

const TARGETS: WeakMap<CompiledSchema, ReadonlyMap<string, FoldTarget>> = new WeakMap();

/** Collects every field placement inside one layout subtree, at any nesting depth. */
function collectFields(nodes: readonly LayoutNode[], into: Set<string>): void {
  for (const node of nodes) {
    switch (node.kind) {
      case 'field':
        into.add(node.fieldId);
        break;
      case 'section':
      case 'group':
      case 'step':
      case 'wizard':
        collectFields(node.children, into);
        break;
      default:
        break;
    }
  }
}

/**
 * Every layout node a fold may target, with the fields its subtree places.
 *
 * A wizard step and a section are both addressable: a first-time adopter reaches for a
 * section, and wrapping a form in a one-step wizard purely to get a presence fold is
 * ceremony. A section states its id optionally, so one without an id is not a target — its
 * fields still belong to the enclosing target's fold. A group names no id at all; its fields
 * count towards the section or step that holds it.
 */
function targetIndexOf(compiled: CompiledSchema): ReadonlyMap<string, FoldTarget> {
  const cached = TARGETS.get(compiled);
  if (cached !== undefined) return cached;
  const targets = new Map<string, FoldTarget>();
  const visit = (nodes: readonly LayoutNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'step') {
        const fieldIds = new Set<string>();
        collectFields(node.children, fieldIds);
        targets.set(node.stepId, { targetId: node.stepId, fieldIds });
      }
      if (node.kind === 'section' && node.sectionId !== undefined) {
        // The subtree includes nested sections and groups, so a fold over an outer section
        // covers every field its inner sections place.
        const fieldIds = new Set<string>();
        collectFields(node.children, fieldIds);
        targets.set(node.sectionId, { targetId: node.sectionId, fieldIds });
      }
      if (node.kind === 'section' || node.kind === 'group' || node.kind === 'step') {
        visit(node.children);
      }
      if (node.kind === 'wizard') visit(node.children);
    }
  };
  visit(compiled.layout ?? []);
  TARGETS.set(compiled, targets);
  return targets;
}

/** Whether one rule decides any field a step places. */
function ruleIsInStep(step: FoldTarget, rule: CompiledRule): boolean {
  if (rule.fieldIds !== undefined)
    return rule.fieldIds.some((fieldId) => step.fieldIds.has(fieldId));
  return rule.fieldId !== undefined && step.fieldIds.has(rule.fieldId);
}

function stepOf(compiled: CompiledSchema, targetId: string, op: string): FoldTarget {
  const step = targetIndexOf(compiled).get(targetId);
  if (step === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${op} names layout target ${JSON.stringify(targetId)}, which this artifact does not declare`,
      targetId,
    );
  }
  return step;
}

/** Every rule in one step, in declaration order, excluding the rule that is asking. */
export function rulesInStep(
  compiled: CompiledSchema,
  stepId: string,
  asking: CompiledRule | undefined,
  op: string,
): readonly CompiledRule[] {
  const step = stepOf(compiled, stepId, op);
  return (compiled.rules ?? []).filter((rule) => rule !== asking && ruleIsInStep(step, rule));
}

/** One rule's folded outcome across every row it produced. */
function foldOf(state: EvaluationState, rule: CompiledRule): Outcome {
  return andAll(evaluateFoldedRule(state, rule).results.map((result) => result.status));
}

/** One rule's folded *admission* outcome across every row it produced, `RULES-1.1.5`. */
function admissionOf(state: EvaluationState, rule: CompiledRule): Outcome {
  return andAll(evaluateFoldedRule(state, rule).results.map(admissionOutcome));
}

/**
 * `rule_ok_in(stepId)`: every rule the step places passes its admission question.
 *
 * Zero rules is `PASS`, the same empty fold `no_blocking` states. A rule the step gate itself
 * is (the asking rule) is excluded, because its outcome does not exist until the fold answers.
 * A `visible`, `required` or `enabled` `FAIL` is the branch in which that rule's condition does
 * not apply — the field is hidden, nothing is required, the control is read-only — so it
 * contributes `PASS`. Every real wizard step holds one of those conditions, and folding them
 * as failures made a complete step permanently unpassable (`RULES-1.1.5`, `RULES-2.1.10`).
 */
export function outcomeOfStep(state: EvaluationState, stepId: string, op: string): Outcome {
  const rules = rulesInStep(state.compiled, stepId, state.currentRule, op);
  return andAll(
    rules.filter((rule) => isRelevantRule(state, rule)).map((rule) => admissionOf(state, rule)),
  );
}

/**
 * `no_blocking_in(stepId)`: no `block`-severity rule the step places blocks.
 *
 * The same classification the report status folds (`[RULES-1.1.9]`): a `FAIL` that states a
 * branch blocks nothing, while an undecided result blocks because nothing was decided.
 */
export function noBlockingIn(state: EvaluationState, stepId: string, op: string): boolean {
  for (const rule of rulesInStep(state.compiled, stepId, state.currentRule, op)) {
    if ((rule.severity ?? 'block') !== 'block') continue;
    if (!isRelevantRule(state, rule)) continue;
    if (evaluateFoldedRule(state, rule).results.some(isBlocking)) return false;
  }
  return true;
}

/**
 * Maps one target's presence to the four-state outcome `required_in` folds, agreeing with
 * `requiredStatus` in `eval/state/field-state.ts`.
 */
function presenceOutcome(state: EvaluationState, presence: Presence, ref: FieldRef): Outcome {
  switch (presence) {
    case 'present':
    case 'unreadable':
      return 'PASS';
    case 'absent':
    case 'null':
      if (state.accessWindow.mayFill(ref)) return 'FAIL';
      state.reader.noteDeferredInput();
      return 'DEFERRED';
    case 'redacted':
      state.reader.noteDeferredInput();
      return 'DEFERRED';
    case 'undetermined':
      return 'UNKNOWN';
    default:
      return assertNever(presence);
  }
}

/** The member name an item-scoped required rule constrains. */
function requiredMember(rule: CompiledRule): string | undefined {
  return rule.scope === 'item' ? rule.targetFieldId : rule.fieldId;
}

/** Locates a target member inside an array's row declaration, descending into nested records. */
function findRowMember(
  members: readonly CompiledField[],
  targetId: string,
  prefix: readonly string[] = [],
): { readonly field: CompiledField; readonly path: readonly string[] } | undefined {
  for (const candidate of members) {
    const nextPath = [...prefix, candidate.fieldId];
    if (candidate.fieldId === targetId) return { field: candidate, path: nextPath };
    if (candidate.primitive === 'record' && candidate.fields !== undefined) {
      const nested = findRowMember(candidate.fields, targetId, nextPath);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

/** Reads a raw value along `segments` without triggering access denials. */
function rawAt(values: unknown, segments: readonly string[]): unknown {
  let current: unknown = values;
  for (const segment of segments) {
    if (!isRecord(current)) return undefined;
    if (!Object.hasOwn(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

/**
 * Presence metadata for one row member of an array, answered without reading the value through
 * the access-denied value path. Matches `presenceOfField` in `eval/state/field-state.ts`.
 */
function itemMemberPresence(
  state: EvaluationState,
  memberField: CompiledField,
  rowPath: readonly string[],
  item: unknown,
  rowKey: string | number,
): Presence {
  if (state.accessWindow.isRedacted({ fieldId: memberField.fieldId, rowKey })) {
    state.reader.noteRedactedInput();
    return 'redacted';
  }
  const computed =
    state.computed.getRow(memberField.fieldId, rowKey) ?? state.computed.get(memberField.fieldId);
  if (computed !== undefined) {
    if (computed.kind === 'undetermined') {
      return computed.sentinel === DEFERRED ? 'redacted' : 'undetermined';
    }
    return computed.value === null ? 'null' : 'present';
  }
  let current: unknown = item;
  for (const segment of rowPath) {
    if (!isRecord(current)) return 'absent';
    if (!Object.hasOwn(current, segment)) return 'absent';
    current = current[segment];
    if (current === undefined) return 'undetermined';
  }
  if (current === null) return 'null';
  try {
    toWireValue(current, `$.values.${rowPath.join('.')}`, wireDeclarationOf(memberField));
    return 'present';
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return 'undetermined';
  }
}

/**
 * `required_in(stepId)`: every requirement the step's `required` rules state is satisfied.
 *
 * `required` is a condition, not a presence test (`[RULES-2.1.5]`), so the fold reads both: a
 * rule whose condition is `PASS` requires its target, and the target then has to hold a value.
 * An undecided condition is `FAIL` (an unreadable condition must never present as a satisfied
 * requirement), a rule that decided `FAIL` requires nothing, and a fired target's presence folds
 * across all four states (`PASS`, `FAIL`, `DEFERRED`, `UNKNOWN`) to agree with field-state
 * derivation.
 *
 * This is the one foldable form of `required`: a gate can ask it once for a whole step instead
 * of listing each `required` rule id, and a rule added to the step is weighed without editing
 * the gate.
 */
export function requiredIn(state: EvaluationState, stepId: string, op: string): Outcome {
  const outcomes: Outcome[] = [];
  for (const rule of rulesInStep(state.compiled, stepId, state.currentRule, op)) {
    if (rule.kind !== 'required') continue;
    // A requirement whose target is not on the form is not a requirement the respondent can
    // satisfy, so it does not contribute to the step's fold.
    if (!isRelevantRule(state, rule)) continue;
    outcomes.push(requiredRuleOutcome(state, rule));
  }
  return andAll(outcomes);
}

/**
 * The record's own row keys for an item rule whose public results may not spell them.
 *
 * This identity stays inside the fold: it matches each result to the row whose presence it judged,
 * and never reaches the report. `undefined` means the rows are genuinely unaddressable, rather
 * than merely unquotable.
 */
function internalItemRowKeys(
  state: EvaluationState,
  rule: CompiledRule,
): readonly (string | number)[] | undefined {
  const arrayId = rule.fieldId;
  if (arrayId === undefined) return undefined;
  // A container the host redacted or that this tier cannot read answers whole-array DEFERRED or
  // UNKNOWN rather than per-row results; never rewrite that whole-array outcome with a synthetic
  // row key on a 1-row list.
  if (state.accessWindow.isRedacted({ fieldId: arrayId })) return undefined;
  if (!state.accessWindow.mayReadOwn(arrayId)) return undefined;
  const arrayPath = state.reader.declarationPathOf(arrayId);
  const walked = state.reader.walked(arrayPath);
  if (
    walked !== undefined &&
    walked.declared.some((id) => id !== arrayId && !state.reader.isReadable({ fieldId: id }))
  ) {
    return undefined;
  }
  const field = state.reader.index.fieldsByPath.get(arrayPath);
  if (field === undefined || field.primitive !== 'array') return undefined;
  const computed = state.computed.get(arrayId);
  let rows: readonly unknown[];
  if (computed === undefined) {
    const raw = rawAt(state.input.values, arrayPath.split('.'));
    if (!Array.isArray(raw)) return undefined;
    rows = raw;
  } else {
    if (computed.kind === 'undetermined' || !isWireArray(computed.value)) return undefined;
    rows = computed.value;
  }
  const manifest = state.reader.index.assignedRowKeys?.(field.fieldId);
  const naturalKeyId = field.rowKey?.mode === 'natural' ? field.rowKey.fieldId : undefined;
  const fieldKeyComputed =
    naturalKeyId === undefined ? undefined : state.computed.get(naturalKeyId);
  const keys: (string | number)[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < rows.length; index += 1) {
    let key = rowKeyOfItem(field, rows, index, manifest);
    if (naturalKeyId !== undefined) {
      const rowKeyComputed =
        key === undefined ? undefined : state.computed.getRow(naturalKeyId, key);
      const effectiveComputed = rowKeyComputed ?? fieldKeyComputed;
      if (effectiveComputed !== undefined) {
        if (effectiveComputed.kind === 'undetermined') return undefined;
        key = rowKeyValue(effectiveComputed.value);
      }
    }
    if (key === undefined) return undefined;
    const token = rowKeyToken(key);
    if (seen.has(token)) return undefined;
    seen.add(token);
    keys.push(key);
  }
  return keys;
}

/** One `required` rule's folded presence outcome across its target or every fired row. */
function requiredRuleOutcome(state: EvaluationState, rule: CompiledRule): Outcome {
  const member = requiredMember(rule);
  if (rule.scope !== 'item') {
    const status = foldOf(state, rule);
    if (status === 'FAIL') return 'PASS';
    if (status === 'DEFERRED') {
      state.reader.noteDeferredInput();
      return 'DEFERRED';
    }
    if (status !== 'PASS') return 'FAIL';
    if (member === undefined) return 'PASS';
    const path = state.reader.declarationPathOf(member);
    return presenceOutcome(state, state.reader.presence(path), { fieldId: member });
  }
  const reported = evaluateFoldedRule(state, rule).results;
  if (reported.length === 0) return 'PASS';
  let results = reported;
  if (member !== undefined && reported.some((result) => result.rowKey === undefined)) {
    const internalKeys = internalItemRowKeys(state, rule);
    if (internalKeys?.length === reported.length) {
      results = reported.map((result, index) => {
        const rowKey = internalKeys[index];
        return result.rowKey === undefined && rowKey !== undefined ? { ...result, rowKey } : result;
      });
    }
  }
  if (results.some((result) => result.rowKey === undefined)) {
    const status = andAll(results.map((result) => result.status));
    if (status === 'FAIL') return 'PASS';
    if (status === 'DEFERRED') {
      if (rule.fieldId !== undefined && state.accessWindow.isRedacted({ fieldId: rule.fieldId })) {
        state.reader.noteRedactedInput();
      }
      state.reader.noteDeferredInput();
      return 'DEFERRED';
    }
    return status === 'PASS' ? 'PASS' : 'FAIL';
  }
  const outcomes: Outcome[] = [];
  const firedRows = new Set<string>();
  for (const result of results) {
    if (result.status === 'FAIL') continue;
    if (result.status === 'DEFERRED') {
      state.reader.noteDeferredInput();
      outcomes.push('DEFERRED');
      continue;
    }
    if (result.status !== 'PASS' || result.rowKey === undefined) return 'FAIL';
    firedRows.add(rowKeyToken(result.rowKey));
  }
  if (firedRows.size === 0) return andAll(outcomes);
  if (member === undefined) return andAll(outcomes);
  const arrayId = rule.fieldId;
  if (arrayId === undefined) return andAll(outcomes);
  if (state.accessWindow.isRedacted({ fieldId: arrayId })) {
    state.reader.noteDeferredInput();
    state.reader.noteRedactedInput();
    outcomes.push('DEFERRED');
    return andAll(outcomes);
  }
  const arrayPath = state.reader.declarationPathOf(arrayId);
  const field = state.reader.index.fieldsByPath.get(arrayPath);
  if (field === undefined || field.primitive !== 'array') return 'UNKNOWN';
  const located = findRowMember(field.fields ?? [], member);
  if (located === undefined) return 'UNKNOWN';
  const computedArray = state.computed.get(arrayId);
  let rows: readonly unknown[];
  if (computedArray !== undefined) {
    if (computedArray.kind === 'undetermined') {
      if (computedArray.sentinel === DEFERRED) {
        state.reader.noteDeferredInput();
        outcomes.push('DEFERRED');
      } else {
        outcomes.push('UNKNOWN');
      }
      return andAll(outcomes);
    }
    if (!isWireArray(computedArray.value)) return 'UNKNOWN';
    rows = computedArray.value;
  } else {
    const rawArray = rawAt(state.input.values, arrayPath.split('.'));
    if (!Array.isArray(rawArray)) return 'UNKNOWN';
    rows = rawArray;
  }
  const manifest = state.reader.index.assignedRowKeys?.(field.fieldId);
  for (const [index, item] of rows.entries()) {
    const rowKey = rowKeyOfItem(field, rows, index, manifest);
    if (rowKey === undefined) {
      outcomes.push('UNKNOWN');
      continue;
    }
    if (!firedRows.has(rowKeyToken(rowKey))) continue;
    const presence = itemMemberPresence(state, located.field, located.path, item, rowKey);
    outcomes.push(presenceOutcome(state, presence, { fieldId: located.field.fieldId, rowKey }));
  }
  return andAll(outcomes);
}

/** One step's or section's field placements, for a caller that must name them without a rule. */
export function stepFieldsOf(compiled: CompiledSchema, stepId: string): readonly string[] {
  return [...(targetIndexOf(compiled).get(stepId)?.fieldIds ?? [])];
}

/** The `LayoutStep` one id names, when the artifact places it. */
export function declaredStep(compiled: CompiledSchema, stepId: string): LayoutStep | undefined {
  const visit = (nodes: readonly LayoutNode[]): LayoutStep | undefined => {
    for (const node of nodes) {
      if (node.kind === 'step' && node.stepId === stepId) return node;
      const children =
        node.kind === 'section' ||
        node.kind === 'group' ||
        node.kind === 'step' ||
        node.kind === 'wizard'
          ? node.children
          : [];
      const found = visit(children);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return visit(compiled.layout ?? []);
}

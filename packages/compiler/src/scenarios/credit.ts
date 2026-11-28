import {
  andAll,
  assertNever,
  permitsUserWrite,
  rowKeyToken,
  ruleTargets,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledRule,
  FormFieldState,
  FormRowState,
  FormSnapshot,
  Observation,
  RuleResult,
} from '@azx-pbc/axiom-runtime';
import { branchCredit } from './branch.js';
import type { ScenarioAssertion } from './document.js';
import { hasEngineError, itemOf, resultsOf, ruleOf, writerOf } from './evidence.js';
import type { ScenarioFacts } from './evidence.js';
import type { AssertionCredit, CoverageSubject, CreditRefusal } from './report.js';

/**
 * What a passing assertion is evidence of, and what it is worth when it proves nothing.
 *
 * Credit exists because a true statement about a form is not automatically evidence about a
 * rule: a `SCREEN_REFER` asserted on a rule that never ran, a default the record overrode, a
 * field hidden by its access state, or an item rule over no rows all read as a pass while
 * proving nothing. Every refusal is named, so a publisher reads a reason rather than a green
 * run, and `fired` is the runtime's own firing table rather than a second answer.
 *
 * An expectation about a field's derived state is evidence when exactly one rule of that kind can
 * have produced it: a `required` assertion is the consequence a `required` rule exists to have,
 * so it proves the branch that rule took (`RULES-3.1.2`), exactly as a hidden field proves a
 * `visible` rule refused it. Where two rules, a cascade or the access answer could also explain
 * the pass, the assertion is ambiguous and earns nothing.
 */

/** The credit a passing assertion earns. Never called for a failed one: a contradiction is no evidence. */
export function creditOf(facts: ScenarioFacts, assertion: ScenarioAssertion): AssertionCredit {
  switch (assertion.kind) {
    case 'rule':
      return ruleCredit(facts, assertion.ruleId, assertion.rowKey, assertion.observation);
    case 'gateItem':
      return itemCredit(facts, assertion.ruleId, assertion.itemId);
    case 'computed':
      return computedCredit(facts, assertion.fieldId);
    case 'fieldHidden':
      return hiddenCredit(facts, assertion.fieldId);
    case 'fieldVisible':
      return consequenceCredit(facts, 'visible', assertion.fieldId, undefined, true);
    case 'fieldRequired':
    case 'fieldMissingRequired':
      return consequenceCredit(facts, 'required', assertion.fieldId, undefined, true);
    case 'fieldDisabled':
      return disabledCredit(facts, assertion.fieldId);
    case 'rowFact':
      return rowFactCredit(facts, assertion);
    // Expectations about the form as a whole, a gate, a screen or the submission answer a question
    // no one rule owns, so they are never credit for one.
    case 'ready':
    case 'gateStatus':
    case 'gateOutcome':
    case 'gateUndeterminedItem':
    case 'screenOutcome':
    case 'screenReason':
    case 'exportIncludes':
    case 'exportExcludes':
    case 'exportValue':
    case 'exportRefused':
      return notCausal();
    default:
      return assertNever(assertion);
  }
}

/**
 * Whether a passing assertion about one rule is evidence.
 *
 * Only a rule the device actually evaluated can prove it fired: an item-scoped rule that decided
 * no row, a rule the device deferred, and a rule that raised `ENGINE_ERROR` all leave the claim
 * unproven even when the expected outcome is the one they reported.
 */
function ruleCredit(
  facts: ScenarioFacts,
  ruleId: string,
  rowKey: string | number | undefined,
  observation: Observation,
): AssertionCredit {
  const rule = ruleOf(facts, ruleId);
  const results = resultsOf(facts, ruleId).filter(
    (result) => rowKey === undefined || result.rowKey === rowKey,
  );
  const subject: CoverageSubject = {
    kind: 'rule',
    ruleId,
    ...(rowKey === undefined ? {} : { rowKey }),
  };
  if (results.length === 0) return refused('no_rows');
  // A rule the artifact does not declare cannot have been evaluated, so its observation is not
  // evidence about a firing table. References refuse such an assertion before a run; this is a
  // hand-assembled artifact's shape.
  if (rule === undefined) return refused('ambiguous');
  if (hasEngineError(facts, ruleId)) return refused('engine_error');
  if (overrideKeptValue(rule, results, facts.computed)) return refused('override');
  const branch = branchCredit(rule.kind, observation);
  return branch.coverageEligible
    ? { coverageEligible: true, subject, fired: branch.fired }
    : refused(branch.refusal);
}

/** Whether a passing gate item assertion is evidence about that item. */
function itemCredit(facts: ScenarioFacts, ruleId: string, itemId: string): AssertionCredit {
  // The judgement refuses an item the report does not state, so a passing assertion has one.
  const item = itemOf(facts, ruleId, itemId);
  if (item === undefined) return refused('ambiguous');
  if (hasEngineError(facts, ruleId) || hasEngineError(facts, item.ruleId ?? '')) {
    return refused('engine_error');
  }
  const branch = branchCredit('gate', { kind: 'outcome', outcome: item.status });
  return branch.coverageEligible
    ? {
        coverageEligible: true,
        subject: { kind: 'gateItem', ruleId, itemId },
        fired: branch.fired,
      }
    : refused(branch.refusal);
}

/**
 * Whether a computed value is evidence that its writer produced it.
 *
 * A `defaultCompute` keeps a stored value while an override is active and reports it as its own
 * result; that value is the record's, not the rule's, so the assertion proves nothing about the
 * rule. The writer's own overlay entry is the one fact that distinguishes the two, so it decides.
 *
 * The branch comes from the writer's own result rather than from the assertion: a writer that
 * produced a value fires, and one that reported `UNKNOWN` writes `null` under the non-firing
 * case (`RULES-2.1.7`), so asserting the `null` it wrote is evidence of that branch and not of a
 * produced value.
 */
function computedCredit(facts: ScenarioFacts, fieldId: string): AssertionCredit {
  const writer = writerOf(facts, fieldId);
  if (writer === undefined) return refused('ambiguous');
  const results = resultsOf(facts, writer.ruleId);
  if (overrideKeptValue(writer, results, facts.computed)) return refused('override');
  if (hasEngineError(facts, writer.ruleId)) return refused('engine_error');
  if (results.length === 0) return refused('no_rows');
  const branch = branchCredit(writer.kind, {
    kind: 'outcome',
    outcome: andAll(results.map((result) => result.status)),
  });
  if (!branch.coverageEligible) return refused(branch.refusal);
  return {
    coverageEligible: true,
    subject: { kind: 'rule', ruleId: writer.ruleId },
    fired: branch.fired,
  };
}

/**
 * Whether a default writer's passing result is the stored value an active override kept.
 *
 * Only a decided result can be an override, and only the writer's own overlay entry proves the
 * rule produced it. Item writers carry one entry per row, so a folded assertion loses credit when
 * any row it folds kept the submitted value instead.
 *
 * The vector path reads the same answer, so a vector whose expected value equals a kept stored
 * value earns no firing credit either.
 */
export function overrideKeptValue(
  rule: CompiledRule,
  results: readonly RuleResult[],
  computed: FormSnapshot['computed'],
): boolean {
  if (rule.kind !== 'defaultCompute') return false;
  return results.some((result) => {
    if (result.status !== 'PASS') return false;
    if (rule.scope === 'item') {
      return (
        result.rowKey === undefined ||
        computed.getRow(rule.targetFieldId ?? '', result.rowKey) === undefined
      );
    }
    return computed.get(rule.fieldId ?? '') === undefined;
  });
}

/**
 * Whether one hidden field is evidence that a `visible` rule refused it.
 *
 * A field can be hidden by an access state, by a container above it, or by any of several rules
 * that name it, and a cascade is not a witness for the rule nearest the field. So the only causal
 * hide is one direct `visible` rule that decided `FAIL` on an accessible, otherwise visible field;
 * anything else is ambiguous and earns nothing.
 */
function hiddenCredit(facts: ScenarioFacts, fieldId: string): AssertionCredit {
  const field = facts.fields.get(fieldId);
  if (field === undefined) return refused('ambiguous');
  if (field.access === 'hidden') return refused('ambiguous');
  if (hasHiddenAncestor(facts.fields, field)) return refused('ambiguous');
  const direct = (facts.compiled.rules ?? []).filter(
    (rule) => rule.kind === 'visible' && ruleTargets(rule).includes(field.fieldId),
  );
  const only = direct.length === 1 ? direct[0] : undefined;
  if (only === undefined) return refused('ambiguous');
  return consequenceCredit(facts, 'visible', field.fieldId, undefined, false);
}

/**
 * Whether one disabled field is evidence that an `enabled` rule refused it.
 *
 * A field is disabled without any rule when the record permits no user write, so only a writable
 * field's disable can be the rule's work. With that established, `consequenceCredit` still refuses
 * the fact when the one `enabled` rule passed: it then names no rule's refusal.
 */
function disabledCredit(facts: ScenarioFacts, fieldId: string): AssertionCredit {
  const field = facts.fields.get(fieldId);
  if (field === undefined || !field.writable) return refused('ambiguous');
  return consequenceCredit(facts, 'enabled', fieldId, undefined, false);
}

/**
 * What one rule's own result says about the branch it took, for a consequence it decided.
 *
 * `undefined` when no single rule can have decided the field or row: none of that kind, more
 * than one, or an item-scoped rule that addressed no row. The branch is `branchCredit`'s, so a
 * deferral or an engine error is refused here with the refusal the same fact earns for an
 * explicit rule assertion.
 *
 * A field's own entry is decided by its non-item rules: `visible` and `enabled` never read an
 * item rule, and a field-level `required` folds item rows without naming which one. So a
 * field-level fact (`rowKey` absent) is attributed to non-item rules only, while one row's fact is
 * decided by its own row — an item rule for that row, or a non-item rule that reaches every row.
 */
type DecidedBranch =
  | { readonly kind: 'decided'; readonly ruleId: string; readonly fired: boolean }
  | { readonly kind: 'refused'; readonly refusal: CreditRefusal };

function decidedBranch(
  facts: ScenarioFacts,
  kind: 'visible' | 'required' | 'enabled',
  fieldId: string,
  rowKey: string | number | undefined,
): DecidedBranch {
  const candidates = (facts.compiled.rules ?? []).filter(
    (rule) =>
      rule.kind === kind &&
      (rule.scope === 'item'
        ? rowKey !== undefined && rule.targetFieldId === fieldId
        : ruleTargets(rule).includes(fieldId)),
  );
  if (candidates.length !== 1) return refusedBranch('ambiguous');
  const rule = candidates[0];
  if (rule === undefined) return refusedBranch('ambiguous');
  if (hasEngineError(facts, rule.ruleId)) return refusedBranch('engine_error');
  const status =
    rule.scope === 'item'
      ? rowKey === undefined
        ? undefined
        : rowStatus(facts, rule, rowKey)
      : foldedStatus(facts, rule);
  if (status === undefined) return refusedBranch('no_rows');
  const branch = branchCredit(kind, { kind: 'outcome', outcome: status });
  return branch.coverageEligible
    ? { kind: 'decided', ruleId: rule.ruleId, fired: branch.fired }
    : refusedBranch(branch.refusal);
}

/**
 * A non-item rule's single answer.
 *
 * Such a rule reports one result for its target, so the fold is that result — and an empty
 * fold is `PASS`, which is why no result at all is `undefined` rather than a vacuous firing.
 */
function foldedStatus(facts: ScenarioFacts, rule: CompiledRule): RuleResult['status'] | undefined {
  const results = resultsOf(facts, rule.ruleId);
  if (results.length === 0) return undefined;
  return andAll(results.map((result) => result.status));
}

/** One row's own answer, matched by the wire-typed key so `1` and `"1"` name different rows. */
function rowStatus(
  facts: ScenarioFacts,
  rule: CompiledRule,
  rowKey: string | number,
): RuleResult['status'] | undefined {
  const token = rowKeyToken(rowKey);
  return resultsOf(facts, rule.ruleId).find(
    (result) => result.rowKey !== undefined && rowKeyToken(result.rowKey) === token,
  )?.status;
}

/**
 * Credit for an assertion about a field state one rule's branch decides.
 *
 * `branch` is the branch the assertion states, or `undefined` when the fact follows from either
 * branch. A rule that took the other branch cannot have produced the asserted consequence on its
 * own, so the pass came from something else and earns nothing.
 */
function consequenceCredit(
  facts: ScenarioFacts,
  kind: 'visible' | 'required' | 'enabled',
  fieldId: string,
  rowKey: string | number | undefined,
  branch: boolean | undefined,
): AssertionCredit {
  const decision = decidedBranch(facts, kind, fieldId, rowKey);
  if (decision.kind === 'refused') return refused(decision.refusal);
  if (branch !== undefined && decision.fired !== branch) return refused('ambiguous');
  return {
    coverageEligible: true,
    subject:
      rowKey === undefined
        ? { kind: 'rule', ruleId: decision.ruleId }
        : { kind: 'rule', ruleId: decision.ruleId, rowKey },
    fired: decision.fired,
  };
}

/**
 * Credit for one row's stated fact.
 *
 * `required` and `enabled` state the branch that rule took; `missingRequired: missing` states a
 * requirement that held, while `satisfied` states only that the recorded value is present — a
 * fact both branches admit, so the rule's own result decides which branch it proved. `fillable`
 * follows visibility, enablement, writability and writers together, so no one rule owns it.
 */
function rowFactCredit(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'rowFact' }>,
): AssertionCredit {
  const row = rowOf(facts, assertion.fieldId, assertion.rowKeyText);
  if (row === undefined) return refused('ambiguous');
  switch (assertion.fact) {
    case 'fillable':
      return notCausal();
    case 'required': {
      if (typeof assertion.expected !== 'boolean') return refused('ambiguous');
      return consequenceCredit(
        facts,
        'required',
        assertion.fieldId,
        row.rowKey,
        assertion.expected,
      );
    }
    case 'enabled': {
      if (typeof assertion.expected !== 'boolean') return refused('ambiguous');
      // A row this device may not write is not enabled whatever its rules say, so the fact
      // cannot witness the rule.
      if (!permitsUserWrite(row.access)) return refused('ambiguous');
      return consequenceCredit(facts, 'enabled', assertion.fieldId, row.rowKey, assertion.expected);
    }
    case 'missingRequired': {
      const { expected } = assertion;
      if (expected === 'undetermined') return refused('ambiguous');
      return consequenceCredit(
        facts,
        'required',
        assertion.fieldId,
        row.rowKey,
        expected === 'missing' ? true : undefined,
      );
    }
    default:
      return assertNever(assertion.fact);
  }
}

/** The one row an assertion's authored key text names. */
function rowOf(
  facts: ScenarioFacts,
  fieldId: string,
  rowKeyText: string,
): FormRowState | undefined {
  const matches = (facts.fields.get(fieldId)?.rows ?? []).filter(
    (row) => String(row.rowKey) === rowKeyText,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function refusedBranch(refusal: CreditRefusal): DecidedBranch {
  return { kind: 'refused', refusal };
}

/**
 * Whether a container above the field is itself hidden, which hides the field with it.
 *
 * A record member's value path ends at its own id, so its ancestors are the path before it. An
 * item member holds one value per row rather than one at its own path, so the path it carries is
 * its container chain and every entry is an ancestor — including the list that holds it.
 */
function hasHiddenAncestor(
  fields: ReadonlyMap<string, FormFieldState>,
  field: FormFieldState,
): boolean {
  const ownValue = field.path.at(-1) === field.fieldId;
  for (const ancestorId of ownValue ? field.path.slice(0, -1) : field.path) {
    const ancestor = fields.get(ancestorId);
    if (ancestor !== undefined && !ancestor.visible) return true;
  }
  return false;
}

function refused(refusal: CreditRefusal): AssertionCredit {
  return { coverageEligible: false, refusal };
}

/** A passing assertion that says nothing about one rule's work. */
function notCausal(): AssertionCredit {
  return refused('not_causal');
}

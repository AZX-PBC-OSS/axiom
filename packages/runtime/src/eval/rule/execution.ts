import { andAll } from '../../expr/logic.js';
import { compareCodePoints } from '../../expr/strings.js';
import { effectiveTier } from '../../model/access.js';
import { AxiomError, assertNever } from '../../model/errors.js';
import type {
  CompiledRule,
  Diagnostic,
  ExprNode,
  Outcome,
  RuleResult,
  ScreenReason,
  Severity,
} from '../../model/types.js';
import { DEFERRED, UNKNOWN } from '../../model/types.js';
import type { BudgetExceededError } from '../budget.js';
import { isRuleKind } from '../firing.js';
import { gateStatusUnderPolicy } from '../gate.js';
import type { Evaluated } from '../expr/value.js';
import { foldScreen, screenStatus } from '../report/fold.js';
import { isBlocking } from '../seal.js';
import { markComputedUndetermined, prepareWriters, resolveWriter } from './compute.js';
import { clearRow, restoreRow, saveRow } from './current-row.js';
import { writtenDeliverable } from './delivery.js';
import { recordDiagnostic, recordEngineError } from './diagnostics.js';
import { ruleAlternatives } from './alternatives.js';
import { deferredGate, gateItem } from './gate.js';
import { evaluateItemRule } from './item.js';
import {
  baseResult,
  computedUndetermined,
  failedResult,
  fieldRefsOf,
  NO_PARAMS,
  outcomeResult,
  paramsMembers,
  paramsOf,
  recordAlternativeBudget,
  resolvedMessageKey,
  withScopedQuote,
} from './result.js';
import type { ParamsEvaluation, PayloadOwner, RuleBody } from './result.js';
import { deferredScreen, derivedScreenReasons, screenReasons } from './screen.js';
import type { EvaluationState, RuleEvaluation } from './state.js';
import type { EvaluatedAlternatives } from '../suggestions.js';

/** The owner a rule's message payload belongs to, so a dropped payload is attributed to it. */
function rulePayloadOwner(rule: CompiledRule): PayloadOwner {
  return { ruleId: rule.ruleId, at: `$.rules.${rule.ruleId}.params` };
}

/**
 * One rule evaluated once for this report. `rule_ok` can ask about a rule declared later,
 * so a rule's evaluation is memoised by identity and re-entering one in progress fails
 * closed rather than recursing.
 */
export function evaluateRuleOnce(state: EvaluationState, rule: CompiledRule): RuleEvaluation {
  const cached = state.ruleOutcomes.get(rule);
  if (cached !== undefined) return cached;
  if (state.rulesInProgress.has(rule)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `rule ${rule.ruleId} reads its own outcome through rule_ok`,
      rule.ruleId,
    );
  }
  state.rulesInProgress.add(rule);
  // Counted here rather than after the body: a rule that raised still spent an evaluation, and
  // a pass trace that only counted successes would understate the work an artifact did.
  state.onRuleEvaluated?.(rule.ruleId);
  const previousRule = state.currentRule;
  const previousRow = saveRow(state);
  const previousDiagnostics = state.currentDiagnostics;
  // Each rule spends its own node allowance: twelve item rules over thirty thousand rows
  // must not charge the twelfth to the first. A nested rule (`rule_ok`, `is_relevant`)
  // starts its own allowance and restores this one when it returns.
  const previousSpend = state.evaluator.beginRule();
  const recorded: Diagnostic[] = [];
  state.currentRule = rule;
  state.reader.enterRule(rule.ruleId);
  state.currentDiagnostics = recorded;
  // The row in force belongs to the item-scope rule that was being evaluated, not to this
  // one: a rule evaluated because another rule asked about it (`rule_ok`, `is_relevant`)
  // reports its own scope's row, which for every other scope is none.
  // An item-scope rule sets the row it is working on itself.
  clearRow(state);
  const redactedMark = state.reader.redactedMark();
  try {
    const evaluated = evaluateRuleSafely(state, rule);
    const recordedEvaluation: RuleEvaluation = state.reader.redactedSince(redactedMark)
      ? { ...evaluated, redacted: true }
      : evaluated;
    state.ruleOutcomes.set(rule, recordedEvaluation);
    state.ruleDiagnostics.set(rule.ruleId, recorded);
    return recordedEvaluation;
  } finally {
    state.currentRule = previousRule;
    restoreRow(state, previousRow);
    state.currentDiagnostics = previousDiagnostics;
    state.reader.enterRule(previousRule?.ruleId);
    state.evaluator.endRule(previousSpend);
    state.rulesInProgress.delete(rule);
  }
}

function evaluateRuleSafely(state: EvaluationState, rule: CompiledRule): RuleEvaluation {
  try {
    const evaluated = evaluateRule(state, rule);
    // Report entries are the pass's other bounded allocation: `rules × rows`. The count is
    // recorded only once a rule has actually produced its results, so a rule that raised does
    // not leave a charge for entries no report will carry. The ceiling is pass-wide, so a later
    // rule cannot spend what an earlier one already committed.
    state.evaluator.spendDecisions(
      evaluated.results.length,
      rule.scope === 'item' ? 'item rule' : 'rule',
    );
    return evaluated;
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    // A whole-rule refusal has no row entry to record. A compute still owns its target, so
    // mark it undetermined here rather than letting a later read fall back to the submission.
    if (rule.kind === 'compute') markComputedUndetermined(state, rule, UNKNOWN);
    state.reader.noteDecisionError();
    recordEngineError(state, rule.ruleId, error);
    return { results: [failedResult(state, rule)] };
  }
}

function evaluateRule(state: EvaluationState, rule: CompiledRule): RuleEvaluation {
  // A verification the artifact does not describe is refused rather than evaluated: a
  // hand-built rule can compare a computed value with a stored digest and call the result a
  // signature check, and no report may present that as one.
  const refusedVerification = state.prepared.signatureRefusals.get(rule);
  if (refusedVerification !== undefined) {
    recordDiagnostic(state, 'ENGINE_ERROR', {
      ruleId: rule.ruleId,
      params: { path: refusedVerification },
    });
    // A `compute` the engine refuses is undetermined, never the submitted value: the write
    // its author declared did not happen, so a read must not fall through to it.
    if (rule.kind === 'compute') markComputedUndetermined(state, rule, UNKNOWN);
    return { results: [failedResult(state, rule)] };
  }

  // A server-tier rule is not evaluated on this device, so nothing about it is read
  // here - neither its expression nor its message parameters. That
  // includes the rows an item-scoped rule would address: reporting them would mean
  // reading the values this tier was stripped of.
  //
  // Stated through the evaluation door's default: a caller that names no tier runs as the
  // device, and `client` or a tier this version does not know defers rather than running a
  // rule the device was never given the data or the authority to enforce. A server host names
  // `server` explicitly, and the evidence doors default their own way.
  if (rule.evaluateOn === 'server' && effectiveTier(state.env) !== 'server') {
    recordDiagnostic(state, 'DEFERRED_SERVER_CHECK', {
      ruleId: rule.ruleId,
      ...(rule.fieldId === undefined ? {} : { fieldId: rule.fieldId }),
    });
    // The client was never given the value: a `compute` target propagates `DEFERRED` rather
    // than exposing one the server produces. A computed default keeps its stored value —
    // an override may legitimately live there — so it records no entry.
    if (rule.kind === 'compute') {
      markComputedUndetermined(state, rule, DEFERRED);
    }
    const deferred = outcomeResult(state, rule, 'DEFERRED');
    return {
      results: [
        rule.kind === 'compute' || rule.kind === 'defaultCompute'
          ? { ...deferred, value: null }
          : deferred,
      ],
      ...(rule.kind === 'gate' && rule.gate !== undefined
        ? { gate: { gateId: rule.ruleId, report: deferredGate(rule.gate) } }
        : {}),
      ...(rule.kind === 'screen' ? { screen: deferredScreen(rule) } : {}),
    };
  }

  if (rule.scope === 'item') {
    // Install the quoting answer once for the whole item rule rather than once per row so
    // `keysByOrigin` and the scope resolver are shared across every row and any comprehension
    // opened inside a row inherits it through `enterBinderScope`.
    return withScopedQuote(state, () =>
      evaluateItemRule(state, rule, (itemRule) => evaluateBody(state, itemRule)),
    );
  }

  const body = withScopedQuote(state, () => evaluateBody(state, rule));
  return {
    results: [body.result],
    ...(body.gate === undefined ? {} : { gate: body.gate }),
    ...(body.screen === undefined ? {} : { screen: body.screen }),
    ...(body.overridden === true ? { overridden: new Set([body.result]) } : {}),
    ...(body.preOverrideDefault === undefined
      ? {}
      : { preOverrideDefaults: new Map([[body.result, body.preOverrideDefault]]) }),
  };
}

/**
 * One rule at the scope it declares, `spec/semantics/rules-v1.md` section 2, and the one place the
 * handoff a redacted input leaves is stated.
 *
 * An `array`-scoped rule is about the container as a whole, so it is evaluated once against the
 * whole list; an `item`-scoped rule is dispatched per row by `evaluateItemRule`.
 *
 * The handoff is recorded here, where the rule's own decision is known, rather than inferred from
 * the result: a value the record redacted reads as `DEFERRED`, a connective folds it into
 * `UNKNOWN`, and a `warn` gate's policy then reports `PASS` for a verdict that decided nothing. The
 * mark is taken before the body because a gate's condition is one of its own reads.
 */
function evaluateBody(state: EvaluationState, rule: CompiledRule): RuleBody {
  const deferredMark = state.reader.deferredMark();
  const body = evaluateBodyAt(state, rule);
  const undecided = body.undecided === true || body.result.status === 'UNKNOWN';
  if (undecided && state.reader.deferredSince(deferredMark, rule.ruleId)) {
    state.reader.noteHandoff(rule.ruleId, state.currentRowKey);
  }
  return body;
}

/** Enters visible rules in the canonical order that makes circular relevance deterministic. */
export function evaluateVisibilityRules(
  state: EvaluationState,
  rules: readonly CompiledRule[],
): void {
  const visibilityRules = rules
    .filter((rule) => rule.kind === 'visible')
    .sort((left, right) => compareCodePoints(left.ruleId, right.ruleId));
  for (const rule of visibilityRules) evaluateRuleOnce(state, rule);
}

/** Completes the writers and canonical visible-rule order an evidence visibility view reads. */
function prepareEvidenceVisibility(isolated: EvaluationState): void {
  const order = isolated.prepared.computedOrder;
  if (order === undefined) return;
  prepareWriters(isolated, order, (writer) => evaluateRuleOnce(isolated, writer));
  evaluateVisibilityRules(isolated, isolated.compiled.rules ?? []);
}

/**
 * One rule's body: its result and the report sections it states, with its own verdict before a gate
 * policy weighs it.
 */
function evaluateBodyAt(state: EvaluationState, rule: CompiledRule): RuleBody {
  const severity: Severity = rule.severity ?? 'block';
  const fields = fieldRefsOf(state, state.prepared.ruleFields.get(rule) ?? []);
  const withFields = fields.length === 0 ? {} : { fields };
  let params: ParamsEvaluation = NO_PARAMS;
  const result = (
    status: Outcome,
    extra: Partial<RuleResult> = {},
    budgetError?: BudgetExceededError,
  ): RuleResult => {
    // A cost refusal from an auxiliary alternative is the rule's to state, even though the
    // alternative was evaluated on an isolate whose diagnostics were discarded. It arrived with
    // the alternatives rather than through a module cache, so it is this evaluation's alone.
    if (budgetError !== undefined) recordAlternativeBudget(state, rule, budgetError);
    return {
      ...baseResult(state, rule, status, severity, params),
      ...withFields,
      ...extra,
    };
  };

  // A gate whose condition decided false is not in force, so nothing it judges is read: it states
  // `active: false` with no item verdicts, and its rule result is PASS so `rule_ok` opens on it.
  // The result still states the rule's dependency set, as every rule result does — the condition it
  // read is what turns the gate back on, and a consumer that recomputes from those fields must
  // re-evaluate a gate that is currently off.
  //
  // The condition is one of the reads that decide the gate, so the window its read-only policy
  // weighs opens before it: a device that could not read the field switching the gate is holding a
  // refusal of the gate's own, and the policy decides what that means. A gate the condition switched
  // off returns before that set is used, so switching a gate off is never turned into a refusal.
  let conditionDenied: readonly string[] = [];
  if (rule.kind === 'gate' && rule.gate !== undefined) {
    const conditionMark = state.reader.readMark();
    const active = gateActive(state, rule);
    conditionDenied = state.reader.deniedSince(conditionMark, rule.ruleId);
    if (!active) {
      return {
        result: result('PASS'),
        gate: { gateId: rule.ruleId, report: { active: false } },
      };
    }
  }

  params = paramsOf(state, rule.params, rulePayloadOwner(rule));

  switch (rule.kind) {
    case 'compute':
    case 'defaultCompute': {
      // A computed field is a field the evaluation considered, even though it is
      // written rather than read. An item writer considers the member it writes in each row.
      const written = rule.scope === 'item' ? rule.targetFieldId : rule.fieldId;
      if (written !== undefined) state.reader.markConsidered(written);
      let resolved: ReturnType<typeof resolveWriter>;
      try {
        resolved = resolveWriter(state, rule, prepareEvidenceVisibility);
      } catch (error) {
        if (!(error instanceof AxiomError)) throw error;
        // The writer's expression or its target declaration refused the value. It produced
        // nothing, so its target propagates `UNKNOWN` rather than exposing a submitted value.
        markComputedUndetermined(state, rule, UNKNOWN);
        throw error;
      }
      // A writer's own result shadows the submission for its target. A field-scope writer
      // owns the field; an item-scope writer owns `(targetFieldId, rowKey)` for the row in
      // force, so a sibling row is never touched by this row's answer.
      if (resolved.overlay && written !== undefined) {
        if (rule.scope === 'item') {
          const rowKey = state.currentRowKey;
          if (rowKey === undefined) {
            throw new AxiomError(
              'ENGINE_ERROR',
              'an item-scoped computed rule wrote outside a row',
              rule.ruleId,
            );
          }
          state.computed.setRow(written, rowKey, resolved.value);
        } else {
          state.computed.set(written, resolved.value);
        }
      }
      // The explanation-only members the writer resolution carried: the override sideband a
      // derivation reads and the pre-override evidence an audit reader asked for. Neither is
      // part of the sealed result, so both travel beside it.
      const sideband = {
        ...(resolved.overridden === true ? { overridden: true as const } : {}),
        ...(resolved.preOverrideDefault === undefined
          ? {}
          : { preOverrideDefault: resolved.preOverrideDefault }),
      };
      if (resolved.value.kind === 'undetermined') {
        const { status, extra } = computedUndetermined(resolved.value.sentinel);
        return { result: result(status, extra), ...sideband };
      }
      // A written value is still a value this device was given: the report may state it only
      // where delivery would state the field, `[ACCESS-7.1.6]`. `allowMaskedRead` widens
      // expression reads, never delivery, so the question is the resolved access rather than
      // `mayRead`; a container the target sits under, and a host redaction, withhold it too.
      const rowKey = rule.scope === 'item' ? state.currentRowKey : undefined;
      const deliverable = written === undefined || writtenDeliverable(state, written, rowKey);
      return {
        result: result('PASS', deliverable ? { value: resolved.value.value } : {}),
        ...sideband,
      };
    }
    case 'gate': {
      if (rule.gate === undefined) {
        throw new AxiomError('ENGINE_ERROR', 'gate rule declares no items', rule.ruleId);
      }
      // Item message arguments are payload too, so their reads stay outside the policy window
      // just as the rule's own arguments do. Keep each result by declaration position.
      const itemParams = rule.gate.items.map((item) =>
        paramsOf(state, item.params, rulePayloadOwner(rule)),
      );
      const readMark = state.reader.readMark();
      const items = rule.gate.items.map((item, itemIndex) => {
        const itemFields = fieldRefsOf(state, state.prepared.gateItemFields.get(item) ?? []);
        return gateItem(
          item,
          outcomeOf(state, rule, item.expr, item.itemId),
          itemParams[itemIndex] ?? NO_PARAMS,
          itemFields,
        );
      });
      const composed = andAll([
        outcomeOf(state, rule, rule.expr),
        ...items.map((item) => item.status),
      ]);
      // A read-only refusal is the client's limitation, not the rule's verdict, so the gate's
      // declared policy decides what it means here. An undeclared policy is
      // `block`, so silence can never be read as permission.
      // The gate's own reads, not the diagnostic stream: a field denied earlier in the
      // evaluation yields a cache hit here and no new diagnostic, which made the verdict
      // depend on rule declaration order. The condition's refusals are the gate's too; rule and
      // item message parameters were evaluated before the window because a parameter is payload,
      // and `paramsOf` reports its own refusal without replacing the verdict the expressions reached.
      const denied = [
        ...new Set([...conditionDenied, ...state.reader.deniedSince(readMark, rule.ruleId)]),
      ];
      state.gateDenialsByRule.set(rule.ruleId, denied);
      const refused = denied.length > 0;
      const status = refused
        ? gateStatusUnderPolicy(rule.gate.hard ? undefined : rule.gate.onReadOnlyError, composed)
        : composed;
      // An expression error inside an item leaves the gate undecided *and* names the item that
      // raised, so both diagnostics are reported rather than one masking the other
      //
      // The cause is exactly as blocking as the gate that states it (`RULES-1.1.5`,
      // `RULES-2.1.2`): a `warn` or `info` gate reports its undecided verdict without folding
      // it, because the author opted that rule out of blocking explicitly. Recording it `block`
      // while the rule is `warn` made `report.status` and `no_blocking("gate")` disagree about
      // one result.
      if (status === 'UNKNOWN') {
        recordDiagnostic(state, 'UNDETERMINED', {
          severity,
          ruleId: rule.ruleId,
          ...(rule.fieldId === undefined ? {} : { fieldId: rule.fieldId }),
        });
      }
      return {
        result: result(status),
        gate: { gateId: rule.ruleId, report: { items } },
        // Its own verdict, not the policy's: the policy governs what a refusal means, not whether
        // the gate decided anything.
        ...(composed === 'PASS' || composed === 'FAIL' ? {} : { undecided: true as const }),
      };
    }
    case 'screen': {
      const diagnosticMark = state.diagnostics.length;
      const readMark = state.reader.readMark();
      const base = outcomeOf(state, rule, rule.expr);
      const refer = rule.referWhen === undefined ? 'FAIL' : outcomeOf(state, rule, rule.referWhen);
      const outcome = foldScreen(base, refer);
      // The screen's own reasons are decided before the engine's are derived, so a condition
      // that raised becomes one of the causes the screen states rather than a diagnostic with
      // no home. Only a definite true states an author's reason: an undecided condition claims
      // nothing about why the record needs attention.
      const declared: ScreenReason[] = [];
      for (const reason of rule.reasons ?? []) {
        if (outcomeOf(state, rule, reason.when) !== 'PASS') continue;
        const reasonParams = paramsOf(state, reason.params, rulePayloadOwner(rule));
        declared.push({
          code: reason.code,
          messageKey: resolvedMessageKey(
            reason.messageKey,
            reason.withheldMessageKey,
            reasonParams,
          ),
          ...paramsMembers(reasonParams),
        });
      }
      const reasons = screenReasons(
        declared,
        derivedScreenReasons(state, rule, diagnosticMark, readMark),
      );
      // A screen's decision is the rule's verdict: reporting the base expression's status let
      // base PASS + refer PASS reach the report as PASS, so `rule_ok` said true and a close-out
      // gate could open on a record flagged for manual review. REFER is not PASS, so
      // `SCREEN_REFER` folds to `FAIL`.
      return {
        result: result(screenStatus(outcome)),
        screen: { screenId: rule.ruleId, report: { outcome, reasons } },
      };
    }
    case 'validate':
    case 'visible':
    case 'required':
    case 'enabled': {
      if (rule.kind === 'validate' && rule.messageKey === undefined) {
        throw new AxiomError('ENGINE_ERROR', 'validate rule declares no messageKey', rule.ruleId);
      }
      const status = statusOf(state, evalNode(state, rule.expr));
      // A required rule that could not read its input is unsatisfied *and* says why
      // (): silently reporting UNKNOWN would let a host read it as optional.
      if (rule.kind === 'required' && status === 'UNKNOWN') {
        const written = rule.scope === 'item' ? rule.targetFieldId : rule.fieldId;
        recordDiagnostic(state, 'REQUIRED_UNKNOWN', {
          ruleId: rule.ruleId,
          ...(written === undefined ? {} : { fieldId: written }),
        });
      }
      // Alternatives are the answer to a failure, so only a decided `FAIL` evaluates them. A
      // report states the key only when one survived the access filter: an absent member is what
      // keeps an artifact without a viable alternative identical to one that declares none.
      const alternatives: EvaluatedAlternatives =
        rule.kind === 'validate' && status === 'FAIL'
          ? ruleAlternatives(state, rule)
          : { suggestions: [] };
      return {
        result: result(
          status,
          alternatives.suggestions.length === 0 ? {} : { suggestions: alternatives.suggestions },
          alternatives.budgetError,
        ),
      };
    }
    default:
      return assertNever(rule);
  }
}

/**
 * Whether a gate is in force: only a definite `FAIL` of its `activeWhen` turns it off.
 *
 * An inactive gate's result is `PASS`, which is the permissive direction, so an undecided
 * condition leaves the gate in force — the same fail-closed reading every other rule gives an
 * undetermined guard. A condition that raises is therefore `UNKNOWN` and leaves the gate on.
 */
function gateActive(state: EvaluationState, rule: CompiledRule): boolean {
  const activeWhen = rule.gate?.activeWhen;
  if (activeWhen === undefined) return true;
  return outcomeOf(state, rule, activeWhen) !== 'FAIL';
}

/**
 * One gate item's outcome: every declared item is reported, so an
 * expression error inside one item marks that item `UNKNOWN` with `ENGINE_ERROR` and
 * leaves the rest of the gate's items standing.
 */
function outcomeOf(
  state: EvaluationState,
  rule: CompiledRule,
  node: ExprNode,
  itemId?: string,
): Outcome {
  try {
    return statusOf(state, evalNode(state, node));
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    state.reader.noteDecisionError();
    recordEngineError(state, rule.ruleId, error, itemId);
    return 'UNKNOWN';
  }
}

function statusOf(state: EvaluationState, evaluated: Evaluated): Outcome {
  return state.evaluator.statusOf(evaluated);
}

function evalNode(state: EvaluationState, node: ExprNode): Evaluated {
  return state.evaluator.evaluate(node);
}

/**
 * Reads or evaluates one rule's outcome on behalf of a rule fold (`rule_ok`, `rule_ok_in`,
 * `required_in`, `no_blocking`, `no_blocking_in`).
 *
 * A cached hit performs no field reads of its own; re-stating `noteRedactedInput()` when the
 * cached evaluation observed host redaction keeps `paramsWithheld` invariant to rule declaration
 * order without flagging server-tier compute deferrals.
 */
export function evaluateFoldedRule(state: EvaluationState, rule: CompiledRule): RuleEvaluation {
  const cached = state.ruleOutcomes.get(rule);
  if (cached !== undefined) {
    if (cached.redacted) state.reader.noteRedactedInput();
    return cached;
  }
  return evaluateRuleOnce(state, rule);
}

/** The rule's outcome for this evaluation. */
export function outcomeOfRuleId(state: EvaluationState, ruleId: string): Outcome {
  const rule = state.prepared.ruleById.get(ruleId);
  if (rule === undefined) {
    throw new AxiomError('ENGINE_ERROR', `no rule is named ${ruleId}`, ruleId);
  }
  // An admission fold never asks a rule whose subject is not on the form: the respondent
  // cannot correct a control they cannot see, and a gate that refused on it would name a
  // condition no one can satisfy (`RULES-2.1.10`). The rule's own result stays in the report
  // as a fact about the record; this fold is the answer about the visible form.
  if (!isRelevantRule(state, rule)) return 'PASS';
  return andAll(evaluateFoldedRule(state, rule).results.map((result) => result.status));
}

/**
 * Whether a rule's subject is on the form: the field it decides, or the row member it
 * constrains, is not hidden by a `visible` rule.
 *
 * A `visible` rule is its own subject, so it is always relevant — asking whether the field it
 * hides is visible would turn `rule_ok(<visible rule>)` into its own negation. A rule that
 * decides no field is about the record and is always relevant. The access overlay is not asked:
 * a `masked` field is still on screen, and a row-level restriction must not erase a rule about
 * the array that holds it.
 */
export function isRelevantRule(state: EvaluationState, rule: CompiledRule): boolean {
  if (rule.kind === 'visible') return true;
  const fieldId = rule.targetFieldId ?? rule.fieldId;
  if (fieldId === undefined) return true;
  // A hand-built artifact may name an undeclared target; that is the expression pass's refusal,
  // not a relevance answer, so the rule stays in force here rather than silently passing.
  if (!state.prepared.fieldById.has(fieldId)) return true;
  return state.isVisible(fieldId);
}

/** Whether every `block`-severity rule of `kind` leaves nothing to block on. */
export function noBlockingFor(state: EvaluationState, kind: string): boolean {
  if (!isRuleKind(kind)) {
    throw new AxiomError('ENGINE_ERROR', `${kind} is not a rule kind`, kind);
  }
  for (const rule of state.compiled.rules ?? []) {
    if (rule.kind !== kind) continue;
    if ((rule.severity ?? 'block') !== 'block') continue;
    // A rule whose subject is not on the form is not an admission condition, exactly as in
    // `outcomeOfRuleId`.
    if (!isRelevantRule(state, rule)) continue;
    // A rule cannot answer a question about itself: the gate that asks
    // `no_blocking('gate')` is the rule whose body is running, so its own outcome does not
    // exist yet and folding it would re-enter the cycle guard. Every *other* block rule of
    // the kind still has to pass — including one the evaluation is already inside, because
    // that is a genuine cycle: the query cannot answer over a rule nobody has decided, and
    // the cycle guard makes it fail closed rather than silently skip the rule.
    if (rule === state.currentRule) continue;
    // The same classification the report's status folds (`RULES-1.1.9`): a `FAIL` that states
    // a branch blocks nothing, while an undecided result blocks because nothing was decided.
    if (evaluateFoldedRule(state, rule).results.some(isBlocking)) return false;
  }
  return true;
}

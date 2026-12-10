import { canonicalHashOwned } from '../../canonical/jcs.js';
import { AxiomError, assertNever } from '../../model/errors.js';
import type { CompiledRule, FieldRef } from '../../model/types.js';
import { isUndetermined } from '../../model/types.js';
import { layeredOverlay, renderComputedValue } from '../computed.js';
import type { ComputedOverlay } from '../computed.js';
import type { PreOverrideDefaultBase, PreOverrideDefaultEvidence } from '../default-evidence.js';
import type { ReadMark } from '../denials.js';
import { statedRowKey } from './current-row.js';
import { writtenDeliverable } from './delivery.js';
import { derivesFromWithheld } from './derivation.js';
import { withheldReference, withScopedQuote } from './result.js';
import type { EvaluationState } from './state.js';

/**
 * What one overridden `defaultCompute` would have produced before its override applied,
 * `RULES-2.1.8`.
 *
 * The writer resolution never evaluates an overridden default's expression, so an audit reader
 * has no way to inspect the value the override displaced. The opt-in evaluation runs that one
 * expression on an isolate of the pass in progress: the same checked record, access answer,
 * row binders and forked writer overlay, with its own reader, diagnostics and provenance. The
 * reads therefore see exactly what the writer would have seen, and nothing they record enters
 * the report the pass is assembling.
 *
 * Only an entry whose target is deliverable and whose expression touched nothing the report
 * must withhold states a value. The answer is conservative by construction: a default computed
 * from a masked, redacted or `write_only` binding, directly or through a computed field it
 * reads (`derivation.ts`), is withheld, and that answer outranks an undetermined result or a
 * refusal, because a value derived from a value the report may not quote is itself one it may
 * not quote.
 */
export function preOverrideDefaultOf(
  state: EvaluationState,
  rule: CompiledRule,
  prepareVisibility: (isolated: EvaluationState) => void,
): PreOverrideDefaultEvidence | undefined {
  const overrideFieldId = rule.overrideFieldId;
  const targetFieldId = rule.scope === 'item' ? rule.targetFieldId : rule.fieldId;
  // A hand-built rule that names no target has no field to explain. The writer's own result
  // still stands; only the evidence is absent, because there is nothing for it to be about.
  if (
    rule.kind !== 'defaultCompute' ||
    overrideFieldId === undefined ||
    targetFieldId === undefined
  )
    return undefined;
  const stated = statedRowKey(state);
  const base: PreOverrideDefaultBase = {
    ruleId: rule.ruleId,
    targetFieldId,
    overrideFieldId,
    ...(stated === undefined ? {} : { rowKey: stated }),
    overridden: true,
  };
  // Access alone can settle the target without creating an isolate or reading the expression.
  if (!targetAccessDeliverable(state, targetFieldId, state.currentRowKey)) {
    return { ...base, outcome: 'withheld' };
  }
  let visibility: EvaluationState | undefined;
  if (state.prepared.withholdable.size > 0) {
    // Visibility belongs to the completed writer pass. Cache that authority for the evaluation:
    // rebuilding it for every item row would repeat every other item writer over the whole array.
    visibility = state.preOverrideVisibility;
    if (visibility === undefined) {
      visibility = isolateFor(state, rule, state.computed.fork());
      prepareVisibility(visibility);
      state.preOverrideVisibility = visibility;
    }
  }
  // The target's whole declaration path decides disclosure: a visible rule on an excluded
  // container withholds every member it carries, even when the member states no policy of its
  // own. Ask from the completed visibility view when one exists; with no visibility candidates,
  // the main state's predicate is provably false and this same walk still covers access ancestors.
  if (withheldReference(visibility ?? state, 'quote', targetFieldId, state.currentRowKey)) {
    return { ...base, outcome: 'withheld' };
  }
  // A computed operand's own reads happened before any evidence window opened, so they are not on
  // the isolate's streams. Ask the artifact's read graph before spending the expression.
  if (derivesFromWithheld(state, visibility ?? state, rule)) {
    return { ...base, outcome: 'withheld' };
  }
  // The expression still runs at its own writer point: preparing this view would complete every
  // writer before it, so a later writer's value or a relevance answer would come from the
  // finished pass. Only its disclosure questions delegate to the completed visibility authority;
  // its computed reads stay on an O(1) layered view of the writer-point overlay so per-row
  // evidence never copies the parent overlay or mutates it.
  const isolated = isolateFor(state, rule, layeredOverlay(state.computed), visibility?.isWithheld);
  isolated.rulesInProgress.add(rule);
  isolated.reader.enterRule(rule.ruleId);
  return evaluateDefault(state, isolated, rule, base);
}

/**
 * A discarded view of the pass in progress. The visibility view prepares the other writers on a
 * detached fork once per evaluation; the expression view keeps an O(1) layered view of the writer
 * point's overlay and can delegate disclosure to that visibility answer. Both own their
 * diagnostics, provenance and reads, so neither contaminates the report's fail-open writer state.
 */
function isolateFor(
  state: EvaluationState,
  rule: CompiledRule,
  computed: ComputedOverlay,
  isWithheld?: (fieldId: string) => boolean,
): EvaluationState {
  const isolated = state.isolate(computed, isWithheld);
  isolated.computedPrepared = true;
  // Match the writer pass being explained: relevance fails open until every writer has run,
  // rather than consulting visibility before the inactive companion would.
  isolated.resolvingWriters = true;
  isolated.currentRule = rule;
  isolated.currentRowKey = state.currentRowKey;
  isolated.currentRowStateable = state.currentRowStateable;
  return isolated;
}

/**
 * Whether access alone lets the report state one writer's target. This check runs before evidence
 * visibility preparation so a masked or otherwise undeliverable target spends neither reads nor
 * lookups.
 */
function targetAccessDeliverable(
  state: EvaluationState,
  targetFieldId: string,
  rowKey: string | number | undefined,
): boolean {
  if (!writtenDeliverable(state, targetFieldId, rowKey)) return false;
  const ref: FieldRef =
    rowKey === undefined ? { fieldId: targetFieldId } : { fieldId: targetFieldId, rowKey };
  return state.accessWindow.mayQuote(ref);
}

/** The disclosure streams one evidence evaluation marks before it reads the default. */
interface DisclosureMarks {
  readonly taint: number;
  readonly binder: number;
  readonly redacted: number;
  readonly read: ReadMark;
}

/**
 * One overridden default's expression, evaluated on the isolate {@link isolateFor} built.
 *
 * `state` supplies the binder scopes the item rule in force installed; every read and every
 * recorded fact is the isolate's. The row is bound raw so a row-scoped read answers about this
 * row; the base states its key only where the report may state it.
 */
function evaluateDefault(
  state: EvaluationState,
  isolated: EvaluationState,
  rule: CompiledRule,
  base: PreOverrideDefaultBase,
): PreOverrideDefaultEvidence {
  const targetFieldId = base.targetFieldId;
  const rowKey = isolated.currentRowKey;
  // A read the report may not quote, a binder that carried a withheld member, a host-redacted
  // binding and a refused read are the four ways this expression could have seen a value the
  // evidence may not state. Asking all four is what makes the withheld arm conservative.
  //
  // The marks are taken inside the visit because installing the scoped-quote resolver reads the
  // rows it names to map an index to a row key. That read is the resolver's bookkeeping, not a
  // read the default expression made, so counting it would withhold evidence for every row of an
  // array whose own key may not be stated.
  let marks: DisclosureMarks | undefined;
  const disclosureWithheld = (): boolean =>
    marks !== undefined &&
    (isolated.reader.taintedSince(marks.taint).length > 0 ||
      isolated.evaluator.touchedBinderQuote(marks.binder) ||
      isolated.reader.redactedSince(marks.redacted) ||
      isolated.reader.deniedSince(marks.read, rule.ruleId).length > 0);
  const allowance = isolated.evaluator.beginRule();
  try {
    const evaluated = isolated.evaluator.withBinderScopes(state.evaluator.scopes, () =>
      withScopedQuote(
        isolated,
        () => {
          marks = {
            taint: isolated.reader.taintMark(),
            binder: isolated.evaluator.binderQuoteMark(),
            redacted: isolated.reader.redactedMark(),
            read: isolated.reader.readMark(),
          };
          return isolated.evaluator.evaluate(rule.expr);
        },
        rowKey,
      ),
    );
    if (disclosureWithheld()) return { ...base, outcome: 'withheld' };
    if (evaluated.kind === 'absent') {
      return { ...base, outcome: 'undetermined', status: 'UNKNOWN', reason: 'absent' };
    }
    if (isUndetermined(evaluated.value)) {
      return {
        ...base,
        outcome: 'undetermined',
        status: evaluated.value.undetermined,
        reason: 'sentinel',
      };
    }
    const rendered = renderComputedValue(
      isolated.prepared.fieldById.get(targetFieldId),
      evaluated,
      isolated.reader.declarationPathOf(targetFieldId),
    );
    switch (rendered.kind) {
      case 'undetermined':
        return {
          ...base,
          outcome: 'undetermined',
          status: rendered.sentinel.undetermined,
          reason: 'sentinel',
        };
      case 'decided':
        if (rendered.withheldMembers !== undefined || rendered.withheldRows !== undefined) {
          return { ...base, outcome: 'withheld' };
        }
        return {
          ...base,
          outcome: 'value',
          value: rendered.value,
          canonicalDigest: canonicalHashOwned(rendered.value),
        };
      default:
        return assertNever(rendered);
    }
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    // The refused read that produced the error is the more important fact: a default the
    // report could not state is withheld, and its refusal code is not one the evidence trades
    // for the disclosure.
    if (disclosureWithheld()) return { ...base, outcome: 'withheld' };
    return {
      ...base,
      outcome: 'undetermined',
      status: 'UNKNOWN',
      reason: 'error',
      code: error.code,
    };
  } finally {
    isolated.evaluator.endRule(allowance);
  }
}

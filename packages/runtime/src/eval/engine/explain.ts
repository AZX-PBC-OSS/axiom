import type { EvaluationInput } from '../../model/access.js';
import type { CompiledRule } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import { layeredOverlay } from '../computed.js';
import type { ComputedOverlay } from '../computed.js';
import type { RuleContribution } from '../report/assemble.js';
import { writerTargetId } from '../rule/compute.js';
import { prepareSchema } from '../rule/prepare.js';
import { Evaluation } from '../rule/runner.js';
import type { EngineGraph } from './deps.js';
import type { SessionState } from './session.js';
import { rulesFor } from './trace.js';

/**
 * The `defaultCompute` rules an explanation of one binding can state evidence for.
 *
 * It is the rule set `explainFieldOf` lists for the field, narrowed to the kind that displaces a
 * value and matching the requested scope: an item rule has no field-wide result in
 * `explainFieldOf`, and a non-item rule has no keyed row result, so evaluating either outside its
 * matching scope would discard its work while still paying for reads and lookups.
 */
function defaultComputeRulesOf(
  graph: EngineGraph,
  fieldId: string,
  rowKey: string | number | undefined,
): readonly CompiledRule[] {
  return rulesFor(graph, fieldId).flatMap((ruleId) => {
    const rule = graph.ruleById.get(ruleId);
    if (rule === undefined || rule.kind !== 'defaultCompute') return [];
    if (rowKey === undefined ? rule.scope === 'item' : rule.scope !== 'item') return [];
    return [rule];
  });
}

/**
 * A layered view of the committed writer overlay holding only the values that existed when one
 * writer ran.
 *
 * The committed overlay is the finished pass, and a writer did not read it. It cleared its own
 * target before producing it and had produced no later writer's value yet, so those entries are
 * cleared in the local layer before the default is re-evaluated: keeping them would let a later
 * writer's final value move a decision the pass already made. Every entry the graph placed earlier
 * stays readable through the layer in O(1) without copying or mutating the committed overlay.
 */
function overlayAtWriterPoint(
  order: readonly CompiledRule[],
  committed: ComputedOverlay,
  rule: CompiledRule,
): ComputedOverlay {
  const overlay = layeredOverlay(committed);
  const position = order.indexOf(rule);
  // A writer the graph did not place has no writer point to reconstruct, so the explanation keeps
  // the committed overlay rather than clearing an order the artifact never had.
  for (const writer of position < 0 ? [] : order.slice(position)) {
    const written = writerTargetId(writer);
    if (written !== undefined) overlay.clear(written);
  }
  return overlay;
}

/**
 * The contributions an explanation of one binding folds when a caller asks for pre-override
 * evidence (`RULES-2.1.8`).
 *
 * A committed pass never evaluates an overridden `defaultCompute`'s expression, so committed
 * contributions carry no evidence and asking for it must not make every pass pay for it. The
 * opt-in opens a throwaway evaluation per selected overridden default instead: committed input,
 * environment and access answer over the writer-point overlay above, restricted to the requested
 * row for an item rule so explaining one row never evaluates sibling rows. Only the resulting
 * evidence entry is attached to a shallow copy of the committed contribution, so the committed
 * results, lookups, diagnostics, sealed report, `lastPass()` and every subscriber stay untouched.
 *
 * The evaluation is handed no `onRuleEvaluated` observer, so an observer port never hears a
 * diagnostic-trail entry for work that was not a pass. Every question it asks is answered from
 * the session state this call opened with, so a host callback that commits reentrantly cannot
 * move a later selected default of this explanation onto newer state.
 */
export function contributionsWithPreOverrideDefaults(
  compiled: CompiledSchema,
  graph: EngineGraph,
  state: SessionState,
  input: EvaluationInput,
  fieldId: string,
  rowKey?: string | number,
): ReadonlyMap<string, RuleContribution> {
  const rules = defaultComputeRulesOf(graph, fieldId, rowKey);
  if (rules.length === 0) return state.contributions;
  const order = prepareSchema(compiled).computedOrder ?? [];
  let contributions: Map<string, RuleContribution> | undefined;
  for (const rule of rules) {
    const committed = state.contributions.get(rule.ruleId);
    if (committed === undefined) continue;
    // Match `explainFieldOf`'s exact row selection: only a binding whose committed result was
    // produced under an active override can state pre-override evidence, so skipping non-matching
    // and non-overridden rows avoids wasted evaluations and host lookups.
    const selected = committed.evaluation.results.find((result) => result.rowKey === rowKey);
    if (selected === undefined || committed.evaluation.overridden?.has(selected) !== true) {
      continue;
    }
    const evaluation = new Evaluation(compiled, input, state.working.env, {
      computed: overlayAtWriterPoint(order, state.computed, rule),
      accessWindow: state.access,
      assignedRowKeys: (id) => state.working.identity.manifests.get(id),
      includePreOverrideDefaults: true,
      ...(rule.scope === 'item' && rowKey !== undefined ? { targetRow: { rule, rowKey } } : {}),
    });
    const fresh = evaluation
      .evaluateRules([rule])
      .find((candidate) => candidate.ruleId === rule.ruleId);
    const freshSelected = fresh?.evaluation.results.find((result) => result.rowKey === rowKey);
    const evidence =
      freshSelected === undefined
        ? undefined
        : fresh?.evaluation.preOverrideDefaults?.get(freshSelected);
    if (evidence === undefined) continue;
    contributions ??= new Map(state.contributions);
    contributions.set(rule.ruleId, {
      ...committed,
      evaluation: {
        ...committed.evaluation,
        preOverrideDefaults: new Map([[selected, evidence]]),
      },
    });
  }
  return contributions ?? state.contributions;
}

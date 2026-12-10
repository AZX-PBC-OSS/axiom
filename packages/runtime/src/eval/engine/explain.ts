import type { EvaluationInput } from '../../model/access.js';
import type { CompiledRule } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { ComputedOverlay } from '../computed.js';
import type { RuleContribution } from '../report/assemble.js';
import { writerTargetId } from '../rule/compute.js';
import { prepareSchema } from '../rule/prepare.js';
import { Evaluation } from '../rule/runner.js';
import type { EngineGraph } from './deps.js';
import type { SessionState } from './session.js';
import { rulesFor } from './trace.js';

/**
 * The `defaultCompute` rules an explanation of one field can state evidence for.
 *
 * It is the rule set `explainFieldOf` lists for the field, narrowed to the kind that displaces a
 * value: a default that writes the field displaced the value the binding holds, and a default
 * reading the field carries evidence for its own target. Evaluating both keeps a field's
 * explanation the answer `explain()` gives for the rules it states; an item rule reaches its
 * target member here, which is the field an explanation of that member is asked about.
 */
function defaultComputeRulesOf(graph: EngineGraph, fieldId: string): readonly CompiledRule[] {
  return rulesFor(graph, fieldId).flatMap((ruleId) => {
    const rule = graph.ruleById.get(ruleId);
    return rule !== undefined && rule.kind === 'defaultCompute' ? [rule] : [];
  });
}

/**
 * A copy of the committed writer overlay holding only the values that existed when one writer
 * ran.
 *
 * The committed overlay is the finished pass, and a writer did not read it. It cleared its own
 * target before producing it and had produced no later writer's value yet, so those entries have
 * to go before the default is re-evaluated: keeping them would let a later writer's final value
 * move a decision the pass already made. Every entry the graph placed earlier stays, because
 * those are the values the writer did read.
 */
function overlayAtWriterPoint(
  order: readonly CompiledRule[],
  committed: ComputedOverlay,
  rule: CompiledRule,
): ComputedOverlay {
  const overlay = committed.fork();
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
 * The contributions an explanation of one field folds when a caller asks for pre-override
 * evidence (`RULES-2.1.8`).
 *
 * A committed pass never evaluates an overridden `defaultCompute`'s expression, so committed
 * contributions carry no evidence and asking for it must not make every pass pay for it. The
 * opt-in opens a throwaway evaluation per selected default instead: committed input, environment
 * and access answer over the writer-point overlay above, with only that rule selected and
 * evidence enabled. Its fresh contribution replaces the committed one in a copy of the map, so
 * the explanation sees what the default would have produced at the place the pass would have run
 * it, while the record, the sealed report, `lastPass()` and every subscriber read the state they
 * read before the call.
 *
 * A rule the selected defaults pull in themselves (`rule_ok`, `is_relevant`) keeps its committed
 * contribution: it was evaluated here under the writer-preparation window rather than as part of
 * a pass, so its answer is not the one the report states.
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
): ReadonlyMap<string, RuleContribution> {
  const rules = defaultComputeRulesOf(graph, fieldId);
  if (rules.length === 0) return state.contributions;
  const order = prepareSchema(compiled).computedOrder ?? [];
  const contributions = new Map(state.contributions);
  for (const rule of rules) {
    const evaluation = new Evaluation(compiled, input, state.working.env, {
      computed: overlayAtWriterPoint(order, state.computed, rule),
      accessWindow: state.access,
      assignedRowKeys: (id) => state.working.identity.manifests.get(id),
      includePreOverrideDefaults: true,
    });
    const contribution = evaluation
      .evaluateRules([rule])
      .find((candidate) => candidate.ruleId === rule.ruleId);
    if (contribution !== undefined) contributions.set(rule.ruleId, contribution);
  }
  return contributions;
}

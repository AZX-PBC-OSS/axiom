import type { EvaluationInput } from '../../model/access.js';
import type { CompiledRule } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { RuleContribution } from '../report/assemble.js';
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
 * The contributions an explanation of one field folds when a caller asks for pre-override
 * evidence (`RULES-2.1.8`).
 *
 * A committed pass never evaluates an overridden `defaultCompute`'s expression, so committed
 * contributions carry no evidence and asking for it must not make every pass pay for it. The
 * opt-in opens a throwaway evaluation instead: committed input, environment and access answer
 * over a fork of the committed writer overlay, with only the field's `defaultCompute` rules
 * selected and evidence enabled. Their fresh contributions replace the committed ones in a copy
 * of the map, so the explanation sees what the default would have produced while the record, the
 * sealed report, `lastPass()` and every subscriber read the state they read before the call.
 *
 * A rule the selected defaults pull in themselves (`rule_ok`, `is_relevant`) keeps its committed
 * contribution: it was evaluated here under the writer-preparation window rather than as part of
 * a pass, so its answer is not the one the report states.
 *
 * The evaluation is handed no `onRuleEvaluated` observer, so an observer port never hears a
 * diagnostic-trail entry for work that was not a pass.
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
  const evaluation = new Evaluation(compiled, input, state.working.env, {
    computed: state.computed.fork(),
    accessWindow: state.access,
    assignedRowKeys: (id) => state.working.identity.manifests.get(id),
    includePreOverrideDefaults: true,
  });
  const requested = new Set(rules.map((rule) => rule.ruleId));
  const contributions = new Map(state.contributions);
  for (const contribution of evaluation.evaluateRules(rules)) {
    if (requested.has(contribution.ruleId)) {
      contributions.set(contribution.ruleId, contribution);
    }
  }
  return contributions;
}

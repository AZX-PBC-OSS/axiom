import type {
  FieldRef,
  GateItemDeclaration,
  GateItemResult,
  GateReport,
  Outcome,
  RuleGate,
} from '../../model/types.js';
import { NO_PARAMS, paramsMembers, resolvedMessageKey } from './result.js';
import type { ParamsEvaluation } from './result.js';

/**
 * The gate section a device reports for a gate rule only the server evaluates: every
 * item's identity and message key with the one status the device can
 * honestly give it, and no parameters — a client artifact carries nothing that states what
 * the server checked. Without the section the report would say nothing about the gate the
 * record must still pass, and `evaluateGate` could only report a missing gate.
 */
export function deferredGate(gate: RuleGate): GateReport {
  return { items: gate.items.map((item) => gateItem(item, 'DEFERRED', NO_PARAMS, [])) };
}

/**
 * The rule a gate item folds, when its expression is exactly `rule_ok(<ruleId>)`. The item
 * result names it so a consumer can map the item to the rule it decided without parsing the
 * expression; an item that composes its own condition folds no single rule and states none.
 */
function foldedRuleOf(item: GateItemDeclaration): string | undefined {
  if (item.expr.kind !== 'call' || item.expr.op !== 'rule_ok') return undefined;
  const [target] = item.expr.args;
  return target?.kind === 'literal' && typeof target.value === 'string' ? target.value : undefined;
}

/** One gate item's result, built the same way for an evaluated and a deferred gate. */
export function gateItem(
  item: GateItemDeclaration,
  status: Outcome,
  params: ParamsEvaluation,
  fields: readonly FieldRef[],
): GateItemResult {
  const ruleId = foldedRuleOf(item);
  return {
    itemId: item.itemId,
    ...(ruleId === undefined ? {} : { ruleId }),
    status,
    // The item's message is required, so the alternate replaces it and never leaves it absent.
    messageKey:
      resolvedMessageKey(item.messageKey, item.withheldMessageKey, params) ?? item.messageKey,
    ...paramsMembers(params),
    ...(fields.length === 0 ? {} : { fields }),
  };
}

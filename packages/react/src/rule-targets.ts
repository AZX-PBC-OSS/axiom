import { ruleTargets } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * Every rule's declared target field, by rule id.
 *
 * Only a rule that decides exactly one binding has an entry: an `item`-scoped rule with a
 * `targetFieldId` targets that row member rather than its enclosing array container, while every
 * other rule reads `ruleTargets`, so a rule targeting several bindings (or none) maps to no
 * single control. A headless caller builds a warning presentation this way without duplicating the
 * mapping a compiled session derives for its own presentation.
 */
export function ruleTargetFieldMapOf(
  compiled: Pick<CompiledSchema, 'rules'>,
): ReadonlyMap<string, string> {
  const targets = new Map<string, string>();
  for (const rule of compiled.rules ?? []) {
    if (rule.scope === 'item' && rule.targetFieldId !== undefined) {
      targets.set(rule.ruleId, rule.targetFieldId);
      continue;
    }
    const [only, ...rest] = ruleTargets(rule);
    if (only === undefined || rest.length > 0) continue;
    targets.set(rule.ruleId, only);
  }
  return targets;
}

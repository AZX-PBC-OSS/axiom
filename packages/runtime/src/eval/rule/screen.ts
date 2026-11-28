import { canonicalizeRestricted } from '../../canonical/jcs.js';
import { diagnosticDoc } from '../../expr/diagnostics.js';
import type { CompiledRule, ScreenReason, ScreenReport } from '../../model/types.js';
import type { ReadMark } from '../denials.js';
import type { EvaluationState } from './state.js';

/**
 * The screen section a device reports for a screen only the server decides. `DEFERRED` is
 * the one outcome the device can state honestly, and it carries no reasons because the
 * device ran nothing that could produce one.
 */
export function deferredScreen(rule: CompiledRule): { screenId: string; report: ScreenReport } {
  return { screenId: rule.ruleId, report: { outcome: 'DEFERRED', reasons: [] } };
}

/** Reasons without repeats, keeping the first statement of each. */
function dedupeReasons(reasons: readonly ScreenReason[]): readonly ScreenReason[] {
  const seen = new Set<string>();
  const kept: ScreenReason[] = [];
  for (const reason of reasons) {
    const token = canonicalizeRestricted(reason);
    if (seen.has(token)) continue;
    seen.add(token);
    kept.push(reason);
  }
  return kept;
}

/**
 * The reasons a screen states, from the two origins `[RULES-2.1.3]` allows.
 *
 * An authored reason is a value the artifact stores: it is reported when the author's own
 * condition decided true. An engine reason is derived here from the diagnostics the screen's
 * decision recorded — a stale table, a refused read, an expression it could not complete — so
 * it is never stored twice. The authored reasons come first, in declaration order, and a
 * reason both origins state is stated once.
 */
export function screenReasons(
  declared: readonly ScreenReason[],
  derived: readonly ScreenReason[],
): readonly ScreenReason[] {
  return dedupeReasons([...declared, ...derived]);
}

/**
 * The reasons the engine itself produced while deciding the screen.
 *
 * A reason is a cause the engine recorded — projected to the raw `{ code, messageKey,
 * params }` a report may state. A screen whose expression simply evaluated `false`, or could
 * not read a missing value, has no cause to state: nothing went wrong, so the rule's own
 * message is the whole explanation.
 */
export function derivedScreenReasons(
  state: EvaluationState,
  rule: CompiledRule,
  diagnosticMark: number,
  readMark: ReadMark,
): readonly ScreenReason[] {
  const reasons: ScreenReason[] = [];
  for (const diagnostic of state.diagnostics.slice(diagnosticMark)) {
    if (state.relevanceDiagnostics.has(diagnostic)) continue;
    // A cause recorded while another rule was evaluating belongs to that rule: the rule
    // `rule_ok` pulled in, or a `visible` rule answering `is_relevant`. Its result and explain
    // trail carry it, and it is stated once in the report's own stream. Counting it here made
    // the reasons depend on whether that rule had already run, so the screen's section — and
    // `reportHash` — moved with declaration order.
    const owner = state.diagnosticOwners.get(diagnostic);
    if (owner !== undefined && owner !== rule) continue;
    if (diagnostic.ruleId !== undefined && diagnostic.ruleId !== rule.ruleId) continue;
    reasons.push({
      code: diagnostic.code,
      messageKey: diagnostic.messageKey,
      ...(diagnostic.params === undefined ? {} : { params: diagnostic.params }),
    });
  }
  // A refusal is reported once per field, so the screen's own read of a masked field may be a
  // cache hit with no diagnostic behind it. The denial belongs to the read, so it is stated
  // from what this screen's reads observed rather than from what the diagnostic stream holds.
  if (state.reader.deniedSince(readMark, rule.ruleId).length > 0) {
    reasons.push({ code: 'ACCESS_DENIED', messageKey: diagnosticDoc('ACCESS_DENIED').messageKey });
  }
  return reasons;
}

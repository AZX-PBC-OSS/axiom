import { diagnosticDoc } from '../../expr/diagnostics.js';
import type { Diagnostic, DiagnosticCode, Severity } from '../../model/types.js';
import type { AxiomError } from '../../model/errors.js';
import { diagnosticOfEngineError } from '../error-diagnostic.js';
import { statedRowKey } from './current-row.js';
import type { EvaluationState } from './state.js';

/** Records one diagnostic, naming the row in force and the rule it arose under. */
export function recordDiagnostic(
  state: EvaluationState,
  code: DiagnosticCode,
  context: Omit<Diagnostic, 'code' | 'severity' | 'messageKey'> & {
    /**
     * The severity to record instead of the code's default, `RULES-1.1.5`.
     *
     * A cause a rule owns is exactly as blocking as the rule that states it: a `warn` or
     * `info` gate whose verdict is undecided reports that cause without folding it, so the
     * report and `no_blocking` cannot disagree about the same rule.
     */
    readonly severity?: Severity;
  } = {},
): void {
  const doc = diagnosticDoc(code);
  const { severity, ...rest } = context;
  const rowKey = statedRowKey(state);
  const diagnostic: Diagnostic = {
    code,
    severity: severity ?? doc.severity,
    messageKey: doc.messageKey,
    ...(rowKey === undefined ? {} : { rowKey }),
    ...rest,
  };
  state.diagnostics.push(diagnostic);
  const owner = state.currentRule;
  if (owner !== undefined) state.diagnosticOwners.set(diagnostic, owner);
  if (state.answeringRelevance) state.relevanceDiagnostics.add(diagnostic);
  // `explain()` traces a cause back to the rule it arose under without adding a member to
  // the canonical report, whose contract and hash are fixed.
  state.currentDiagnostics?.push(diagnostic);
}

/**
 * Records the diagnostic one raised error stands for.
 *
 * The cause and the operation travel with it: a report that said only `ENGINE_ERROR` left an
 * operator with a path or with nothing, while the `AxiomError` carried a value-free sentence
 * naming what failed. `diagnosticOfEngineError` is the one builder, shared with the expression
 * door, so a guard and a rule report the same refusal the same way.
 */
export function recordEngineError(
  state: EvaluationState,
  ruleId: string,
  error: AxiomError,
  itemId?: string,
): void {
  const diagnostic = diagnosticOfEngineError(error, {
    ruleId,
    ...(itemId === undefined ? {} : { itemId }),
    ...(state.currentRule === undefined ? {} : { operation: state.currentRule.kind }),
  });
  recordDiagnostic(state, diagnostic.code, {
    ruleId,
    ...(itemId === undefined ? {} : { itemId }),
    ...(diagnostic.params === undefined ? {} : { params: diagnostic.params }),
    severity: diagnostic.severity,
  });
}

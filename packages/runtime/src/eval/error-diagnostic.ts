import { diagnosticDoc } from '../expr/diagnostics.js';
import { isRuntimeDiagnosticCode } from '../model/types.js';
import type { Diagnostic, DiagnosticCode } from '../model/types.js';
import { LateBoundTypeMismatch } from '../model/errors.js';
import type { AxiomError } from '../model/errors.js';
import { budgetRefusalParams } from './budget.js';

/** What one engine refusal was doing when it raised. */
export interface EngineErrorContext {
  readonly ruleId?: string | undefined;
  readonly fieldId?: string | undefined;
  readonly itemId?: string | undefined;
  readonly rowKey?: string | number | undefined;
  /**
   * The operation that raised: the rule kind (`validate`, `compute`, …) or `expression` for a
   * guard door. It is never the submitted value, so it is safe in the sealed report.
   */
  readonly operation?: string | undefined;
}

/**
 * The diagnostic one raised error stands for, as the one builder both the rule runner and the
 * expression door use.
 *
 * The code is the error's own when it names a runtime diagnostic — flattening every refusal to
 * `ENGINE_ERROR` would lose the difference between a table this device does not hold and an
 * operation it could not complete — and `ENGINE_ERROR` otherwise. `params.detail` is the
 * value-free cause (`AxiomError.detail`), so a report says *why* a rule could not decide instead
 * of only that it could not. A budget refusal keeps its limit, dimension and operation, and adds
 * the same cause.
 */
export function diagnosticOfEngineError(
  error: AxiomError,
  context: EngineErrorContext = {},
): Diagnostic {
  const addressed = {
    ...(context.ruleId === undefined ? {} : { ruleId: context.ruleId }),
    ...(context.fieldId === undefined ? {} : { fieldId: context.fieldId }),
    ...(context.itemId === undefined ? {} : { itemId: context.itemId }),
    ...(context.rowKey === undefined ? {} : { rowKey: context.rowKey }),
  };
  const budget = budgetRefusalParams(error);
  if (budget !== undefined) {
    const doc = diagnosticDoc('COST_BUDGET_EXCEEDED');
    return {
      code: 'COST_BUDGET_EXCEEDED',
      severity: doc.severity,
      messageKey: doc.messageKey,
      ...addressed,
      params: { ...budget, detail: error.detail },
    };
  }
  const code: DiagnosticCode = isRuntimeDiagnosticCode(error.code) ? error.code : 'ENGINE_ERROR';
  const doc = diagnosticDoc(code);
  if (error instanceof LateBoundTypeMismatch) {
    return {
      code,
      severity: doc.severity,
      messageKey: doc.messageKey,
      ...addressed,
      params: {
        ...(error.path === '' ? {} : { path: error.path }),
        declaredDomain: error.declaredDomain,
        receivedDomain: error.receivedDomain,
        origin: error.origin,
        detail: error.detail,
        ...(context.operation === undefined ? {} : { operation: context.operation }),
      },
    };
  }
  return {
    code,
    severity: doc.severity,
    messageKey: doc.messageKey,
    ...addressed,
    params: {
      ...(error.path === '' ? {} : { path: error.path }),
      detail: error.detail,
      ...(context.operation === undefined ? {} : { operation: context.operation }),
    },
  };
}

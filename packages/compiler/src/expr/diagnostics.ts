import { diagnosticDoc } from '@azx-pbc/axiom-runtime';
import type { CompileDiagnosticCode, Severity } from '@azx-pbc/axiom-runtime';

/**
 * Every compile code an expression refusal can carry, `spec/semantics/expr-v1.md`.
 *
 * The runtime owns the tuple (`COMPILE_DIAGNOSTIC_CODES`, `diagnosticDoc`); this type selects
 * the expression subset of it, so a code the runtime renames or removes stops existing here and
 * the tuple below stops compiling. The value tuple is the compiler's own list, so a caller that
 * must name every code has one answer, and `expr-diagnostic-codes.test.ts` pins it against the
 * runtime's tuple, the catalogue entry each code names and the document-stage codes it leaves
 * out.
 */
export type ExprDiagnosticCode = Extract<
  CompileDiagnosticCode,
  | 'EXPR_PARSE_ERROR'
  | 'TYPE_MISMATCH'
  | 'UNKNOWN_IDENTIFIER'
  | 'MONEY_ARITHMETIC'
  | 'PATTERN_UNSUPPORTED'
  | 'COST_BUDGET_EXCEEDED'
  | 'TABLE_NOT_DECLARED'
  | 'INVALID_CONSTANT_EXPRESSION'
  | 'RULE_REFERENCE'
>;

/** The expression refusal vocabulary, for a caller that must name every code. */
export const EXPR_DIAGNOSTIC_CODES: readonly ExprDiagnosticCode[] = [
  'EXPR_PARSE_ERROR',
  'TYPE_MISMATCH',
  'UNKNOWN_IDENTIFIER',
  'MONEY_ARITHMETIC',
  'PATTERN_UNSUPPORTED',
  'COST_BUDGET_EXCEEDED',
  'TABLE_NOT_DECLARED',
  'INVALID_CONSTANT_EXPRESSION',
  'RULE_REFERENCE',
];

export interface ExprDiagnostic {
  readonly code: ExprDiagnosticCode;
  readonly severity: Severity;
  readonly messageKey: string;
  /** 0-based UTF-16 code-unit index of the offending token, or 0 for the whole expression. */
  readonly offset: number;
  readonly detail: string;
  readonly suggestions: readonly string[];
  /** The canonical spelling a refused literal had to be, where one can be named. */
  readonly expected?: string;
}

/** A refusal raised while compiling, carrying the diagnostic it becomes at the surface. */
export class ExpressionCompileError extends Error {
  readonly diagnostic: ExprDiagnostic;

  constructor(
    code: ExprDiagnosticCode,
    offset: number,
    detail: string,
    suggestions: readonly string[] = [],
    expected?: string,
  ) {
    super(detail);
    this.name = 'ExpressionCompileError';
    this.diagnostic = {
      code,
      ...diagnosticIdentity(code),
      offset,
      detail,
      suggestions,
      ...(expected === undefined ? {} : { expected }),
    };
  }
}

function diagnosticIdentity(code: ExprDiagnosticCode): {
  readonly severity: Severity;
  readonly messageKey: string;
} {
  const doc = diagnosticDoc(code);
  return { severity: doc.severity, messageKey: doc.messageKey };
}

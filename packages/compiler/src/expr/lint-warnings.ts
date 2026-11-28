import { diagnosticDoc } from '@azx-pbc/axiom-runtime';
import type { CompileWarning } from '../compile/warning.js';
import type { LintFinding } from './lint.js';

/**
 * The warnings one expression's static analysis adds to a compile.
 *
 * The document still compiles: each finding is advice about source the author can rewrite. The
 * offset is the operand's place in that source, never a document line, so a reporter branches on
 * `offsetSource` exactly as it does for a deprecation or an undecided fold.
 */
export function lintWarnings(
  findings: readonly LintFinding[],
  path: string,
): readonly CompileWarning[] {
  return findings.map((finding) => ({
    code: finding.code,
    path,
    detail: finding.detail,
    messageKey: diagnosticDoc(finding.code).messageKey,
    suggestions: [],
    offset: finding.offset,
    offsetSource: 'expression',
  }));
}

import { diagnosticDoc } from '@azx-pbc/axiom-runtime';
import type { ExprNode } from '@azx-pbc/axiom-runtime';
import { conditionNeverFires } from '../expr/lint.js';
import type { Compilation } from './compilation.js';

/**
 * Records that a condition slot can never fire, unless the expression lint already stated the
 * same fact at the same path.
 *
 * The lint warns about the unsatisfiable conjunction itself; this names the rule, gate item or
 * declaration that therefore never runs. One path earns one warning, so an author reading the
 * compile sees one sentence about the condition rather than the same cause twice.
 */
export function warnConditionNeverFires(
  compilation: Compilation,
  path: string,
  node: ExprNode,
  label: string,
): void {
  const reason = conditionNeverFires(node);
  if (reason === undefined) return;
  if (compilation.warnings.some((warning) => warning.path === path)) {
    return;
  }
  compilation.warnings.push({
    code: 'UNSATISFIABLE_CONDITION',
    path,
    detail: `${label} can never fire: ${reason}; change the condition so it can hold, or remove it, because it states nothing about the record`,
    messageKey: diagnosticDoc('UNSATISFIABLE_CONDITION').messageKey,
    suggestions: [],
  });
}

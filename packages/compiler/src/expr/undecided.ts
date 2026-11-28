import { diagnosticDoc } from '@azx-pbc/axiom-runtime';
import type { CompileWarning } from '../compile/warning.js';
import type { UndecidedFold } from './typecheck/fold.js';

/**
 * The warnings one expression's undecided folds produce.
 *
 * The catalogue owns the code, severity and message key; this module owns only the sentence the
 * author reads at the expression. Each sentence names the expression, the reason it decides
 * nothing and the repair, in the words an author who does not read the specification can act on:
 * no clause id, no AST vocabulary, and the concrete declaration (`minItems: 1` on the member)
 * that proves the list non-empty.
 */
export function undecidedWarnings(
  findings: readonly UndecidedFold[],
  path: string,
): readonly CompileWarning[] {
  const messageKey = diagnosticDoc('UNDECIDED_AGGREGATE').messageKey;
  return findings.map((finding) => ({
    code: 'UNDECIDED_AGGREGATE',
    path,
    detail: foldDetail(finding),
    messageKey,
    suggestions: [],
    offset: finding.offset,
    offsetSource: 'expression',
  }));
}

/** The folded list as prose: a declared path in code, anything else as "this list". */
function listPhrase(finding: UndecidedFold): string {
  return finding.list === undefined ? 'this list' : `\`${finding.list}\``;
}

/** The sentence one finding renders. */
function foldDetail(finding: UndecidedFold): string {
  const list = listPhrase(finding);
  switch (finding.op) {
    case 'sum': {
      // Only a money or quantity list reaches here: a numeric empty list totals decimal `0`.
      const unit =
        finding.domain === 'duration'
          ? 'an empty list of durations names no unit to total'
          : finding.domain === 'quantity'
            ? 'an empty list of quantities names no unit to total'
            : 'an empty list of money has no currency to total';
      return finding.declaration !== undefined
        ? `\`${finding.op}\` over ${list} is undecided when the list is empty, because ${unit}; declare \`minItems: 1\` on \`${finding.declaration}\` if a form with no rows is impossible`
        : `\`${finding.op}\` over ${list} is undecided when the list is empty, because ${unit}; aggregate a declared list that states \`minItems: 1\` if a list with no rows is impossible`;
    }
    case 'min':
    case 'max':
      return finding.declaration !== undefined
        ? `\`${finding.op}\` over ${list} is undecided when the list is empty, so a form with no rows would silently decide nothing; declare \`minItems: 1\` on \`${finding.declaration}\` if this list is never empty`
        : `\`${finding.op}\` over ${list} is undecided when the list is empty, so a form with no rows would silently decide nothing; aggregate a declared list that states \`minItems: 1\` if this list is never empty`;
    case 'avg':
    case 'median': {
      const reason =
        finding.op === 'avg'
          ? 'an empty list has no count to divide by'
          : 'an empty list has no element to choose';
      return finding.declaration !== undefined
        ? `\`${finding.op}\` over ${list} is undecided when the list is empty, because ${reason}; declare \`minItems: 1\` on \`${finding.declaration}\` if a form with no rows is impossible`
        : `\`${finding.op}\` over ${list} is undecided when the list is empty, because ${reason}; aggregate a declared list that states \`minItems: 1\` if a list with no rows is impossible`;
    }
  }
}

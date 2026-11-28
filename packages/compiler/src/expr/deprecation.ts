import { DEPRECATED_BUILTINS, diagnosticDoc } from '@azx-pbc/axiom-runtime';
import type { BuiltinOperator } from '@azx-pbc/axiom-runtime';
import type { CompileWarning } from '../compile/warning.js';

/**
 * One authored call to a deprecated name, recorded by the parser before the AST is lowered.
 *
 * The parser records the call only when the source spells it (`member(x, "y")`); the postfix
 * forms `x.y` and `lookup(t, [k]).col` lower to the same AST op without going through `parseCall`,
 * so the guidance points at the form the author wrote and does not warn about the form the grammar
 * recommends.
 */
export interface DeprecatedCall {
  readonly name: BuiltinOperator;
  readonly offset: number;
}

/**
 * The warnings one expression slot's authored calls produce.
 *
 * The registry owns the replacement and the reason; this function owns only the document path and
 * the catalogue identity, so a second deprecated name is a registry entry rather than another
 * branch in the compiler.
 */
export function deprecationWarnings(
  calls: readonly DeprecatedCall[],
  path: string,
): readonly CompileWarning[] {
  const messageKey = diagnosticDoc('DEPRECATED_BUILTIN').messageKey;
  return calls.flatMap((call) => {
    const entry = DEPRECATED_BUILTINS.find((candidate) => candidate.name === call.name);
    if (entry === undefined) return [];
    return [
      {
        code: 'DEPRECATED_BUILTIN',
        path,
        detail: `\`${entry.name}\` is deprecated since ${entry.since}: ${entry.reason}; write ${entry.replacement} instead`,
        messageKey,
        suggestions: [entry.replacement],
        offset: call.offset,
        offsetSource: 'expression',
      },
    ];
  });
}

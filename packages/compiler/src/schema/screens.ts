import { compareCodePoints, isRecord } from '@azx-pbc/axiom-runtime';
import type { SchemaDiagnostic } from './diagnostic.js';
import { listAt, textAt } from '../document-read.js';
import { selectPrimary } from './primary.js';

/**
 * The screen section's own document checks: which screens the document declares and which
 * of them is the primary.
 *
 * A screen's identity is its rule's `ruleId`, so the declared set is the screen rules the
 * document lists. Its reasons are checked where messages are compiled — their keys resolve
 * through the message-slot table and their arguments bind like a rule's — so this module
 * holds no second reason check.
 */

/** The declared screen rule ids, in code-point order. */
function declaredScreenIds(document: Record<string, unknown>): readonly string[] {
  return listAt(document, 'rules')
    .flatMap((rule) => {
      if (!isRecord(rule) || textAt(rule, 'kind') !== 'screen') return [];
      const ruleId = textAt(rule, 'ruleId');
      return ruleId === undefined ? [] : [ruleId];
    })
    .sort(compareCodePoints);
}

/** Every refusal the screen section owns, over one authored or compiled document. */
export function screenDiagnostics(document: Record<string, unknown>): readonly SchemaDiagnostic[] {
  return selectPrimary(
    { ruleKind: 'screen', path: '$.primaryScreenId' },
    declaredScreenIds(document),
    textAt(document, 'primaryScreenId'),
  );
}

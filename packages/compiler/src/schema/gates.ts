import { compareCodePoints, isRecord } from '@azx-pbc/axiom-runtime';
import type { SchemaDiagnostic } from './diagnostic.js';
import { listAt, textAt } from '../document-read.js';
import { selectPrimary } from './primary.js';

/**
 * The gate section's own document checks: which gates the document declares, that no gate states
 * one item id twice, and which gate is the primary.
 *
 * A gate's identity is its rule's `ruleId`, so the declared set is the gate rules the document
 * lists. Everything else a gate states — its items' expressions, messages and arguments — is
 * checked where rules and messages are compiled.
 */

/** The declared gate rule ids, in code-point order. */
function declaredGateIds(document: Record<string, unknown>): readonly string[] {
  return listAt(document, 'rules')
    .flatMap((rule) => {
      if (!isRecord(rule) || textAt(rule, 'kind') !== 'gate') return [];
      const ruleId = textAt(rule, 'ruleId');
      return ruleId === undefined ? [] : [ruleId];
    })
    .sort(compareCodePoints);
}

/**
 * Two items of one gate must not share an item id.
 *
 * A report identifies an item by its id and a gate override binds every item's status by that
 * id, so two items with one id leave the binding holding whichever the walk reached last: an
 * approval recorded against one item's status would satisfy a gate whose other item decided
 * differently. Every other identity in a document — a field, a rule, an option code, a table —
 * is refused when it repeats for the same reason, so an item id is too.
 */
function duplicateItemDiagnostics(document: Record<string, unknown>): readonly SchemaDiagnostic[] {
  const diagnostics: SchemaDiagnostic[] = [];
  listAt(document, 'rules').forEach((rule, ruleIndex) => {
    if (!isRecord(rule) || textAt(rule, 'kind') !== 'gate') return;
    const gate = rule['gate'];
    if (!isRecord(gate)) return;
    const ruleId = textAt(rule, 'ruleId') ?? `$.rules[${String(ruleIndex)}]`;
    const seen = new Set<string>();
    listAt(gate, 'items').forEach((item, itemIndex) => {
      if (!isRecord(item)) return;
      const itemId = textAt(item, 'itemId');
      if (itemId === undefined) return;
      if (seen.has(itemId)) {
        diagnostics.push({
          code: 'DUPLICATE_IDENTIFIER',
          path: `$.rules[${String(ruleIndex)}].gate.items[${String(itemIndex)}].itemId`,
          detail: `gate item id \`${itemId}\` is declared more than once in gate \`${ruleId}\`; an item's id is its identity in the report and in a gate override, so it is unique within its gate`,
        });
        return;
      }
      seen.add(itemId);
    });
  });
  return diagnostics;
}

/** Every refusal the gate section owns, over one authored or compiled document. */
export function gateDiagnostics(document: Record<string, unknown>): readonly SchemaDiagnostic[] {
  return [
    ...duplicateItemDiagnostics(document),
    ...selectPrimary(
      { ruleKind: 'gate', path: '$.primaryGateId' },
      declaredGateIds(document),
      textAt(document, 'primaryGateId'),
    ),
  ];
}

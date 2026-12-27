import { LateBoundTypeMismatch } from '../model/errors.js';
import type { Diagnostic } from '../model/types.js';
import { indexFields } from './reader/declarations.js';
import { toHostWireValue, wireDeclarationOf } from '../model/wire.js';
import type { CompiledField } from '../model/types.js';
import { optionDomainItems } from './options.js';
import type { OptionDomains } from './options.js';
import { diagnosticOfEngineError } from './error-diagnostic.js';

/**
 * The diagnostics a host-loaded option domain earns when a value it offers contradicts the
 * field's declared domain.
 *
 * An option domain is host input: a loader can return a number for a `string` field, or a
 * record for a scalar one. The domain is not a rule operand, so the engine cannot fold the
 * mismatch into a rule status; it records the same `LATE_BOUND_TYPE_MISMATCH` a context root or
 * dataset column earns, and the report's diagnostic fold keeps the evaluation `UNKNOWN` rather
 * than inventing a verdict. The path names the binding and the item, never the value.
 */
export function optionDomainDiagnostics(
  fields: readonly CompiledField[],
  domains: OptionDomains | undefined,
): readonly Diagnostic[] {
  if (domains === undefined) return [];
  const byPath = indexFields(fields);
  const diagnostics: Diagnostic[] = [];
  for (const [key, entry] of domains) {
    const at = key.lastIndexOf('@');
    const fieldId = at === -1 ? key : key.slice(0, at);
    const field = byPath.get(fieldId);
    if (field === undefined) continue;
    const items = optionDomainItems(entry);
    if (items === undefined) continue;
    items.forEach((item, index) => {
      const path = `$.options.${key}[${String(index)}]`;
      try {
        toHostWireValue(item.value, path, wireDeclarationOf(field));
      } catch (error) {
        if (!(error instanceof LateBoundTypeMismatch)) throw error;
        diagnostics.push(diagnosticOfEngineError(error, { operation: 'options' }));
      }
    });
  }
  return diagnostics;
}

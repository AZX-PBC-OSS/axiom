/**
 * The declared field tree.
 *
 * A nested declaration is reported by its own `fieldId`, which the compiler keeps unique across
 * the document, so a caller names a field wherever it sits rather than spelling the path its
 * container happens to place it at.
 */
import type { CompiledField } from '@azx-pbc/axiom-runtime';

/** Every declared `fieldId`, which is how a derived read names the field it read. */
export function declaredFieldIds(fields: readonly CompiledField[]): readonly string[] {
  const ids = new Set<string>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      ids.add(member.fieldId);
      visit(member.fields ?? []);
    }
  };
  visit(fields);
  return [...ids];
}

import type { CompiledSchema } from './schema.js';

/**
 * Every field id the artifact declares, at any depth, in depth-first pre-order.
 *
 * Containers are included, and the declaration order is preserved so a caller listing the
 * artifact's declarations walks them the same way the compiler and `describeArtifact` do. The
 * result is defensively deduplicated: a repeated id contributes only its first position, so a
 * caller building a reference list never supplies the same field twice.
 */
export function declaredFieldIds(compiled: Pick<CompiledSchema, 'fields'>): readonly string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  const visit = (fields: CompiledSchema['fields']): void => {
    for (const field of fields) {
      if (!seen.has(field.fieldId)) {
        seen.add(field.fieldId);
        ids.push(field.fieldId);
      }
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(compiled.fields);
  return ids;
}

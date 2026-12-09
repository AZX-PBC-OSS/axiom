import { assertArtifactReceipt } from '../eval/receipt.js';
import type { CompiledSchema } from '../model/schema.js';
import type { CompiledField } from '../model/types.js';

/**
 * One declared field in a compiled artifact, paired with the dotted path that reaches it
 * and the repeating arrays that enclose it from outermost to innermost.
 */
export interface DescribedField {
  readonly field: CompiledField;
  readonly path: string;
  readonly enclosingArrays: readonly string[];
}

/**
 * The flat, depth-first pre-order inventory of every declared field in a compiled artifact,
 * together with an O(1) lookup by `fieldId`.
 */
export interface ArtifactDescription {
  readonly fields: readonly DescribedField[];
  readonly byFieldId: ReadonlyMap<string, DescribedField>;
}

const EMPTY_ENCLOSING_ARRAYS: readonly string[] = Object.freeze([]);

/**
 * Walks `compiled.fields` in depth-first pre-order, recording every declared field with its
 * dotted `fieldId` path from the root and the repeating arrays that enclose it.
 *
 * An array field's own `enclosingArrays` lists only the arrays outside it; its member fields
 * include that array's `fieldId` at the innermost position. Record containers extend `path`
 * without adding to `enclosingArrays`.
 */
export function describeArtifact(compiled: CompiledSchema): ArtifactDescription {
  assertArtifactReceipt(compiled);
  const fields: DescribedField[] = [];
  const byFieldId = new Map<string, DescribedField>();

  const visit = (
    members: readonly CompiledField[],
    prefix: string,
    enclosingArrays: readonly string[],
  ): void => {
    for (const field of members) {
      const path = prefix === '' ? field.fieldId : `${prefix}.${field.fieldId}`;
      const described: DescribedField = Object.freeze({
        field,
        path,
        enclosingArrays,
      });
      fields.push(described);
      byFieldId.set(field.fieldId, described);

      if (field.fields !== undefined && field.fields.length > 0) {
        const childEnclosing =
          field.primitive === 'array'
            ? Object.freeze([...enclosingArrays, field.fieldId])
            : enclosingArrays;
        visit(field.fields, path, childEnclosing);
      }
    }
  };

  visit(compiled.fields, '', EMPTY_ENCLOSING_ARRAYS);

  return Object.freeze({
    fields: Object.freeze(fields),
    byFieldId,
  });
}

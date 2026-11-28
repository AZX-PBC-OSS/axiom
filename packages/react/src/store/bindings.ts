import { fieldKey } from '@azx-pbc/axiom-runtime';
import type { FieldRef } from '@azx-pbc/axiom-runtime';

/**
 * The key one binding is registered, cached and summarised under.
 *
 * It is the runtime's own `fieldKey`, so the integer row `1` and the text row `"1"` are two
 * bindings (`[IDENT-4.1.3]`) and a React cache cannot collapse two rows the engine keeps apart.
 * A field binding is keyed by its id alone; a row binding carries the row's wire-typed key.
 */
export function bindingKey(fieldId: string, rowKey: string | number | undefined): string {
  return fieldKey(rowKey === undefined ? { fieldId } : { fieldId, rowKey });
}

/** The reference a binding key names. */
export function bindingRef(fieldId: string, rowKey: string | number | undefined): FieldRef {
  return rowKey === undefined ? { fieldId } : { fieldId, rowKey };
}

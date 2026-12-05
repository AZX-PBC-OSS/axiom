/**
 * The reference module's door.
 *
 * A host stores a reference the way an expression does — by the declared field id — and shows the
 * author a short token instead. This module is the one mapping between the two, plus the picker
 * that inserts either into a source. Everything else the token walk needs stays internal, so the
 * door is the mapping, the picker and their types.
 */
export { ReferencePicker, DEFAULT_REFERENCE_PICKER_LABELS } from './ReferencePicker.js';
export type { ReferencePickerLabels, ReferencePickerProps } from './ReferencePicker.js';
export {
  insertReferenceAtCaret,
  insertTokenAtCaret,
  referenceIndex,
  referenceTokenOf,
  resolveReferenceField,
  resolveReferenceToken,
  resolveTokensInSource,
} from './token.js';
export type { FieldReference, ReferableField } from './types.js';

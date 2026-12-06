import { useCallback, useSyncExternalStore } from 'react';
import type { ArtifactShape, FieldIdsOf, TypedArtifact } from '@azx-pbc/axiom-runtime';
import { useFormSessionFor } from './useField.js';
import type { FieldBindingArgs } from './typed.js';

/**
 * Whether one binding is visible on screen, and nothing else.
 *
 * Container members (nested records and nested repeating lists) subscribe here instead of
 * `useField`: editing a child moves the container's own value without changing its visibility, so
 * a container subscribed to `useField` would re-render its whole subtree on every keystroke. This
 * channel notifies only when the binding's effective visibility flips (field or enclosing
 * container `hidden` access, a `visible` rule, or a per-row `hidden` access answer); `reset()`
 * clears the visibility baseline so subscribers re-sync once on the first publish after a reset.
 *
 * Two doors share this hook. The typed door takes the artifact `defineDocument` returns and
 * accepts only a declared field id, requiring a row key exactly where the declaration holds rows.
 * The untyped door (`useFieldVisible(fieldId, rowKey)`) serves runtime artifacts and preview
 * drafts. Both read the same visibility state, and the runtime validates both.
 */
export function useFieldVisible<Shape extends ArtifactShape, Id extends FieldIdsOf<Shape>>(
  definition: TypedArtifact<Shape>,
  fieldId: Id,
  ...rowKey: FieldBindingArgs<Shape, Id>
): boolean;
export function useFieldVisible(fieldId: string, rowKey?: string | number): boolean;
export function useFieldVisible(
  definitionOrFieldId: TypedArtifact<ArtifactShape> | string,
  fieldIdOrRowKey?: string | number,
  rowKey?: string | number,
): boolean {
  const typed = typeof definitionOrFieldId !== 'string';
  const fieldId = typed ? fieldIdOrRowKey : definitionOrFieldId;
  const bindingRowKey = typed ? rowKey : fieldIdOrRowKey;
  if (typeof fieldId !== 'string') {
    throw new Error('@azx-pbc/axiom-react: useFieldVisible must name a field id');
  }
  const { store, candidate } = useFormSessionFor(
    typed ? definitionOrFieldId : undefined,
    'useFieldVisible',
  );
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) =>
      store.subscribeFieldVisible(fieldId, bindingRowKey, onStoreChange),
    [store, fieldId, bindingRowKey],
  );
  const getSnapshot = useCallback(
    (): boolean =>
      store.isCurrentCandidate(candidate)
        ? store.getCandidateFieldVisible(candidate, fieldId, bindingRowKey)
        : store.getFieldVisible(fieldId, bindingRowKey),
    [store, fieldId, bindingRowKey, candidate],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

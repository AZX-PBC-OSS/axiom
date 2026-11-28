import { useCallback, useSyncExternalStore } from 'react';
import type { ArtifactShape, TypedArtifact } from '@azx-pbc/axiom-runtime';
import { fieldArrayOf } from './store/array-bindings.js';
import type { FieldArray } from './store/array-bindings.js';
import { useFormSessionFor } from './useField.js';
import type { ArrayFieldIdsOf } from './typed.js';

/**
 * One array binding's structure: its rows in order and the operations that change them.
 *
 * The rows are identity-stable: an entry keeps its object while the row exists, so a React
 * `key` and a memo boundary survive a move, and the list itself is only republished when the
 * ordered identity or the mutation permissions changed. A control below the list binds its own
 * row with `useField`, so a keystroke in row three re-renders row three — not the list, and not
 * its other rows.
 *
 * A structural call refuses by throwing the engine's own write error, exactly as a value write
 * does; `mutations` states which of them the container's committed access and enabled answer
 * permit, so a host can hide the ones it cannot offer.
 *
 * Two doors share this hook. The typed door takes the artifact `defineDocument` returns and
 * accepts only a declared array field, so a scalar or a row member is refused by the compiler;
 * the engine still judges the call. The untyped door — `useFieldArray(fieldId)` — is
 * unchanged, for a host that holds a runtime artifact and names no types. The view is the
 * container's either way: rows bind with `useField`, and a member id names no list.
 */
export function useFieldArray<Shape extends ArtifactShape, Id extends ArrayFieldIdsOf<Shape>>(
  definition: TypedArtifact<Shape>,
  fieldId: Id,
): FieldArray;
export function useFieldArray(fieldId: string): FieldArray;
export function useFieldArray(
  definitionOrFieldId: TypedArtifact<ArtifactShape> | string,
  fieldIdOrRowKey?: string,
): FieldArray {
  const typed = typeof definitionOrFieldId !== 'string';
  const fieldId = typed ? fieldIdOrRowKey : definitionOrFieldId;
  if (typeof fieldId !== 'string') {
    throw new Error('@azx-pbc/axiom-react: useFieldArray must name a field id');
  }
  const { store, candidate } = useFormSessionFor(
    typed ? definitionOrFieldId : undefined,
    'useFieldArray',
  );
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => store.subscribeArray(fieldId, onStoreChange),
    [store, fieldId],
  );
  const controls = store.arrayControls(fieldId);
  const getSnapshot = useCallback(
    (): FieldArray =>
      fieldArrayOf(
        store.isCurrentCandidate(candidate)
          ? store.getCandidateArrayView(candidate, fieldId)
          : store.getArrayView(fieldId),
        controls,
      ),
    [store, fieldId, candidate, controls],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

import { useCallback, useSyncExternalStore } from 'react';
import type { ArtifactShape, FieldIdsOf, TypedArtifact, ValueState } from '@azx-pbc/axiom-runtime';
import { useFormSessionFor } from './useField.js';
import type { FieldBindingArgs, TypedValueState } from './typed.js';

/**
 * One binding's value, and nothing else.
 *
 * A control that reads only the value subscribes to the value alone: an edit to another field,
 * or a change that only moves a message, leaves the returned object identical and re-renders
 * nothing. A value the resolved access withholds is a `withheld` state with its reason — never
 * the plaintext, and never the host's mask text.
 *
 * Two doors share this hook. The typed door takes the artifact `defineDocument` returns and
 * accepts only a declared field id; a row key is stated exactly where the declaration holds
 * rows, and the `value` arm carries the declared wire value. The untyped door —
 * `useWatch(fieldId, rowKey)` — is unchanged, for a host that holds a runtime artifact and
 * names no types. Both read the same value, and the runtime judges both.
 */
export function useWatch<Shape extends ArtifactShape, Id extends FieldIdsOf<Shape>>(
  definition: TypedArtifact<Shape>,
  fieldId: Id,
  ...rowKey: FieldBindingArgs<Shape, Id>
): TypedValueState<Shape, Id>;
export function useWatch(fieldId: string, rowKey?: string | number): ValueState;
export function useWatch(
  definitionOrFieldId: TypedArtifact<ArtifactShape> | string,
  fieldIdOrRowKey?: string | number,
  rowKey?: string | number,
): ValueState {
  const typed = typeof definitionOrFieldId !== 'string';
  const fieldId = typed ? fieldIdOrRowKey : definitionOrFieldId;
  const bindingRowKey = typed ? rowKey : fieldIdOrRowKey;
  if (typeof fieldId !== 'string') {
    throw new Error('@azx-pbc/axiom-react: useWatch must name a field id');
  }
  const { store, candidate } = useFormSessionFor(
    typed ? definitionOrFieldId : undefined,
    'useWatch',
  );
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) =>
      store.subscribe(fieldId, bindingRowKey, onStoreChange),
    [store, fieldId, bindingRowKey],
  );
  const getSnapshot = useCallback(
    (): ValueState =>
      store.isCurrentCandidate(candidate)
        ? store.getCandidateValueState(candidate, fieldId, bindingRowKey)
        : store.getValueState(fieldId, bindingRowKey),
    [store, fieldId, bindingRowKey, candidate],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

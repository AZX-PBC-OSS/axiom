import { useCallback, useSyncExternalStore } from 'react';
import type { ArtifactShape, TypedArtifact } from '@azx-pbc/axiom-runtime';
import type { FormSummary } from './form-store.js';
import { useFormSessionFor } from './useField.js';
import type { TypedFormSummary } from './typed.js';

/**
 * The form-level summary: dirty and touched bindings, validity, readiness, the submit counters
 * and the blocking errors.
 *
 * It subscribes on its own channel, so a control editing a value does not re-render this
 * subscriber unless a fact in the summary actually changed: the first keystroke that makes the
 * form dirty renders it once, and the second changes nothing it reports and renders it not at
 * all. `isValid`, `ready` and a gate's `open` are facts behind `verdict`; gate a submission
 * on `verdict === 'SUBMIT'`, and remember the server decides again.
 *
 * The typed door takes the `defineDocument` artifact and states the shape's binding keys in
 * `dirtyFields`, `touchedFields` and `missingRequiredFields`. The summary carries no record
 * value by design — it does not observe values, so it cannot go stale — and the record type
 * belongs to the submit door, `useForm(def).handleSubmit`. `pendingProposal` follows the same
 * rule: it is a value-free projection naming the waiting sequence and the binding it edits, not
 * the proposal itself. The untyped door is unchanged.
 */
export function useFormState<Shape extends ArtifactShape>(
  definition: TypedArtifact<Shape>,
): TypedFormSummary<Shape>;
export function useFormState(): FormSummary;
export function useFormState(definition?: TypedArtifact<ArtifactShape>): FormSummary {
  const { store, candidate } = useFormSessionFor(definition, 'useFormState');
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => store.subscribeForm(onStoreChange),
    [store],
  );
  const getSnapshot = useCallback(
    (): FormSummary =>
      store.isCurrentCandidate(candidate)
        ? store.getCandidateFormSummary(candidate)
        : store.getFormSummary(),
    [store, candidate],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

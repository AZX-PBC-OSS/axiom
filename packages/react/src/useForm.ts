import { useMemo } from 'react';
import type { ArtifactShape, TypedArtifact } from '@azx-pbc/axiom-runtime';
import type { FormHandle } from './form-store.js';
import { useFormSessionFor } from './useField.js';
import type { TypedFormHandle } from './typed.js';

/**
 * The imperative form handle: submit, reset, export and the session operations.
 *
 * The handle never subscribes, and the same object is returned for the whole life of the
 * provider, so a component that destructures `handleSubmit` renders once across any number of
 * edits. Its methods read committed state when they are called, so a handler captured by an
 * older render still acts on the session as it stands.
 *
 * The typed door takes the `defineDocument` artifact, so `handleSubmit`'s `onValid` receives the
 * definition's record type instead of `Record<string, unknown>`, and `exportSubmission` and
 * `getState` carry the same shape. The untyped door takes no argument, as before.
 */
export function useFormHandle<Shape extends ArtifactShape>(
  definition: TypedArtifact<Shape>,
): TypedFormHandle<Shape>;
export function useFormHandle(): FormHandle;
export function useFormHandle(definition?: TypedArtifact<ArtifactShape>): FormHandle {
  const { store } = useFormSessionFor(definition, 'useForm');
  return useMemo(() => store.handle(), [store]);
}

/** The handle under the name a React Hook Form user reaches for; the same hook. */
export const useForm: typeof useFormHandle = useFormHandle;

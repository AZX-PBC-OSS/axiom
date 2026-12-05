import { useCallback, useContext, useSyncExternalStore } from 'react';
import { AxiomError } from '@azx-pbc/axiom-runtime';
import type { ArtifactShape, FieldIdsOf, TypedArtifact } from '@azx-pbc/axiom-runtime';
import type { FieldProps, PublishedFieldProps } from './field-props.js';
import { FormContext, isDevelopmentBuild } from './form-context.js';
import type { FormSession } from './form-context.js';
import { compiledArtifactOf } from './session-source.js';
import type { FieldBindingArgs, TypedFieldProps } from './typed.js';

/**
 * The session the nearest provider owns, refusing a hook called outside one rather than
 * inventing a default field state.
 */
export function useFormSession(hook: string): FormSession {
  const session = useContext(FormContext);
  if (session === null) {
    throw new Error(`@azx-pbc/axiom-react: ${hook} must be called inside a FormProvider`);
  }
  return session;
}

/**
 * The session a typed binding reads, refusing a definition the provider did not compile.
 *
 * The typed door's promise — this id is declared, this row key is the right kind — is read from
 * the definition's artifact, so a provider rendering a different document would make the type a
 * claim about the wrong schema. The ids are matched by `schemaId` rather than object identity: a
 * provider may be handed any compile of the same document, and a recompiled artifact keeps its id.
 *
 * A preview session states no artifact, so a typed binding is refused there rather than compared
 * against `undefined`: the untyped door binds the draft's declarations, which is what a preview
 * renderer uses.
 */
export function useFormSessionFor(
  definition: TypedArtifact<ArtifactShape> | undefined,
  hook: string,
): FormSession {
  const session = useFormSession(hook);
  if (definition === undefined) return session;
  const rendered = compiledArtifactOf(session.store.source, hook);
  if (
    definition.schemaId !== rendered.schemaId ||
    definition.schemaVersion !== rendered.schemaVersion
  ) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${hook} is bound to schema ${definition.schemaId} version ${String(definition.schemaVersion)}, but the provider renders ${rendered.schemaId} version ${String(rendered.schemaVersion)}; mount the FormProvider with the definition the bindings name`,
      'schemaId',
    );
  }
  return session;
}

/**
 * The evaluated state of one binding — a field, or one row of a field — re-read whenever that
 * binding's state changes.
 *
 * The props come from the candidate the current render derived, so the access, enabled and
 * value a control shows are the ones its inputs produce before the commit adopts them. Once a
 * write moves the session past that candidate, the committed store answers instead, which is
 * how a control woken by a store notification sees the committed value.
 *
 * `useSyncExternalStore` compares snapshots by identity, and the store returns the same
 * `FieldProps` object until that binding's published state changes. That identity is what stops
 * the React 19 StrictMode double render from looping, and it keeps a write to one binding from
 * re-rendering a control bound to another.
 *
 * Two doors share this hook. The typed door takes the artifact `defineDocument` returns and
 * accepts only a declared field id; a row key is stated exactly where the declaration holds rows.
 * The untyped door — `useField(fieldId, rowKey)` — is unchanged, for a host that holds a runtime
 * artifact and names no types. Both read the same binding, and the runtime judges both: an
 * undeclared id, a missing row key on an array member and a row key on a field without rows are
 * refusals either way.
 */
export function useField<Shape extends ArtifactShape, Id extends FieldIdsOf<Shape>>(
  definition: TypedArtifact<Shape>,
  fieldId: Id,
  ...rowKey: FieldBindingArgs<Shape, Id>
): TypedFieldProps<Shape, Id>;
export function useField(fieldId: string, rowKey?: string | number): PublishedFieldProps;
export function useField(
  definitionOrFieldId: TypedArtifact<ArtifactShape> | string,
  fieldIdOrRowKey?: string | number,
  rowKey?: string | number,
): FieldProps {
  const typed = typeof definitionOrFieldId !== 'string';
  const fieldId = typed ? fieldIdOrRowKey : definitionOrFieldId;
  const bindingRowKey = typed ? rowKey : fieldIdOrRowKey;
  if (typeof fieldId !== 'string') {
    throw new Error('@azx-pbc/axiom-react: useField must name a field id');
  }
  return useFieldBinding(fieldId, bindingRowKey, typed ? definitionOrFieldId : undefined);
}

/** The one binding implementation both doors read. */
function useFieldBinding(
  fieldId: string,
  rowKey: string | number | undefined,
  definition?: TypedArtifact<ArtifactShape>,
): PublishedFieldProps {
  const { store, candidate } = useFormSessionFor(definition, 'useField');
  if (
    definition === undefined &&
    rowKey !== undefined &&
    typeof rowKey === 'string' &&
    isDevelopmentBuild() &&
    store.declaresField(fieldId) &&
    !store.declaresRows(fieldId) &&
    store.declaresField(rowKey)
  ) {
    throw new Error(
      `@azx-pbc/axiom-react: useField(${JSON.stringify(fieldId)}, ${JSON.stringify(rowKey)}) passes a declared field id where a row key belongs; the untyped door reads (fieldId, rowKey), so either drop the row key or call the typed door useField(definition, fieldId, rowKey)`,
    );
  }
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => store.subscribe(fieldId, rowKey, onStoreChange),
    [store, fieldId, rowKey],
  );
  const getSnapshot = useCallback(
    (): PublishedFieldProps =>
      store.isCurrentCandidate(candidate)
        ? store.getCandidateFieldProps(candidate, fieldId, rowKey)
        : store.getFieldProps(fieldId, rowKey),
    [store, fieldId, rowKey, candidate],
  );
  // The store exists during a server render too, so the same cached snapshot serves it;
  // without a server snapshot React refuses to render the tree on a server at all.
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

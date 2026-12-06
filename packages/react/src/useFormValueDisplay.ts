import { useContext } from 'react';
import { FormContext } from './form-context.js';
import { useFormSession } from './useField.js';
import type { ValueDisplay } from './render/value-text.js';

/**
 * The `valueDisplay` port the nearest provider was given, or `undefined` when it has none.
 *
 * A renderer that shows a value no control edits (a summary readout, a print view, a card in a
 * wizard's review step) formats it with the same port the form's own controls use. Calling this
 * hook is how such a renderer reads that one port instead of having the host clone it into a
 * second context it has to keep in step.
 *
 * It follows the prop: a provider re-rendering with a different `valueDisplay` re-renders every
 * caller with the new function, because the port is part of the display the render derived. A
 * caller outside a provider is refused rather than handed a default, exactly as the other hooks
 * are.
 */
export function useFormValueDisplay(): ValueDisplay | undefined {
  const { store, candidate } = useFormSession('useFormValueDisplay');
  return store.getCandidateValueDisplay(candidate);
}

/**
 * The `valueDisplay` port of the nearest provider, or `undefined` when there is none.
 *
 * An adapter paints more than one kind of tree. The render tree `renderLayout` produces is
 * always painted under a session, so its nodes read `useFormValueDisplay`. A host-built tree
 * given to a public entry such as the native `LayoutTree` is not: it may carry a readout no
 * session produced, and painting it must not newly require a provider the host never needed.
 * This reader is that adapter door: the same port, following the same prop, answered as
 * `undefined` instead of refused when no session encloses the caller, so the adapter can fall
 * back to its catalogue. A renderer that is always inside a session keeps calling
 * `useFormValueDisplay`, whose refusal names a wiring mistake rather than hiding it.
 */
export function useOptionalFormValueDisplay(): ValueDisplay | undefined {
  const session = useContext(FormContext);
  return session === null ? undefined : session.store.getCandidateValueDisplay(session.candidate);
}

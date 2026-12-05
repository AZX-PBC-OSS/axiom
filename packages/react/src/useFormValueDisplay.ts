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

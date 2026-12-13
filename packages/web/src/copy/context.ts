import { createContext, useContext } from 'react';
import type { Context } from 'react';
import { useTimeslotClockProjector } from '@azx-pbc/axiom-react';
import { projectShippedFormCopy } from './core.js';
import type { FormCopy } from './core.js';
import { formCopy } from './en.js';

/**
 * The copy in force for the rendered tree.
 *
 * This module is the one place a control reads the catalogue, and it reaches English and the
 * composition machinery and nothing else: the nine-locale aggregate door is for a page that
 * states a language at runtime, not for the renderer itself. A host that renders one language
 * therefore carries one catalogue rather than nine.
 */

/**
 * The copy the rendered tree reads; the page supplies the provider for the selected locale.
 *
 * The default is the shipped English catalogue, so a tree mounted without a provider still
 * paints its chrome in words rather than blanks.
 */
export const FormCopyContext: Context<FormCopy> = createContext<FormCopy>(formCopy());

/**
 * The copy in force for the tree.
 *
 * When the enclosing provider supplies `projectTimeslot` and the active catalogue carries a
 * shipped unprojected `display` port (including `{ ...formCopy('de'), ... }`), it is upgraded to
 * the cached copy projected onto that clock while preserving spread overrides, so `copy.display`
 * honours the session's display clock. A catalogue with a custom `display` port, and one already
 * bound to a projector, are returned untouched.
 */
export function useFormCopy(): FormCopy {
  const copy = useContext(FormCopyContext);
  const projectTimeslot = useTimeslotClockProjector();
  return projectTimeslot === undefined ? copy : projectShippedFormCopy(copy, projectTimeslot);
}

/** The host copy in force for the tree being rendered. */
export function useHostCopy(): FormCopy {
  return useFormCopy();
}

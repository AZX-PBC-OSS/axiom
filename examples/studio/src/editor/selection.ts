import type { LayoutPath } from '@azx-pbc/axiom-builder';

/**
 * What the structure editor has selected.
 *
 * A question and a container are the two rows an author can open in the rail, and they are
 * separate members because they are addressed differently: a question by the id its rules and
 * expressions name, a container by the child-index path the layout commands take. `undefined` is
 * the closed rail — the canvas has no selection, and the canvas is then the whole width.
 */
export type EditorSelection =
  | { readonly kind: 'field'; readonly fieldId: string }
  | { readonly kind: 'container'; readonly path: LayoutPath };

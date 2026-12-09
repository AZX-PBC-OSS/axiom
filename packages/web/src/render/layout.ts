import { createContext, useContext } from 'react';
import type { Context } from 'react';
import type { ReactElement, ReactNode } from 'react';
import type { RenderHeadingLevel, RenderNode, RenderTranslate } from '@azx-pbc/axiom-react';

/**
 * The container slots a host may replace without leaving the adapter.
 *
 * `ControlComponents` replaces one control; this map replaces one container. A section, a step, a
 * records list and a summary card are all chrome around content the adapter already rendered: a
 * host that wants its own card, its own step header or its own `<dl>` supplies the component and
 * receives the rendered descendants, so replacing the chrome never means re-walking the tree.
 *
 * `field` is not a member. A field's affordance is a control, and `ControlComponents` is the map
 * that answers for it; a field container slot would let a host paint a second label around the
 * binding's own. The two maps are therefore disjoint and exhaustive over `RenderNode['kind']`.
 */
export type ContainerKind = Exclude<RenderNode['kind'], 'field'>;

/** The rendered descendants, when the container has any, and the node that describes them. */
export interface LayoutSlotProps {
  /** The node being painted; the slot reads its titles, tone, columns or record rows. */
  readonly node: Exclude<RenderNode, { readonly kind: 'field' }>;
  /** The document's message formatter, for every label the slot paints itself. */
  readonly translate: RenderTranslate;
  /** The heading depth this node sits at, one below its container. */
  readonly level: RenderHeadingLevel;
  /**
   * The adapter's own rendering of this node, before the slot was consulted.
   *
   * Return it to keep the default, wrap it to add chrome around the adapter's markup, or ignore
   * it and paint the node from `node` alone. Passing the finished element rather than re-walking
   * the tree is what lets a container slot replace a records list or a wizard without owning
   * their row bindings and cursor.
   */
  readonly children: ReactNode;
}

/** One replacement for one container kind. */
export type LayoutComponent = (props: LayoutSlotProps) => ReactElement | null;

/** The slot map a host supplies to `RenderedForm` / `LayoutTree`. */
export type LayoutComponents = {
  readonly [K in ContainerKind]?: LayoutComponent | undefined;
};

/** The map in force for the tree; absent means every container uses the adapter's default. */
export const LayoutComponentsContext: Context<LayoutComponents | undefined> = createContext<
  LayoutComponents | undefined
>(undefined);

/** The slot map currently in force, or `undefined` when the host supplies none. */
export function useLayoutComponents(): LayoutComponents | undefined {
  return useContext(LayoutComponentsContext);
}

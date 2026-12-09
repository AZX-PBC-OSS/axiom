import { createContext, useContext } from 'react';
import type { Context, ReactElement, ReactNode } from 'react';
import type { RenderHeadingLevel, RenderNode, RenderTranslate } from '@azx-pbc/axiom-react';
import type { NativeTheme } from '../theme.js';

/**
 * The container slots a host may replace without leaving the native adapter.
 *
 * `ControlComponents` replaces one control; this map replaces one container. A section, a step, a
 * records list, and a summary card are all chrome around content the adapter already rendered: a
 * host that wants its own card, its own step header, or its own repeating-row wrapper supplies the
 * component and receives the rendered descendants, so replacing the chrome never means re-walking
 * the tree.
 *
 * `field` is not a member. A field's affordance is a control, and `ControlComponents` is the map
 * that answers for it; the two maps are therefore disjoint and exhaustive over `RenderNode['kind']`.
 */
export type ContainerKind = Exclude<RenderNode['kind'], 'field'>;

/** The rendered descendants, when the container has any, and the node and theme that describe them. */
export interface LayoutSlotProps {
  /** The node being painted; the slot reads its titles, tone, columns, or record rows. */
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
   * the tree is what lets a container slot wrap a records list or a wizard without owning their
   * row bindings and cursor.
   */
  readonly children: ReactNode;
  /** The active runtime theme tokens from `NativeThemeContext`. */
  readonly theme: NativeTheme;
}

/** One replacement or wrapper for one container kind. */
export type LayoutComponent = (props: LayoutSlotProps) => ReactElement | null;

/** The slot map a host supplies to `RenderedForm`, `LayoutTree`, or `LayoutComponentsContext`. */
export type LayoutComponents = {
  readonly [K in ContainerKind]?: LayoutComponent | undefined;
};

/** The map in force for the tree; absent means every container uses the adapter's default. */
export const LayoutComponentsContext: Context<LayoutComponents | undefined> = createContext<
  LayoutComponents | undefined
>(undefined);

/** The layout container slot map currently in force, or `undefined` when the host supplies none. */
export function useLayoutComponents(): LayoutComponents | undefined {
  return useContext(LayoutComponentsContext);
}

import { createContext, createElement, useContext, useMemo } from 'react';
import type { Context, ReactElement, ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';
import { sizeClassForWidth } from './native.js';
import type { NativeSizeClass } from './native.js';

/**
 * The container a subtree is laid out in, when the host knows more than the window does.
 *
 * A tablet split-view detail pane is narrower than the window that contains it, and a mounted test
 * can state the container it means instead of whatever window the jsdom lane reports. Stating
 * `width` replaces the window measurement for descendants; stating `sizeClass` replaces the
 * measurement outright, for a host that already knows the band it wants.
 */
export interface NativeViewport {
  readonly width: number | undefined;
  readonly sizeClass: NativeSizeClass | undefined;
}

/** The container in force for the subtree, or `undefined` above the first provider. */
export const NativeViewportContext: Context<NativeViewport | undefined> = createContext<
  NativeViewport | undefined
>(undefined);

/** Props for `NativeViewportProvider`. */
export interface NativeViewportProviderProps {
  /** The container width in points; omitted, an enclosing provider's width or the window's is used. */
  readonly width?: number | undefined;
  /** The band to paint; omitted, the band is derived from the container width. */
  readonly sizeClass?: NativeSizeClass | undefined;
  readonly children: ReactNode;
}

/**
 * Tells descendants which container they are painted in.
 *
 * The nearest statement wins, fact by fact. A provider that states a band has already made that
 * decision and keeps it. A provider that states only a width has said the container is this wide,
 * so the band is derived from *that* width: an enclosing band describes the page around it, and
 * inheriting it here would paint three columns into a pane measured for one. Only a provider that
 * states neither fact is transparent, which keeps `LayoutTree`'s permanent wrapper from erasing
 * what a page above it said.
 */
export function NativeViewportProvider({
  width,
  sizeClass,
  children,
}: NativeViewportProviderProps): ReactElement {
  const outer = useContext(NativeViewportContext);
  const inheritedWidth = outer?.width;
  const inheritedSizeClass = outer?.sizeClass;
  const value = useMemo<NativeViewport>(() => {
    if (sizeClass !== undefined) return { width: width ?? inheritedWidth, sizeClass };
    if (width !== undefined) return { width, sizeClass: undefined };
    return { width: inheritedWidth, sizeClass: inheritedSizeClass };
  }, [width, inheritedWidth, sizeClass, inheritedSizeClass]);
  return createElement(NativeViewportContext.Provider, { value }, children);
}

/**
 * The size class this subtree paints at.
 *
 * An explicit `sizeClass` from the nearest provider wins outright, because a host that stated the
 * band has already made the decision. Otherwise the provider's width is measured, and only at the
 * top of the tree, where no provider states either, is the device window measured.
 */
export function useNativeSizeClass(): NativeSizeClass {
  const viewport = useContext(NativeViewportContext);
  const windowSize = useWindowDimensions();
  if (viewport?.sizeClass !== undefined) return viewport.sizeClass;
  if (viewport?.width !== undefined) return sizeClassForWidth(viewport.width);
  return sizeClassForWidth(windowSize.width);
}

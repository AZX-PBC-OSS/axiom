import { createContext, useContext } from 'react';
import type { Context } from 'react';

/**
 * Whether the nearest `FormProvider` was given a `renderError` of its own.
 *
 * The flag exists because a renderer may want to install a fallback of its own without taking
 * the decision from the host. `FormProvider` always wraps its children in one boundary, and a
 * renderer that wrapped its subtree again would catch a throw first: a host that passed a
 * custom `renderError` (a retry affordance, an error code of its own) would see its answer
 * replaced by the renderer's. Reading this flag lets the web renderer supply the localized
 * sentence only where the host stated none.
 *
 * It is its own context rather than a member of `FormSession` on purpose: `FormSession` is
 * memoised and observed by every `useField` consumer, so a fact about a prop would re-render
 * every control when that prop changed identity.
 */
export const HostRenderErrorContext: Context<boolean> = createContext(false);

/** Whether an enclosing `FormProvider` stated its own `renderError`. */
export function useHasHostRenderError(): boolean {
  return useContext(HostRenderErrorContext);
}

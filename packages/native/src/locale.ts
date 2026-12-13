import { COPY_LOCALES, resolveCopyLocale } from '@azx-pbc/axiom-react/copy/mechanics';
import type { CopyLocale } from '@azx-pbc/axiom-react/copy/mechanics';

/**
 * The nine locales the shipped copy carries, and the one resolver they are read through.
 *
 * Both are `@azx-pbc/axiom-react/copy/mechanics`'s: that door owns the list and the rule that
 * resolves `PT`, `es_MX` and `  es  ` to their language, and this module states them under the
 * names the device package publishes. Deriving the tuple rather than restating it means a locale
 * the door gains or drops reaches this catalogue without a second edit, and the reverse cannot
 * compile. The mechanics door carries no sentence table, so the per-locale copy doors that reach
 * this module stay locale-free on this edge.
 *
 * It lives apart from the catalogues because two of them are keyed by it: the per-locale
 * catalogues in `copy/<locale>.ts` and the confirmation panel's chrome in `configurator-copy.ts`.
 * A second resolver would let the two disagree about which locale a reader asked for. `copy.ts`
 * re-exports the list and the type, so they are part of this package's published surface.
 */

/** The locales this catalogue carries, in the order the tables state them. */
export const HOST_COPY_LOCALES: typeof COPY_LOCALES = COPY_LOCALES;

/** One locale this catalogue carries. */
export type HostCopyLocale = CopyLocale;

/** The language subtag a host tag names, or `undefined` for one none of them carry. */
export function hostCopyLocale(tag: string): HostCopyLocale | undefined {
  return resolveCopyLocale(tag);
}

/**
 * The nine locales the shipped copy carries, and the one resolver they are read through.
 *
 * `@azx-pbc/axiom-web`'s `resolveLocale` is the contract: trim, lowercase, split on `-` or `_`
 * and take the first non-empty segment. Those five lines are repeated here because this example
 * must not depend on the DOM renderer; `PT`, `es_MX` and `  es  ` therefore read their language
 * instead of falling through to English.
 *
 * It lives apart from the catalogues because two of them are keyed by it: the renderer's own
 * sentences in `copy.ts` and the confirmation panel's chrome in `configurator-copy.ts`. A second
 * resolver would let the two disagree about which locale a reader asked for. No package door
 * re-exports this module, so it states no compatibility surface of its own.
 */

/** The locales this catalogue carries, in the order the tables state them. */
export const HOST_COPY_LOCALES = ['en', 'es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh'] as const;

/** One locale this catalogue carries. */
export type HostCopyLocale = (typeof HOST_COPY_LOCALES)[number];

/** The language subtag a host tag names, or `undefined` for one none of them carry. */
export function hostCopyLocale(tag: string): HostCopyLocale | undefined {
  const base =
    tag
      .trim()
      .toLowerCase()
      .split(/[-_]/u)
      .find((segment) => segment !== '') ?? '';
  for (const carried of HOST_COPY_LOCALES) {
    if (carried === base) return carried;
  }
  return undefined;
}

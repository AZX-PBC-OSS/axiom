/**
 * The nine locales the shared sentences are written for, and the one resolver they are read
 * through.
 *
 * A sentence that names a count, a paragraph direction or a date order is written nine times, so
 * the list is the single authority: a locale added here is a locale every `Record<CopyLocale, ...>`
 * table in this catalogue must state, and one removed is a sentence that can no longer be read.
 * Both renderers resolve a host's tag through `resolveCopyLocale`, so an explicit `es-MX` and an
 * upper-case `PT` name their language rather than falling back to English in one renderer and not
 * the other.
 */
export const COPY_LOCALES = ['en', 'es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh'] as const;

/** One locale the shared sentences are written for. */
export type CopyLocale = (typeof COPY_LOCALES)[number];

const CARRIED: ReadonlySet<string> = new Set<string>(COPY_LOCALES);

/** Whether a bare language subtag is one of the nine. */
function isCopyLocale(tag: string): tag is CopyLocale {
  return CARRIED.has(tag);
}

/**
 * The language subtag a host tag names, or `undefined` when none of the nine carries it.
 *
 * `pt-BR`, `pt_PT` and `PT` all read `pt`; a missing value, a blank value and a language outside
 * the nine read `undefined`, which every caller resolves to English. The function never guesses a
 * region from a language: the tables hold one set of mechanics per language, and a region would be
 * a second, undocumented authority over which one applies. It states no `Intl` call, so the same
 * tag answers the same on Node, in a browser and on Hermes.
 */
export function resolveCopyLocale(tag: string | undefined): CopyLocale | undefined {
  if (typeof tag !== 'string') return undefined;
  const language = tag
    .trim()
    .toLowerCase()
    .split(/[-_]/u)
    .find((segment) => segment !== '');
  return language === undefined || !isCopyLocale(language) ? undefined : language;
}

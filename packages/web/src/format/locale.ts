/**
 * The nine locales the chrome's mechanics are written for, in the order the tables state them.
 *
 * This list is their only authority. Adding a language makes every `Record<Locale, ...>` in this
 * package fail to compile until it has a number table, a date pattern, a calendar locale and a
 * catalogue; the copy doors then hold the same dependency in the other direction, because each
 * one names its own locale and a locale the copy door map does not carry cannot be imported.
 *
 * The generated region tables are the one derived surface: `tools/generate-country-names.ts`
 * reads this list and emits one module per language plus its aggregate barrel, so a language
 * added here without a regenerated table fails `--check` rather than shipping copy that names no
 * region. No host locale database is consulted; an unknown tag reads English, the same fallback
 * the copy catalogue takes.
 */
export const LOCALES = ['en', 'es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh'] as const;

/** One of the languages this package can present. */
export type Locale = (typeof LOCALES)[number];

/** A host tag and the language and script it names. */
export interface ResolvedLocale {
  /** The shipped language the tag reads. An unknown language reads `en`. */
  readonly language: Locale;
  /**
   * The four-letter script subtag in its canonical title case, when the tag states one.
   *
   * `zh-Hant` keeps `Hans` apart from `zh-Hans`, so a caller can tell a traditional tag from a
   * simplified one even though the shipped Chinese calendar table promises only Hans.
   */
  readonly script?: string;
}

const DEFAULT_LOCALE: Locale = 'en';

/**
 * The language subtag a host tag names.
 *
 * The map is derived from `LOCALES`, so the resolver cannot carry a language the tables do not
 * and cannot lose one they do.
 */
const BY_LANGUAGE: ReadonlyMap<string, Locale> = new Map<string, Locale>(
  LOCALES.map((locale) => [locale, locale] as const),
);

/** A BCP 47 script subtag: four letters, no digits. */
const SCRIPT_PATTERN = /^[a-z]{4}$/u;

/**
 * The language and optional script a host tag resolves to.
 *
 * `pt-BR`, `pt_PT` and `PT` all read `pt`; `zh-Hant` reads `zh` with `script: 'Hant'`. The
 * function is total: a missing value, a number, a null or a language this module does not carry
 * all read English with no script. It never guesses a region from a language, because the tables
 * hold one order per language and a region would be a second, undocumented mechanic.
 */
export function resolveLocale(tag: unknown): ResolvedLocale {
  const segments =
    typeof tag === 'string' ? tag.trim().toLowerCase().split(/[-_]/u).filter(isNonEmpty) : [];
  const language = BY_LANGUAGE.get(segments[0] ?? '') ?? DEFAULT_LOCALE;
  const script = segments.slice(1).find((segment) => SCRIPT_PATTERN.test(segment));
  return script === undefined
    ? { language }
    : { language, script: script.charAt(0).toUpperCase() + script.slice(1) };
}

function isNonEmpty(segment: string): boolean {
  return segment !== '';
}

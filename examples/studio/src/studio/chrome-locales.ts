/**
 * The languages the studio's own chrome speaks.
 *
 * The preview's rendered-form words come from `@azx-pbc/axiom-web`, whose catalogue carries
 * Arabic as well; this host's chrome does not. The boundary is deliberate and visible: the four
 * languages every committed fixture declares are translated here, and a document that declares a
 * fifth renders its **form** in that language while this page stays English. `studioCopy` falls
 * back to English for a language it does not carry, and `test/a11y/copy-parity.test.ts` fails
 * when a fixture asks for a language this table omits rather than letting the gap stay silent.
 *
 * The list lives here rather than in the catalogue so each chrome catalogue (rules, editor, the
 * page's own words) can be keyed by it without importing the assembled copy.
 */

export const STUDIO_CHROME_LOCALES = ['en', 'es', 'pt', 'fr'] as const;

/** One language the studio's chrome carries. */
export type StudioChromeLocale = (typeof STUDIO_CHROME_LOCALES)[number];

/** The chrome language a requested locale resolves to, falling back to English when unsupported. */
export function resolveChromeLocale(locale: string | undefined): StudioChromeLocale {
  if (locale === undefined) return 'en';
  const base = (locale.split('-')[0] ?? locale).toLowerCase();
  for (const candidate of STUDIO_CHROME_LOCALES) {
    if (candidate === base) return candidate;
  }
  return 'en';
}

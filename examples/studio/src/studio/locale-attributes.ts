import type { LocaleAttributes } from '@azx-pbc/axiom-react';
import { directionOf } from '@azx-pbc/axiom-runtime';
import { resolveChromeLocale } from './chrome-locales.js';

/**
 * The `lang` and `dir` for the Studio chrome surface, resolved against the languages the chrome
 * catalogue actually carries.
 *
 * A document can declare languages (such as Arabic) that the Studio chrome does not translate; the
 * chrome falls back to English while the preview subtree states the preview's own resolved
 * language and direction. Stating an unsupported requested tag on `<html>` would mislabel English
 * chrome and flip its layout direction.
 */
export function chromeLocaleAttributesOf(locale: string | undefined): LocaleAttributes {
  const resolved = resolveChromeLocale(locale);
  return { lang: resolved, dir: directionOf(resolved) };
}

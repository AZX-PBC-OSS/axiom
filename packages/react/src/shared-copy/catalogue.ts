import { ar } from './ar.js';
import { de } from './de.js';
import { en } from './en.js';
import { es } from './es.js';
import { fr } from './fr.js';
import { it } from './it.js';
import { pt } from './pt.js';
import { ru } from './ru.js';
import { zh } from './zh.js';
import type { SharedFormCopy } from './form-copy.js';
import type { CopyLocale } from './locales.js';

/**
 * The nine tables, assembled once when the module is first read.
 *
 * Each table is frozen here rather than where it is written, so the literal keeps the interface as
 * its contextual type: a member whose parameters would otherwise be inferred from nothing is
 * checked against `SharedFormCopy` instead of widening. Freezing the assembly means a renderer
 * that spreads one locale into its own catalogue cannot reach back and mutate the shared table for
 * the other renderer, a property `test/a11y/copy-parity.test.ts` relies on when it holds both
 * catalogues to one sentence per key.
 */
const CATALOGUE: Readonly<Record<CopyLocale, SharedFormCopy>> = Object.freeze({
  en: Object.freeze(en),
  es: Object.freeze(es),
  pt: Object.freeze(pt),
  fr: Object.freeze(fr),
  ar: Object.freeze(ar),
  de: Object.freeze(de),
  it: Object.freeze(it),
  ru: Object.freeze(ru),
  zh: Object.freeze(zh),
});

/**
 * The shared sentences for one locale, as a module-static singleton.
 *
 * There is no allocation and no fallback: a caller resolves a host tag through
 * `resolveCopyLocale` first, and a locale outside the nine is English before it reaches here.
 */
export function sharedFormCopy(locale: CopyLocale): SharedFormCopy {
  return CATALOGUE[locale];
}

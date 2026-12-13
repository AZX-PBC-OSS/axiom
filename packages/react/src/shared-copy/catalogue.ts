import { sharedFormCopy as ar } from './ar.js';
import { sharedFormCopy as de } from './de.js';
import { sharedFormCopy as en } from './en.js';
import { sharedFormCopy as es } from './es.js';
import { sharedFormCopy as fr } from './fr.js';
import { sharedFormCopy as it } from './it.js';
import { sharedFormCopy as pt } from './pt.js';
import { sharedFormCopy as ru } from './ru.js';
import type { SharedFormCopy } from './form-copy.js';
import type { CopyLocale } from './locales.js';
import { sharedFormCopy as zh } from './zh.js';

/**
 * The nine tables, assembled once when the module is first read.
 *
 * Each locale states its own table and freezes it where it is authored, so the literal keeps the
 * interface as its contextual type: a member whose parameters would otherwise be inferred from
 * nothing is checked against `SharedFormCopy` instead of widening. A renderer that spreads one
 * locale into its own catalogue cannot reach back and mutate the shared table for the other
 * renderer, a property `test/a11y/copy-parity.test.ts` relies on when it holds both catalogues to
 * one sentence per key.
 */
const CATALOGUE: Readonly<Record<CopyLocale, SharedFormCopy>> = Object.freeze({
  en: en(),
  es: es(),
  pt: pt(),
  fr: fr(),
  ar: ar(),
  de: de(),
  it: it(),
  ru: ru(),
  zh: zh(),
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

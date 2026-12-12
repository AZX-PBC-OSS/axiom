import { signedTimeText as ar } from './ar.js';
import { signedTimeText as de } from './de.js';
import { signedTimeText as en } from './en.js';
import { signedTimeText as es } from './es.js';
import { signedTimeText as fr } from './fr.js';
import { signedTimeText as it } from './it.js';
import type { CopyLocale } from './locales.js';
import { signedTimeText as pt } from './pt.js';
import { signedTimeText as ru } from './ru.js';
import { signedTimeText as zh } from './zh.js';

/**
 * The nine bound readings, assembled once when the module is first read.
 *
 * Each locale module states its own numeric order beside the signature sentence that reads it, so
 * a locale is one file rather than one row of a nine-locale table plus a share of the algorithm.
 * The aggregate door keeps the locale-parameterised shape its callers already use.
 */
const SIGNED_TIME: Readonly<Record<CopyLocale, (iso: string) => string>> = Object.freeze({
  en,
  es,
  pt,
  fr,
  ar,
  de,
  it,
  ru,
  zh,
});

/**
 * A captured instant as the short civil reading a signature line states, by the locale's own
 * order: `02/09/2026 11:00 UTC`, `02.09.2026 11:00 UTC` or `2026/09/02 11:00 UTC`.
 */
export function signedTimeText(iso: string, locale: CopyLocale): string {
  return SIGNED_TIME[locale](iso);
}

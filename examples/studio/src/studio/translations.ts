import { exportMissingTranslations } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { missingMessageLocales } from '@azx-pbc/axiom-form-builder';

/**
 * The translation work list, as a report a host can act on.
 *
 * The gaps are the compiler's own completeness walk, so what an author is asked for and what a
 * build refuses are one set. This module reads that set and never invents a text: a studio has no
 * translator, and a button that filled `es` with `"es: Photo"` would turn the Messages gate green
 * on copy nobody wrote. A host supplies the text — a person, a service or a table — and commits it
 * with the builder's `importTranslations`, one `(messageKey, locale)` entry at a time.
 */

/** How many `(messageKey, locale)` entries a build is still missing. */
export function outstandingCount(document: AuthoringDocument): number {
  return exportMissingTranslations(document).length;
}

/** One locale's outstanding keys, in catalogue order. */
export interface MissingLocaleReport {
  readonly locale: string;
  readonly keys: readonly string[];
}

/**
 * Every declared locale's outstanding keys, grouped by locale.
 *
 * A key counts as missing for a locale when it carries no text there, which is the test the
 * compiler's completeness walk applies — the package's `missingMessageLocales` is that walk, so
 * the report and the readiness gate cannot disagree.
 */
export function missingReport(document: AuthoringDocument): readonly MissingLocaleReport[] {
  const locales = document.locales ?? [document.defaultLocale ?? 'en'];
  const defaultLocale = document.defaultLocale ?? locales[0] ?? 'en';
  const catalogue = { locales, defaultLocale, messages: document.messages };
  const keys = Object.keys(document.messages);

  return locales
    .filter((locale) => locale !== defaultLocale)
    .map((locale) => ({
      locale,
      keys: keys.filter((key) => missingMessageLocales(catalogue, key).includes(locale)),
    }))
    .filter((report) => report.keys.length > 0);
}

/** The authored text for one key in the locale an editor shows, falling back to the default. */
export function authoredText(
  document: AuthoringDocument,
  messageKey: string,
  locale: string,
): string {
  const entry = document.messages[messageKey];
  if (entry === undefined) return messageKey;
  return entry[locale] ?? entry[document.defaultLocale ?? locale] ?? messageKey;
}

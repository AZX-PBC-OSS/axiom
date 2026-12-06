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

/** The locale-bearing part of a document, also accepted by the copy catalogue's small inputs. */
export interface DocumentLocaleShape {
  readonly defaultLocale?: string | undefined;
  readonly locales?: readonly string[] | undefined;
  readonly messages?: Readonly<Record<string, Readonly<Record<string, string>>>> | undefined;
}

/** The locales a document declares, or the sole locale its catalogue already carries. */
export function documentLocales(document: DocumentLocaleShape): readonly string[] {
  if (document.locales !== undefined) return document.locales;
  const found = new Set<string>();
  for (const entry of Object.values(document.messages ?? {})) {
    for (const locale of Object.keys(entry)) found.add(locale);
  }
  // A blank draft has no catalogue to infer from. Its explicit default, or the gallery's English
  // starting language, is the only honest fallback; a non-empty valid catalogue has one locale.
  return found.size === 0 ? [document.defaultLocale ?? 'en'] : [...found];
}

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
  const locales = documentLocales(document);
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

import type { AuthoringDocument } from '../schema/document.js';
import { admitsLocale, isCanonicalLocale, undeclaredLocaleDetail } from '../schema/document.js';
import { authoringRefusal } from '../store/refusals.js';
import type { AuthoringRefusal } from '../store/refusals.js';
import { translationGaps } from './gaps.js';
import { namedMessageKeys } from './message-slots.js';
import { documentTextLocale } from './text-locale.js';

/**
 * Committing translations, and handing a translator the work that is outstanding.
 *
 * A catalogue entry states a text per locale and the document declares the set it must be
 * complete in. The store writes only the locale it was given, so a missing translation stays
 * genuinely absent in the document — never an English copy filed under a Spanish key. A preview
 * is what shows an author the form before the text is translated; a compile is what refuses to
 * publish it.
 */

/** One text a translator supplies: the entry, the locale, and the text itself. */
export interface TranslationEntry {
  readonly messageKey: string;
  readonly locale: string;
  readonly text: string;
}

/** One piece of outstanding translation work, with the text a translator starts from. */
export interface MissingTranslation {
  readonly messageKey: string;
  /** The declared locale the entry has no text in. */
  readonly locale: string;
  /** The text the catalogue already states in its default locale. */
  readonly sourceText: string;
  /** The locale `sourceText` is written in. */
  readonly sourceLocale: string;
}

/** The source text and the locale it is actually written in, with a deterministic fallback. */
function sourceOf(
  document: AuthoringDocument,
  entry: Readonly<Record<string, string>>,
): { readonly sourceText: string; readonly sourceLocale: string } {
  const preferred = documentTextLocale(document);
  const preferredText = preferred === undefined ? undefined : entry[preferred];
  if (preferredText !== undefined && preferred !== undefined) {
    return { sourceText: preferredText, sourceLocale: preferred };
  }
  const firstLocale = Object.keys(entry).sort()[0];
  const firstText = firstLocale === undefined ? undefined : entry[firstLocale];
  if (firstText !== undefined && firstLocale !== undefined) {
    return { sourceText: firstText, sourceLocale: firstLocale };
  }
  return { sourceText: '', sourceLocale: preferred ?? '' };
}

/**
 * The outstanding translation work, one row per missing `(messageKey, locale)`.
 *
 * The list is derived from `translationGaps`, which is the compiler's own completeness walk, so
 * what a translator is asked for and what a compile refuses are the same set.
 */
export function exportMissingTranslations(
  document: AuthoringDocument,
): readonly MissingTranslation[] {
  return translationGaps(document).map((gap) => {
    const entry = document.messages[gap.messageKey] ?? {};
    return {
      messageKey: gap.messageKey,
      locale: gap.locale,
      ...sourceOf(document, entry),
    };
  });
}

/** The document after committing translations, or the reason the batch was refused. */
export type TranslationImport =
  | { readonly ok: true; readonly document: AuthoringDocument }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/**
 * Commits a batch of translations as one document change.
 *
 * The texts are written exactly as supplied and nothing else moves: a translation is a text for
 * an entry in one locale. An empty text is refused outright, because a catalogue entry states at
 * least one character and an empty one would compile as untranslated. A locale the document's
 * catalogue does not own is refused for the reason `setMessageText` states the same rule: a text
 * filed under an undeclared tag renders nowhere, so writing it would leave the document with a
 * `MESSAGE_LOCALE` defect the translator could not repair. Two texts for one `(messageKey,
 * locale)` in one batch are refused as a duplicate, because the batch would otherwise keep one of
 * them silently and the author could not tell which.
 */
export function importTranslations(
  document: AuthoringDocument,
  translations: readonly TranslationEntry[],
): TranslationImport {
  if (translations.length === 0) {
    return {
      ok: false,
      refusal: authoringRefusal(
        'MALFORMED_COMMAND',
        '$.messages',
        'a translation import states at least one entry',
      ),
    };
  }
  const messages = new Map<string, Readonly<Record<string, string>>>(
    Object.entries(document.messages),
  );
  const named = namedMessageKeys(document);
  const written = new Set<string>();
  for (const translation of translations) {
    const path = `$.messages[${JSON.stringify(translation.messageKey)}]`;
    if (!isCanonicalLocale(translation.locale)) {
      return {
        ok: false,
        refusal: authoringRefusal(
          'MALFORMED_COMMAND',
          path,
          `\`${translation.locale}\` is not a canonical locale tag; write a language, an optional script and an optional region, in canonical spelling`,
        ),
      };
    }
    if (translation.text.trim() === '') {
      return {
        ok: false,
        refusal: authoringRefusal(
          'MALFORMED_COMMAND',
          path,
          `the text for \`${translation.locale}\` is empty; a catalogue entry states at least one character`,
        ),
      };
    }
    if (!admitsLocale(document, translation.locale)) {
      return {
        ok: false,
        refusal: authoringRefusal(
          'UNDECLARED_LOCALE',
          `${path}[${JSON.stringify(translation.locale)}]`,
          undeclaredLocaleDetail(document, translation.locale),
        ),
      };
    }
    if (!messages.has(translation.messageKey) && !named.has(translation.messageKey)) {
      return {
        ok: false,
        refusal: authoringRefusal(
          'UNKNOWN_MESSAGE',
          path,
          `message key \`${translation.messageKey}\` is named by no declaration, rule or layout node in this draft`,
        ),
      };
    }
    const slot = `${translation.messageKey}\u0000${translation.locale}`;
    if (written.has(slot)) {
      return {
        ok: false,
        refusal: authoringRefusal(
          'DUPLICATE_ID',
          path,
          `the batch states \`${translation.locale}\` for \`${translation.messageKey}\` twice; one entry states one text per locale`,
        ),
      };
    }
    written.add(slot);
    messages.set(translation.messageKey, {
      ...(messages.get(translation.messageKey) ?? {}),
      [translation.locale]: translation.text,
    });
  }
  return {
    ok: true,
    // `Object.fromEntries` defines even `__proto__` as own data for the compiler to judge.
    document: { ...document, messages: Object.fromEntries(messages) },
  };
}

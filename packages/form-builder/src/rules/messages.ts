/** The i18n view a rule message editor reads: declared locales and their message text. */
export interface MessageCatalogue {
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  readonly messages: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/** One locale's state for one message key. */
export interface MessageRow {
  readonly locale: string;
  /** The text stored for the locale; absent when the locale has none. */
  readonly text?: string;
  /** Whether the locale has no non-blank text for this key. */
  readonly missing: boolean;
  readonly isDefault: boolean;
}

/** The text a locale resolves to, and where it came from. */
export interface ResolvedMessage {
  readonly text: string | undefined;
  readonly source: 'locale' | 'default' | 'missing';
  readonly locale: string;
}

function tableOf(
  catalogue: MessageCatalogue,
  messageKey: string,
): Readonly<Record<string, string>> | undefined {
  return catalogue.messages[messageKey];
}

function storedText(
  catalogue: MessageCatalogue,
  messageKey: string,
  locale: string,
): string | undefined {
  const table = tableOf(catalogue, messageKey);
  if (table === undefined) return undefined;
  return table[locale];
}

function isMissing(text: string | undefined): boolean {
  return text === undefined || text.trim().length === 0;
}

/**
 * Resolves one message key for one locale.
 *
 * The order is the document's: the exact locale, then its language prefix (`pt` for `pt-PT`),
 * then the document default. `source` states which answered, so an editor can flag text that is
 * only a fallback instead of presenting it as a translation.
 */
export function translateMessage(
  catalogue: MessageCatalogue,
  messageKey: string,
  locale?: string,
): ResolvedMessage {
  const requested = locale ?? catalogue.defaultLocale;
  const exact = storedText(catalogue, messageKey, requested);
  if (!isMissing(exact) && exact !== undefined) {
    return { text: exact, source: 'locale', locale: requested };
  }
  const separator = requested.indexOf('-');
  if (separator > 0) {
    const prefix = requested.slice(0, separator);
    const fallback = storedText(catalogue, messageKey, prefix);
    if (!isMissing(fallback) && fallback !== undefined) {
      return { text: fallback, source: 'locale', locale: prefix };
    }
  }
  const fallback = storedText(catalogue, messageKey, catalogue.defaultLocale);
  if (!isMissing(fallback) && fallback !== undefined) {
    return { text: fallback, source: 'default', locale: catalogue.defaultLocale };
  }
  return { text: undefined, source: 'missing', locale: requested };
}

/** Every declared locale's state for one message key, in the catalogue's locale order. */
export function messageRows(
  catalogue: MessageCatalogue,
  messageKey: string,
): readonly MessageRow[] {
  return catalogue.locales.map((locale) => {
    const text = storedText(catalogue, messageKey, locale);
    const missing = isMissing(text);
    return {
      locale,
      ...(text === undefined ? {} : { text }),
      missing,
      isDefault: locale === catalogue.defaultLocale,
    };
  });
}

/** The declared locales that have no text for one key. */
export function missingMessageLocales(
  catalogue: MessageCatalogue,
  messageKey: string,
): readonly string[] {
  return messageRows(catalogue, messageKey)
    .filter((row) => row.missing)
    .map((row) => row.locale);
}

/** Whether one key is complete across every declared locale. */
export function messageComplete(catalogue: MessageCatalogue, messageKey: string): boolean {
  return missingMessageLocales(catalogue, messageKey).length === 0;
}

/** A new catalogue with one locale's text set for one key. */
export function setMessageText(
  catalogue: MessageCatalogue,
  messageKey: string,
  locale: string,
  text: string,
): MessageCatalogue {
  const existing = catalogue.messages[messageKey] ?? {};
  return {
    ...catalogue,
    messages: {
      ...catalogue.messages,
      [messageKey]: { ...existing, [locale]: text },
    },
  };
}

/**
 * Copies the document default's text into one locale, or into every locale missing text.
 *
 * The copy is explicit and leaves every locale that already has text alone, so an editor's
 * "copy from the document default" cannot overwrite a translation the author wrote.
 */
export function copyMessageFromDefault(
  catalogue: MessageCatalogue,
  messageKey: string,
  locale?: string,
): MessageCatalogue {
  const defaultText = storedText(catalogue, messageKey, catalogue.defaultLocale);
  if (isMissing(defaultText) || defaultText === undefined) return catalogue;
  const targets = locale === undefined ? missingMessageLocales(catalogue, messageKey) : [locale];
  let next = catalogue;
  for (const target of targets) {
    next = setMessageText(next, messageKey, target, defaultText);
  }
  return next;
}

/** Why a message-key rename did not happen. */
type MessageKeyRenameRefusal = 'empty' | 'collision';

/** The outcome of renaming a message key: the new catalogue, or the refusal. */
export type MessageKeyRename =
  | { readonly ok: true; readonly catalogue: MessageCatalogue }
  | { readonly ok: false; readonly reason: MessageKeyRenameRefusal };

/**
 * Renames one message key, carrying its text to the new name.
 *
 * A collision is refused rather than merged: two rules sharing a key would make one message
 * silently overwrite the other's translations, which is a decision for the author, not for a
 * keystroke in the key input.
 */
export function renameMessageKey(
  catalogue: MessageCatalogue,
  from: string,
  to: string,
): MessageKeyRename {
  const name = to.trim();
  if (name.length === 0) return { ok: false, reason: 'empty' };
  if (name === from) return { ok: true, catalogue };
  if (catalogue.messages[name] !== undefined) return { ok: false, reason: 'collision' };
  const text = catalogue.messages[from];
  const messages = { ...catalogue.messages };
  if (text !== undefined) {
    messages[name] = text;
    delete messages[from];
  }
  return { ok: true, catalogue: { ...catalogue, messages } };
}

/**
 * The document-level commands: message text, the locale policy, the edition, the primary
 * gate/screen, dataset pins, context roots, the hiding policy and the title.
 */

import { toContextRootKey } from '@azx-pbc/axiom-runtime';
import { namedMessageKeys } from '../../i18n/message-slots.js';
import { importTranslations } from '../../i18n/translations.js';
import type { AuthoringDatasetReference, AuthoringDocument } from '../../schema/document.js';
import { admitsLocale, titleMessageKey, undeclaredLocaleDetail } from '../../schema/document.js';
import type {
  AuthoringCommand,
  ContextRootSpec,
  DatasetPinSpec,
  SetPrimaryCommand,
} from '../commands.js';
import type { ApplyResult } from './shared.js';
import { withMintedText } from './message-keys.js';
import { applied, refuse, toContextRoot } from './shared.js';

export function setMessageTextIn(
  document: AuthoringDocument,
  messageKey: string,
  locale: string,
  text: string,
): ApplyResult {
  // A text is written for a slot the draft can render, or for an entry it already holds: an
  // unreachable key is invisible to every renderer and would reserve the slot against the
  // declaration that a typo was meant to name.
  if (
    !Object.hasOwn(document.messages, messageKey) &&
    !namedMessageKeys(document).has(messageKey)
  ) {
    return refuse(
      'UNKNOWN_MESSAGE',
      '$.messages',
      `message key \`${messageKey}\` is named by no declaration, rule or layout node in this draft`,
    );
  }
  // A text is written in a locale the catalogue owns for the same reason: an entry under an
  // undeclared tag renders nowhere, and the compile reports it as `MESSAGE_LOCALE` on a document
  // the author did not mean to break. `importTranslations` states the same rule.
  if (!admitsLocale(document, locale)) {
    return refuse('UNDECLARED_LOCALE', '$.locales', undeclaredLocaleDetail(document, locale));
  }
  const entry = document.messages[messageKey] ?? {};
  return applied({
    ...document,
    messages: { ...document.messages, [messageKey]: { ...entry, [locale]: text } },
  });
}

/**
 * The document at a new edition.
 *
 * A version identifies an artifact: the same `schemaVersion` with different declarations is a
 * second artifact claiming to be the first, so the only move is forward. A published field's
 * retirement is what a new edition is for, and this is the command that states it.
 */
export function setSchemaVersionIn(
  document: AuthoringDocument,
  schemaVersion: number,
): ApplyResult {
  if (schemaVersion <= document.schemaVersion) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.schemaVersion',
      `\`schemaVersion\` is ${String(schemaVersion)}; the draft already states ${String(document.schemaVersion)}, and an edition only moves forward`,
    );
  }
  return applied({ ...document, schemaVersion });
}

/**
 * The document under a new locale policy.
 *
 * A text filed under a locale the document no longer declares renders nowhere, and the compile
 * reports it as a catalogue defect rather than as a translation nobody needs, so the removal takes
 * those texts with it — in the same undo step, so a language dropped by mistake is one undo away.
 * An entry left with no texts is dropped: `messageEntry` states at least one, so keeping an empty
 * object would be a document the metaschema refuses.
 */
export function setLocalesIn(
  document: AuthoringDocument,
  locales: readonly string[],
  defaultLocale: string,
): ApplyResult {
  const declared = new Set(locales);
  const messages: [string, Readonly<Record<string, string>>][] = [];
  for (const [key, entry] of Object.entries(document.messages)) {
    const kept = Object.entries(entry).filter(([locale]) => declared.has(locale));
    if (kept.length === 0) continue;
    // Define own properties rather than assigning them, so a `__proto__` key stays data.
    messages.push([key, Object.fromEntries(kept)]);
  }
  return applied({
    ...document,
    messages: Object.fromEntries(messages),
    locales,
    defaultLocale,
  });
}

/** The translation entries a command states, filed under the locales the catalogue owns. */
type ImportTranslationsCommand = Extract<AuthoringCommand, { readonly kind: 'importTranslations' }>;

export function importTranslationsIn(
  document: AuthoringDocument,
  command: ImportTranslationsCommand,
): ApplyResult {
  const imported = importTranslations(document, command.translations);
  return imported.ok ? applied(imported.document) : { ok: false, refusal: imported.refusal };
}

/** Declares or repoints a section's primary designation. */
export function setPrimaryIn(document: AuthoringDocument, command: SetPrimaryCommand): ApplyResult {
  const rule = (document.rules ?? []).find((declared) => declared.ruleId === command.ruleId);
  const code = command.ruleKind === 'gate' ? 'UNKNOWN_GATE' : 'UNKNOWN_SCREEN';
  if (rule === undefined) {
    return refuse(code, '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  if (rule.kind !== command.ruleKind) {
    return refuse(
      code,
      '$.rules',
      `rule \`${command.ruleId}\` is a \`${rule.kind}\`, not a \`${command.ruleKind}\`; the primary of a section names a rule of that kind`,
    );
  }
  return applied({
    ...document,
    ...(command.ruleKind === 'gate'
      ? { primaryGateId: command.ruleId }
      : { primaryScreenId: command.ruleId }),
  });
}

/** Declares or moves a table pin, keeping declaration order stable. */
export function pinDatasetIn(document: AuthoringDocument, pin: DatasetPinSpec): ApplyResult {
  const datasets = document.datasets ?? [];
  const nextPin: AuthoringDatasetReference = {
    tableId: pin.tableId,
    tableVersion: pin.tableVersion,
  };
  const index = datasets.findIndex((declared) => declared.tableId === pin.tableId);
  const next: readonly AuthoringDatasetReference[] =
    index < 0
      ? [...datasets, nextPin]
      : datasets.map((entry, at) => (at === index ? nextPin : entry));
  return applied({ ...document, datasets: next });
}

export function unpinDatasetIn(document: AuthoringDocument, tableId: string): ApplyResult {
  const datasets = document.datasets ?? [];
  const next = datasets.filter((entry) => entry.tableId !== tableId);
  if (next.length === datasets.length) {
    return refuse('UNKNOWN_DATASET', '$.datasets', `this document pins no table \`${tableId}\``);
  }
  if (next.length > 0) return applied({ ...document, datasets: next });
  const { datasets: _removed, ...rest } = document;
  return applied(rest);
}

/** Declares or replaces one read-only evaluation root, matched by normalized root key while preserving authored `path`. */
export function setContextRootIn(document: AuthoringDocument, root: ContextRootSpec): ApplyResult {
  const normalized = toContextRoot(root);
  const targetKey = toContextRootKey(normalized.path);
  const roots = document.context?.roots ?? [];
  const index = roots.findIndex((declared) => toContextRootKey(declared.path) === targetKey);
  const next =
    index < 0
      ? [...roots, normalized]
      : roots.map((entry, at) => (at === index ? normalized : entry));
  return applied({ ...document, context: { roots: next } });
}

export function removeContextRootIn(document: AuthoringDocument, path: string): ApplyResult {
  const targetKey = toContextRootKey(path);
  const roots = document.context?.roots ?? [];
  const next = roots.filter((root) => toContextRootKey(root.path) !== targetKey);
  if (next.length === roots.length) {
    return refuse(
      'UNKNOWN_CONTEXT_ROOT',
      '$.context.roots',
      `this document declares no context root \`${path}\``,
    );
  }
  if (next.length > 0) return applied({ ...document, context: { roots: next } });
  const { context: _removed, ...rest } = document;
  return applied(rest);
}

export function setOnHideIn(
  document: AuthoringDocument,
  onHide: 'preserve' | 'exclude' | null,
): ApplyResult {
  if (onHide !== null) return applied({ ...document, onHide });
  const { onHide: _removed, ...rest } = document;
  return applied(rest);
}

export function setDocumentTitleIn(document: AuthoringDocument, text: string): ApplyResult {
  const key = titleMessageKey();
  const messages = withMintedText(document, [[key, text]]);
  if (!messages.ok) return messages;
  return applied({ ...document, titleKey: key, messages: messages.messages });
}

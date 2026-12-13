/**
 * The message catalogue's bookkeeping: which keys a member owns, which key a command would mint
 * that is already taken, and how a catalogue drops the entries nothing names any more.
 *
 * A key is derived from the member it labels, so these walks are the one place that knows the
 * naming scheme. Layout-owned keys are discovered in `layout.ts`, which owns the layout-slot walk;
 * importing it here would close a cycle.
 */

import { namedMessageKeyCounts, namedMessageKeys } from '../../i18n/message-slots.js';
import { documentTextLocale } from '../../i18n/text-locale.js';
import type {
  AuthoringCatalogue,
  AuthoringDocument,
  AuthoringField,
  AuthoringOption,
  AuthoringRule,
  AuthoredField,
} from '../../schema/document.js';
import {
  fieldDeclarationMessageKeys,
  fieldMessageKey,
  optionMessageKey,
} from '../../schema/document.js';
import type { AuthoringRefusal } from '../refusals.js';
import { authoringRefusal } from '../refusals.js';
import type { ApplyResult, MintedMessage } from './shared.js';
import { refuse } from './shared.js';

/**
 * A message key one command would mint that is already taken, or that it mints twice.
 *
 * A key is derived from the declaration it labels, so two declarations whose ids or option codes'
 * slugs coincide would file two texts under one key and one of them would be unreadable. Existing
 * catalogue entries and members that name a key both own it, including a key-only slot waiting for
 * text; the batch itself is checked at the same time. Two identical option codes collide here by
 * construction, because equal codes slug equally; the compiler's own `DUPLICATE_IDENTIFIER` stays
 * the authority for a document it reaches another way.
 */
export interface KeyCollision {
  readonly key: string;
  readonly scope: 'catalogue' | 'named' | 'command';
}

export function collidingKey(
  document: AuthoringDocument,
  messages: readonly MintedMessage[],
): KeyCollision | undefined {
  const named = messages.length === 0 ? undefined : namedMessageKeys(document);
  const seen = new Set<string>();
  for (const [key] of messages) {
    if (Object.hasOwn(document.messages, key)) return { key, scope: 'catalogue' };
    if (named?.has(key) === true) return { key, scope: 'named' };
    if (seen.has(key)) return { key, scope: 'command' };
    seen.add(key);
  }
  return undefined;
}

/** The refusal a minted-key collision earns, at the location the command would have written. */
export function refuseCollision(collision: KeyCollision, path: string): ApplyResult {
  return refuse(
    'DUPLICATE_ID',
    path,
    collision.scope === 'catalogue'
      ? `the message key \`${collision.key}\` this command files text under is already in the catalogue`
      : collision.scope === 'named'
        ? `the message key \`${collision.key}\` is already named by another member, so this command cannot declare the same slot`
        : `this command declares the message key \`${collision.key}\` twice; two members naming one key would file one text`,
  );
}

/** The refusal for a new slot that would adopt another member's key or catalogue text. */
export function refuseAdoptedMessageKey(
  document: AuthoringDocument,
  key: string,
  path: string,
): ApplyResult {
  const catalogued = Object.hasOwn(document.messages, key);
  return refuse(
    'DUPLICATE_ID',
    path,
    catalogued
      ? `the message key \`${key}\` is already in the catalogue, so this command cannot declare the same slot and share another member's text`
      : `the message key \`${key}\` is already named by another member, so this command cannot declare the same slot`,
  );
}

/**
 * The catalogue after writing the texts a command minted, or the refusal that says where they go.
 *
 * A literal is written in one locale — the document's default, or the sole locale it declares. A
 * document that states neither has nowhere to file the author's text, and dropping it would report
 * an unresolved message key rather than the cause, so the command is refused instead. Every
 * minting command goes through this one function, so no path can lose a label silently.
 */
export type MintedCatalogue =
  | { readonly ok: true; readonly messages: AuthoringCatalogue }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

export function withMintedText(
  document: AuthoringDocument,
  minted: readonly MintedMessage[],
): MintedCatalogue {
  if (minted.length === 0) return { ok: true, messages: document.messages };
  const locale = documentTextLocale(document);
  if (locale === undefined) {
    return {
      ok: false,
      refusal: authoringRefusal(
        'MALFORMED_COMMAND',
        '$.defaultLocale',
        'the document declares no default locale, so a minted label has nowhere to be written; start it with `createEmptySchema` or declare `defaultLocale`',
      ),
    };
  }
  const next: Record<string, Readonly<Record<string, string>>> = { ...document.messages };
  for (const [key, text] of minted) {
    const entry = next[key] ?? {};
    next[key] = { ...entry, [locale]: text };
  }
  return { ok: true, messages: next };
}

/** Every availability message key one declared option owns, excluding its identity label. */
export function optionAvailabilityMessageKeys(option: AuthoringOption): readonly string[] {
  return [
    ...(option.unavailableMessageKey === undefined ? [] : [option.unavailableMessageKey]),
    ...(option.unavailableWithheldMessageKey === undefined
      ? []
      : [option.unavailableWithheldMessageKey]),
    ...(option.suggests ?? []).map((suggestion) => suggestion.labelKey),
  ];
}

/** Every message key one declared option owns: its label, its reason and its alternatives' labels. */
export function optionOwnedMessageKeys(option: AuthoringOption): readonly string[] {
  return [option.labelKey, ...optionAvailabilityMessageKeys(option)];
}

/**
 * Every message key one declaration subtree owns.
 *
 * The canonical `field.<trail>` and `option.<trail>.<code>` names are included beside the keys the
 * declaration actually states, because `namedMessageKeys` names both: a hand-authored document may
 * file a label under a key it chose, while the derived name is still one this declaration owns.
 */
export function fieldOwnedMessageKeys(declaration: AuthoredField): readonly string[] {
  const keys: string[] = [];
  const visit = (field: AuthoringField, trail: readonly string[]): void => {
    keys.push(fieldMessageKey(trail));
    for (const key of [field.labelKey, field.descriptionKey, field.placeholderKey]) {
      if (key !== undefined) keys.push(key);
    }
    keys.push(...fieldDeclarationMessageKeys(field));
    for (const option of field.options ?? []) {
      keys.push(optionMessageKey(trail, option.code), ...optionOwnedMessageKeys(option));
    }
    for (const member of field.fields ?? []) visit(member, [...trail, member.fieldId]);
  };
  visit(declaration.field, declaration.trail);
  return keys;
}

/** Every message key one rule owns outside its alternatives. */
function ruleNonSuggestionMessageKeys(rule: AuthoringRule): readonly string[] {
  return [
    ...(rule.messageKey === undefined ? [] : [rule.messageKey]),
    ...(rule.withheldMessageKey === undefined ? [] : [rule.withheldMessageKey]),
    ...(rule.gate?.items ?? []).flatMap((item) => [
      item.messageKey,
      ...(item.withheldMessageKey === undefined ? [] : [item.withheldMessageKey]),
    ]),
    ...(rule.reasons ?? []).flatMap((reason) => [
      reason.messageKey,
      ...(reason.withheldMessageKey === undefined ? [] : [reason.withheldMessageKey]),
    ]),
  ];
}

/** Every message key one rule owns: its own text, its gate items, its screen reasons and its
 * alternatives. */
export function ruleOwnedMessageKeys(rule: AuthoringRule): readonly string[] {
  return [
    ...ruleNonSuggestionMessageKeys(rule),
    ...(rule.suggests ?? []).map((suggestion) => suggestion.labelKey),
  ];
}

/** A key two slots in one command would name, whether either slot writes text yet. */
export function sameCommandMessageKeyCollision(
  written: readonly MintedMessage[],
  claimed: readonly string[],
  otherClaims: readonly string[] = [],
): KeyCollision | undefined {
  const seen = new Set(written.map(([key]) => key));
  for (const key of [...otherClaims, ...claimed]) {
    if (seen.has(key)) return { key, scope: 'command' };
    seen.add(key);
  }
  return undefined;
}

/** A claimed key another member owns, allowing slots the member being edited already names. */
export function foreignMessageKey(
  document: AuthoringDocument,
  owned: readonly string[],
  claimed: readonly string[],
): string | undefined {
  if (claimed.length === 0) return undefined;
  const named = namedMessageKeyCounts(document);
  const own = new Map<string, number>();
  for (const key of owned) own.set(key, (own.get(key) ?? 0) + 1);
  return claimed.find((key) => {
    const ownCount = own.get(key) ?? 0;
    return (
      (named.get(key) ?? 0) > ownCount || (ownCount === 0 && Object.hasOwn(document.messages, key))
    );
  });
}

/** The catalogue without the keys a rewrite dropped; an entry is never left empty. */
function withoutMessages(
  document: AuthoringDocument,
  keys: ReadonlySet<string>,
): AuthoringCatalogue {
  if (keys.size === 0) return document.messages;
  const next: [string, Readonly<Record<string, string>>][] = [];
  for (const [key, entry] of Object.entries(document.messages)) {
    if (!keys.has(key)) next.push([key, entry]);
  }
  return Object.fromEntries(next);
}

/**
 * The catalogue without the entries nothing names any more.
 *
 * A rewrite that clears a slot leaves its text behind: it renders nowhere, it ships in the
 * compiled artifact's `messages`, and it reserves the key against the member a later command would
 * mint. A key another declaration, rule or layout node still names stays, because a hand-authored
 * document may file two slots under one entry.
 */
export function withoutUnnamedMessages(
  document: AuthoringDocument,
  owned: readonly string[],
): AuthoringCatalogue {
  if (owned.length === 0) return document.messages;
  const stillNamed = namedMessageKeys(document);
  const dropped = new Set(owned.filter((key) => !stillNamed.has(key)));
  return withoutMessages(document, dropped);
}

/**
 * The message keys a rewrite minted that another member's catalogue entry or declaration owns.
 *
 * Unlike `collidingKey`, a key the edited slot already owns is not a collision: an edited gate
 * item keeps its id and therefore its key, and writing the author's new text under it is the
 * edit. The allowed set is exactly the prior keys the command is entitled to rewrite; every
 * unchanged slot's keys stay foreign.
 */
export function foreignKeyCollision(
  document: AuthoringDocument,
  written: readonly MintedMessage[],
  allowed: ReadonlySet<string>,
): KeyCollision | undefined {
  const named = written.length === 0 ? undefined : namedMessageKeys(document);
  const seen = new Set<string>();
  for (const [key] of written) {
    if (Object.hasOwn(document.messages, key) && !allowed.has(key)) {
      return { key, scope: 'catalogue' };
    }
    if (named?.has(key) === true && !allowed.has(key)) return { key, scope: 'named' };
    if (seen.has(key)) return { key, scope: 'command' };
    seen.add(key);
  }
  return undefined;
}

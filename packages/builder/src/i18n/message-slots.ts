import { readLayout } from '@azx-pbc/axiom-compiler';
import { isRecord } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument } from '../schema/document.js';
import {
  authoredFields,
  fieldDeclarationMessageKeys,
  fieldMessageKey,
  optionMessageKey,
} from '../schema/document.js';

/**
 * The message keys a draft can render.
 *
 * A catalogue entry is only worth writing when something names it: the document title, a field's
 * label, help or placeholder, an option's label or availability reason, an alternative's label, a
 * rule's message, or a layout node's title, text, description or readout label. A text filed under a key nothing names is invisible to every renderer, and it
 * is not harmless — the next declaration whose id or option code slugs to that key is refused as
 * a duplicate, so a typo silently reserves the slot for a field the author has not written yet.
 *
 * The three walks below are the builder's answer to a question the compiler already answers for
 * the opposite direction (`unresolvedMessageKeys` reports a key *used* but not declared). Reading
 * the layout through the compiler's own `readLayout` keeps the node shape in one place; the
 * member names a layout slot may use are pinned against the compiler's `MESSAGE_SLOTS` by a test.
 */

/** Every string a document names as a message key through a member the slot table declares. */
function countKeys(value: unknown, counts: Map<string, number>): void {
  if (Array.isArray(value)) {
    for (const entry of value) countKeys(entry, counts);
    return;
  }
  if (!isRecord(value)) return;
  for (const [name, member] of Object.entries(value)) {
    if (name === 'messageKey' && typeof member === 'string') countKey(counts, member);
    else countKeys(member, counts);
  }
}

function countKey(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** The message keys one layout node and its children name. */
function countLayoutKeys(nodes: ReturnType<typeof readLayout>, counts: Map<string, number>): void {
  for (const node of nodes) {
    for (const key of [node.titleKey, node.descriptionKey, node.textKey]) {
      if (key !== undefined) countKey(counts, key);
    }
    for (const readout of node.readouts) {
      if (readout.labelKey !== undefined) countKey(counts, readout.labelKey);
    }
    countLayoutKeys(node.children, counts);
  }
}

/**
 * Every message key this draft names, with the number of declaring members that name it.
 *
 * The catalogue is not consulted: this is the answer to "does something render this key", and a
 * caller that wants "can this key be written" adds the entries the catalogue already holds, so a
 * document loaded from disk can still correct a text it carries. The count lets an edit tell a key
 * that is a slot's own from one another member also names: two members naming one key are two
 * renderings of one sentence, so neither may rewrite it on the other's behalf.
 */
export function namedMessageKeyCounts(document: AuthoringDocument): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  if (document.titleKey !== undefined) countKey(counts, document.titleKey);
  for (const { field, trail } of authoredFields(document)) {
    countKey(counts, fieldMessageKey(trail));
    for (const key of [field.labelKey, field.descriptionKey, field.placeholderKey]) {
      if (key !== undefined) countKey(counts, key);
    }
    for (const key of fieldDeclarationMessageKeys(field)) countKey(counts, key);
    for (const option of field.options ?? []) {
      countKey(counts, option.labelKey);
      countKey(counts, optionMessageKey(trail, option.code));
      if (option.unavailableMessageKey !== undefined)
        countKey(counts, option.unavailableMessageKey);
      for (const suggestion of option.suggests ?? []) countKey(counts, suggestion.labelKey);
    }
  }
  // A rule's own messages sit under `messageKey`: its own, its gate items' and its screen
  // reasons'. One walk over the rule list names those without restating the shapes. An
  // alternative's label sits under `labelKey` like a field's, so it is named beside them.
  for (const rule of document.rules ?? []) {
    for (const suggestion of rule.suggests ?? []) countKey(counts, suggestion.labelKey);
  }
  countKeys(document.rules ?? [], counts);
  countLayoutKeys(readLayout(document), counts);
  return counts;
}

/**
 * Every message key this draft names, from its declarations, its rules and its layout.
 *
 * The set is the count map's keys: a member that names a key makes it renderable, however many
 * members name it.
 */
export function namedMessageKeys(document: AuthoringDocument): ReadonlySet<string> {
  return new Set(namedMessageKeyCounts(document).keys());
}

import { readLayout } from '@azx-pbc/axiom-compiler';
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
 * The walks below are the builder's answer to a question the compiler already answers for
 * the opposite direction (`unresolvedMessageKeys` reports a key *used* but not declared). Reading
 * the layout through the compiler's own `readLayout` keeps the node shape in one place; the
 * member names a layout slot may use are pinned against the compiler's `MESSAGE_SLOTS` by a test.
 */

/** Every string a document names as a message key through a member the slot table declares. */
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
      if (option.unavailableWithheldMessageKey !== undefined) {
        countKey(counts, option.unavailableWithheldMessageKey);
      }
      for (const suggestion of option.suggests ?? []) countKey(counts, suggestion.labelKey);
    }
  }
  // A rule's messages sit on the rule, its gate items and its screen reasons. The walk is typed
  // rather than recursive by property name, so an expression parameter literally named
  // `messageKey` or `withheldMessageKey` is an argument of a sentence and never a slot.
  for (const rule of document.rules ?? []) {
    if (rule.messageKey !== undefined) countKey(counts, rule.messageKey);
    if (rule.withheldMessageKey !== undefined) countKey(counts, rule.withheldMessageKey);
    for (const item of rule.gate?.items ?? []) {
      countKey(counts, item.messageKey);
      if (item.withheldMessageKey !== undefined) countKey(counts, item.withheldMessageKey);
    }
    for (const reason of rule.reasons ?? []) {
      countKey(counts, reason.messageKey);
      if (reason.withheldMessageKey !== undefined) countKey(counts, reason.withheldMessageKey);
    }
    for (const suggestion of rule.suggests ?? []) countKey(counts, suggestion.labelKey);
  }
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

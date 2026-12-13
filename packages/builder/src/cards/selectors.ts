import type { SchemaDiagnostic, TranslationGap } from '@azx-pbc/axiom-compiler';
import { parseDocumentPath } from '@azx-pbc/axiom-compiler';
import type { Control, Primitive } from '@azx-pbc/axiom-runtime';
import { isRecord } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument, AuthoringField, AuthoringLayoutNode } from '../schema/document.js';
import {
  authoredFields,
  fieldDeclarationMessageKeys,
  fieldMessageKey,
  optionMessageKey,
} from '../schema/document.js';
import type { PublishedBaseline } from '../store/published.js';
import { publishedFields } from '../store/published.js';
import { translationGaps } from '../i18n/gaps.js';

/**
 * The card projection an authoring UI renders.
 *
 * A card is one declaration as a list row: its identity, its label key, the control it offers,
 * whether it is published and retired, the diagnostics that belong to it and the translations it
 * is missing. The projection is pure — it reads the document, the baseline and a diagnostic list
 * and returns plain data — so a host renders it in React, in a template language, or in a test
 * without the store running.
 *
 * A diagnostic reaches its card by location. The compiler states a metaschema refusal's location
 * as `instancePath`, and the semantic walkers state the same location as a rendered `path`; both
 * spellings are read here, through the compiler's own path reader rather than a second reading of
 * its notation, so a rule's expression error lands on the card of the field the rule targets and a
 * message's locale gap lands on the card of the field whose label it is. A path the reader refuses
 * names no card: an unmapped diagnostic is reported as unattached, which a caller sees, instead of
 * a card selector failing a whole list or attaching the reason to a declaration it never named.
 *
 * `fieldCards` is one walk of the declarations to build the index below, then one pass over the
 * diagnostics and one over the gaps: `O(F + D + G)`. Resolving each diagnostic on its own would
 * re-walk the declaration tree per (card, diagnostic) pair — `O(F·D·F)` — which a form with a few
 * hundred fields pays per keystroke, so the index is built once and shared by both projections.
 */

/** What a caller may supply that the document does not derive. */
export interface CardContext {
  /** The published baseline, so a card states whether its declaration is immutable. */
  readonly published?: PublishedBaseline | undefined;
  /** The diagnostics to distribute; the store's `getState().diagnostics` is the source. */
  readonly diagnostics?: readonly SchemaDiagnostic[] | undefined;
}

/** One declaration as a card. */
export interface FieldCard {
  readonly fieldId: string;
  /** The message key the field's label renders from. */
  readonly labelKey: string | undefined;
  readonly primitive: Primitive;
  readonly control: Control | undefined;
  /** Whether the published baseline already carries this field. */
  readonly published: boolean;
  /** Whether the field is retired, `annotations.deprecated`. */
  readonly deprecated: boolean;
  /** Every diagnostic that belongs to this declaration, in the order it was reported. */
  readonly diagnostics: readonly SchemaDiagnostic[];
  /** Every declared locale one of this declaration's messages is missing. */
  readonly translationGaps: readonly TranslationGap[];
}

/**
 * Every message key one declaration states by its own members.
 *
 * This is the declaration half of the message-key index: label, description, placeholder, option
 * labels, availability reasons and alternative labels. A member's keys are that member's own
 * entry, not its container's, so the index
 * that walks `authoredFields` reads each declaration once instead of re-walking every container's
 * subtree. A rule's message is the other half, and `cardIndexOf` adds it for the card the rule
 * names.
 */
function messageKeysOf(field: AuthoringField, trail: readonly string[]): readonly string[] {
  const keys = [
    fieldMessageKey(trail),
    field.labelKey ?? '',
    field.descriptionKey ?? '',
    field.placeholderKey ?? '',
    ...fieldDeclarationMessageKeys(field),
  ];
  for (const option of field.options ?? []) {
    // An option is named by the key it states and by the key its code derives; both spellings
    // resolve to the same card. Its availability reason, the parameter-free sentence it states
    // when that reason's arguments are withheld, and its alternatives belong there too.
    keys.push(option.labelKey, optionMessageKey(trail, option.code));
    if (option.unavailableMessageKey !== undefined) keys.push(option.unavailableMessageKey);
    if (option.unavailableWithheldMessageKey !== undefined) {
      keys.push(option.unavailableWithheldMessageKey);
    }
    for (const suggestion of option.suggests ?? []) keys.push(suggestion.labelKey);
  }
  return keys.filter((key) => key !== '');
}

/**
 * The two lookups a diagnostic or a gap resolves through, built once per projection.
 *
 * `cardOfFieldId` answers "which card owns this declaration" for every id at any nesting level,
 * and `cardOfMessage` answers "which card owns this message key" for every key a declaration or a
 * rule names. The first owner in declaration order wins, which is the order the projection
 * reports, so a key stated twice lands on the card a reader sees first.
 */
interface CardIndex {
  readonly cardOfFieldId: ReadonlyMap<string, string>;
  readonly cardOfMessage: ReadonlyMap<string, string>;
}

function cardIndexOf(document: AuthoringDocument): CardIndex {
  const topLevel = new Set(document.fields.map((field) => field.fieldId));
  const cardOfFieldId = new Map<string, string>();
  const cardOfMessage = new Map<string, string>();
  for (const { field, trail } of authoredFields(document)) {
    const outer = trail[0];
    if (outer === undefined || !topLevel.has(outer)) continue;
    if (!cardOfFieldId.has(field.fieldId)) cardOfFieldId.set(field.fieldId, outer);
    for (const key of messageKeysOf(field, trail)) {
      if (!cardOfMessage.has(key)) cardOfMessage.set(key, outer);
    }
  }
  // A rule's own messages, its gate items', its screen reasons' and every withheld alternate are
  // its card's too: the card their diagnostics and translation gaps are placed on.
  for (const rule of document.rules ?? []) {
    const owner = cardOfFieldId.get(rule.fieldId ?? rule.targetFieldId ?? '');
    if (owner === undefined) continue;
    const keys = [
      rule.messageKey,
      rule.withheldMessageKey,
      ...(rule.gate?.items ?? []).flatMap((item) => [item.messageKey, item.withheldMessageKey]),
      ...(rule.reasons ?? []).flatMap((reason) => [reason.messageKey, reason.withheldMessageKey]),
      ...(rule.suggests ?? []).map((suggestion) => suggestion.labelKey),
    ];
    for (const key of keys) {
      if (key !== undefined && !cardOfMessage.has(key)) cardOfMessage.set(key, owner);
    }
  }
  return { cardOfFieldId, cardOfMessage };
}

/**
 * The layout node an index path reaches, narrowed to the record its members are read from.
 *
 * The compiler renders a node's child as `${node}.children[${index}]`, so `children` is the
 * descent marker between a node and its child index rather than a step of its own: a path
 * `$.layout[0].children[1]` names the second child of the first node. A diagnostic about a
 * node's *member* (`$.layout[1].colSpan`) names the node first and the member after it, so the
 * walk stops at the first non-index step once a node is reached: the card a layout refusal
 * belongs to is the card of the field that node places.
 */
function layoutNodeAt(
  layout: readonly AuthoringLayoutNode[],
  path: readonly (string | number)[],
): AuthoringLayoutNode | undefined {
  let nodes = layout;
  let found: AuthoringLayoutNode | undefined;
  for (const step of path) {
    if (step === 'children') continue;
    if (typeof step !== 'number') return found;
    const node = nodes[step];
    if (node === undefined) return undefined;
    found = node;
    const children = node['children'];
    nodes = Array.isArray(children) ? children.filter(isRecord) : [];
  }
  return found;
}

/**
 * The steps a diagnostic's location names, or `undefined` when it names none.
 *
 * `instancePath` is already the structured steps a metaschema walk resolved against the document,
 * so it is read as it stands; a rendered `path` has to be read back through the notation's own
 * parser, and a path that parser refuses is a location no card can be attached to.
 */
function locationOf(diagnostic: SchemaDiagnostic): readonly (string | number)[] | undefined {
  if (diagnostic.instancePath !== undefined) return diagnostic.instancePath;
  const read = parseDocumentPath(diagnostic.path);
  return read.ok ? read.segments : undefined;
}

/**
 * The card a diagnostic belongs to, or `undefined` when it belongs to none.
 *
 * A diagnostic about the document itself (`$.locales`, `$.schemaId`) belongs to no card: there is
 * no declaration that owns it, and pretending one does would put a document-level repair on an
 * author's field.
 */
function cardForDiagnostic(
  document: AuthoringDocument,
  index: CardIndex,
  diagnostic: SchemaDiagnostic,
): string | undefined {
  const segments = locationOf(diagnostic);
  if (segments === undefined) return undefined;
  const [root, second] = segments;
  if (root === 'fields' && typeof second === 'number') {
    return document.fields[second]?.fieldId;
  }
  if (root === 'rules' && typeof second === 'number') {
    const rule = document.rules?.[second];
    if (rule === undefined) return undefined;
    return index.cardOfFieldId.get(rule.fieldId ?? rule.targetFieldId ?? '');
  }
  if (root === 'layout') {
    const node = layoutNodeAt(document.layout, segments.slice(1));
    const fieldId = node?.['fieldId'];
    return typeof fieldId === 'string' ? index.cardOfFieldId.get(fieldId) : undefined;
  }
  if (root === 'messages') {
    const key = typeof second === 'string' ? second : diagnostic.messageKey;
    return key === undefined ? undefined : index.cardOfMessage.get(key);
  }
  return undefined;
}

/**
 * The card a diagnostic belongs to, or `undefined` when it belongs to none.
 *
 * A caller distributing one diagnostic asks this; a caller distributing a list asks `fieldCards`
 * or `unattachedDiagnostics`, which build the declaration index once instead of per diagnostic.
 */
export function diagnosticCardField(
  document: AuthoringDocument,
  diagnostic: SchemaDiagnostic,
): string | undefined {
  return cardForDiagnostic(document, cardIndexOf(document), diagnostic);
}

/** The diagnostics that belong to no declared field's card. */
export function unattachedDiagnostics(
  document: AuthoringDocument,
  diagnostics: readonly SchemaDiagnostic[],
): readonly SchemaDiagnostic[] {
  const index = cardIndexOf(document);
  return diagnostics.filter(
    (diagnostic) => cardForDiagnostic(document, index, diagnostic) === undefined,
  );
}

/**
 * The top-level field each declaration or rule message belongs to, built once for projections
 * that resolve many keys. A form title or a record-scoped gate has no owning field and is absent.
 */
export function messageCardFieldIds(document: AuthoringDocument): ReadonlyMap<string, string> {
  return cardIndexOf(document).cardOfMessage;
}

/** The diagnostics and gaps of one card, grouped by the card that owns them. */
function grouped<T>(
  items: readonly T[],
  cardOf: (item: T) => string | undefined,
): ReadonlyMap<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const card = cardOf(item);
    if (card === undefined) continue;
    const held = grouped.get(card);
    if (held === undefined) grouped.set(card, [item]);
    else held.push(item);
  }
  return grouped;
}

/**
 * One card per top-level declaration, in declaration order.
 *
 * A member lives inside its container's card rather than beside it: the container is what the
 * layout places and what a UI renders as one repeating structure, and the diagnostics the
 * compiler reports for a member are located under the container in the document, so a second
 * card for the member would move a defect away from the declaration that owns it. A rule's
 * message is the card's too, whichever member the rule names, because that is the card the rule's
 * diagnostic is placed on.
 */
export function fieldCards(
  document: AuthoringDocument,
  context: CardContext = {},
): readonly FieldCard[] {
  const index = cardIndexOf(document);
  const published = publishedFields(document, context.published);
  const diagnostics = grouped(context.diagnostics ?? [], (diagnostic) =>
    cardForDiagnostic(document, index, diagnostic),
  );
  const gaps = grouped(translationGaps(document), (gap) => index.cardOfMessage.get(gap.messageKey));
  return document.fields.map((field) => ({
    fieldId: field.fieldId,
    labelKey: field.labelKey,
    primitive: field.primitive,
    control: field.control,
    published: published.has(field.fieldId),
    deprecated: field.annotations?.['deprecated'] === true,
    diagnostics: diagnostics.get(field.fieldId) ?? [],
    translationGaps: gaps.get(field.fieldId) ?? [],
  }));
}

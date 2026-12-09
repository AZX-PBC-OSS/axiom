import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  GateItemSpec,
} from '@azx-pbc/axiom-builder';
import {
  authoredFields,
  documentTextLocale,
  gateItemMessageKey,
  ruleMessageKey,
} from '@azx-pbc/axiom-builder';
import type { EmittedRule } from '../rules/templates.js';
import { HOST_MESSAGE_KEY } from '../rules/host-message.js';
import type {
  ReadableRule,
  RuleContext,
  RuleField,
  RuleSection,
  RuleTable,
} from '../rules/types.js';
import { catalogueEntry, textInLocale } from './catalogue.js';

/**
 * Pure, stateless document-bridge helpers connecting `@azx-pbc/axiom-builder` documents to the
 * controlled authoring surfaces in `@azx-pbc/axiom-form-builder`.
 *
 * The surfaces are store-free: they read `RuleContext`/`ReadableRule` descriptors and emit
 * `EmittedRule` values. These helpers project an `AuthoringDocument` into those descriptors,
 * allocate collision-free rule identifiers, and map an emitted rule to `AuthoringCommand` steps.
 */

const IDENTIFIER_MAX_LENGTH = 64;
const CAPABILITY_RULE_PREFIX = 'r_cap_';

/** Optional localisation and host-dataset overrides for `ruleContextOf`. */
export interface RuleContextOptions {
  /** Fallback label for a layout section that declares no title text. */
  readonly defaultSectionLabel?: string | undefined;
  /** Fallback label for a wizard step that declares no title text. */
  readonly defaultStepLabel?: string | undefined;
  /** Host lookup/decision/set tables available to rules in this document. */
  readonly tables?: readonly RuleTable[] | undefined;
}

/**
 * Optional occupied-id source for `commandsForRule` when an emitted rule omits `ruleId`.
 *
 * Pass either the authoring document (whose `rules` supply occupied ids) or an explicit list of
 * occupied ids, never both.
 */
type RuleIdAvoidance =
  | {
      readonly document?: Pick<AuthoringDocument, 'rules'> | undefined;
      readonly existingRuleIds?: never;
    }
  | {
      readonly document?: never;
      readonly existingRuleIds?: readonly string[] | undefined;
    };

/** Optional multi-locale translation and rule-id avoidance settings for `commandsForRule`. */
export type RuleCommandOptions = {
  /**
   * Additional locale texts to write after the rule is added, keyed by canonical locale tag.
   *
   * `addRule` files the rule's own text, and every gate item's, under the key that text landed in
   * the document's default locale. Supplying `translations` appends one `setMessageText` command per
   * non-empty locale entry, addressed to those same keys, so a host can commit a rule and its
   * translations in one sequence.
   */
  readonly translations?: Readonly<Record<string, string>> | undefined;
  /**
   * The locale `message` was written in; skipped from `translations` so the default text is not
   * written twice when the caller passes a full locale map.
   */
  readonly defaultLocale?: string | undefined;
} & RuleIdAvoidance;

/** Narrows an unknown layout node to a plain object record without casting. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/** The text of one message key in `locale`, falling back to the document's text locale. */
function textOf(document: AuthoringDocument, key: string | undefined, locale: string): string {
  if (key === undefined) return '';
  const entry = catalogueEntry(document, key);
  return textInLocale(entry, locale) ?? textInLocale(entry, documentTextLocale(document)) ?? key;
}

/** One declaration as the rule editors name it, with its members for an array of rows. */
function ruleFieldOf(
  document: AuthoringDocument,
  field: AuthoringField,
  locale: string,
): RuleField {
  return {
    fieldId: field.fieldId,
    label: textOf(document, field.labelKey, locale),
    primitive: field.primitive,
    ...(field.currency === undefined ? {} : { currency: field.currency }),
    ...(field.scale === undefined ? {} : { scale: field.scale }),
    ...(field.items === undefined ? {} : { itemPrimitive: field.items.primitive }),
    ...(field.options === undefined
      ? {}
      : { optionCodes: field.options.map((option) => String(option.code)) }),
    ...(field.annotations?.['deprecated'] === true ? { deprecated: true } : {}),
    ...(field.fields === undefined
      ? {}
      : {
          columns: field.fields.map((member) => ({
            fieldId: member.fieldId,
            label: textOf(document, member.labelKey, locale),
            primitive: member.primitive,
            ...(member.currency === undefined ? {} : { currency: member.currency }),
            ...(member.scale === undefined ? {} : { scale: member.scale }),
          })),
        }),
  };
}

/** Every declared non-retired field id, including the members nested inside a table's rows. */
function targetableIds(document: AuthoringDocument): ReadonlySet<string> {
  return new Set(
    authoredFields(document)
      .filter(({ field }) => field.annotations?.['deprecated'] !== true)
      .map(({ field }) => field.fieldId),
  );
}

/** Every declared non-retired field id inside one section's subtree, in document order. */
function fieldsUnder(document: AuthoringDocument, nodes: readonly unknown[]): readonly string[] {
  // The walk is generic over every container kind: a group, a wizard and a step all hold their
  // rows in `children`, so a page whose questions sit inside a group reports those questions.
  // Retired fields are omitted because the store refuses new section rules that target them.
  const targetable = targetableIds(document);
  const found: string[] = [];
  const visit = (entries: readonly unknown[]): void => {
    for (const entry of entries) {
      if (!isRecord(entry)) continue;
      const fieldId = entry['fieldId'];
      if (typeof fieldId === 'string') found.push(fieldId);
      const children = entry['children'];
      if (Array.isArray(children)) visit(children);
    }
  };
  visit(nodes);
  return found.filter((id) => targetable.has(id));
}

/** Every section or wizard step of the layout, with the fields it holds, so a rule can target it. */
function sectionsOf(
  document: AuthoringDocument,
  locale: string,
  options?: RuleContextOptions,
): readonly RuleSection[] {
  const defaultSectionLabel = options?.defaultSectionLabel ?? 'Section';
  const defaultStepLabel = options?.defaultStepLabel ?? 'Page';
  const found: RuleSection[] = [];
  const visit = (nodes: readonly unknown[]): void => {
    for (const entry of nodes) {
      if (!isRecord(entry)) continue;
      const kind = entry['kind'];
      const key = entry['titleKey'];
      const children = entry['children'];
      if ((kind === 'section' || kind === 'step') && Array.isArray(children)) {
        const titleKey = typeof key === 'string' ? key : undefined;
        // A wizard step is the page an author restricts, so it is a target beside a section.
        const id = entry[kind === 'step' ? 'stepId' : 'sectionId'];
        found.push({
          sectionId: typeof id === 'string' ? id : (titleKey ?? kind),
          label:
            textOf(document, titleKey, locale) ||
            (kind === 'step' ? defaultStepLabel : defaultSectionLabel),
          fieldIds: fieldsUnder(document, children),
        });
      }
      if (Array.isArray(children)) visit(children);
    }
  };
  visit(document.layout);
  return found;
}

/** The descriptor set the rule, condition, and validation editors build their sentences from. */
export function ruleContextOf(
  document: AuthoringDocument,
  locale: string,
  options?: RuleContextOptions,
): RuleContext {
  return {
    fields: document.fields.map((field) => ruleFieldOf(document, field, locale)),
    sections: sectionsOf(document, locale, options),
    ...(options?.tables === undefined ? {} : { tables: options.tables }),
  };
}

/** Every declared rule as `RuleList` renders it, with the message key it resolves to. */
export function readableRulesOf(document: AuthoringDocument): readonly ReadableRule[] {
  return (document.rules ?? []).map((rule) => ({
    ruleId: rule.ruleId,
    kind: rule.kind,
    scope: rule.scope,
    expr: rule.expr,
    ...(rule.fieldId === undefined ? {} : { fieldId: rule.fieldId }),
    ...(rule.fieldIds === undefined ? {} : { fieldIds: rule.fieldIds }),
    ...(rule.messageKey === undefined ? {} : { messageKey: rule.messageKey }),
    ...(rule.severity === undefined ? {} : { severity: rule.severity }),
    ...(rule.gate === undefined
      ? {}
      : {
          gate: {
            hard: rule.gate.hard,
            ...(rule.gate.activeWhen === undefined ? {} : { activeWhen: rule.gate.activeWhen }),
            items: rule.gate.items.map((item) => ({
              itemId: item.itemId,
              messageKey: item.messageKey,
              expr: item.expr,
            })),
          },
        }),
  }));
}

/** Deterministic 32-bit FNV-1a digest as 8 lower-case hex characters, with zero crypto imports. */
function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function trimUnderscores(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === 0x5f) start += 1;
  while (end > start && value.charCodeAt(end - 1) === 0x5f) end -= 1;
  return start === 0 && end === value.length ? value : value.slice(start, end);
}

/**
 * A stable rule id for one page's capability restriction, inside the 64-character identifier
 * grammar.
 *
 * Section and step ids may carry dots (`layout.section.window`), mixed case, or exceed the
 * identifier ceiling. Whenever sanitization changes the raw id or the prefixed id would exceed
 * the ceiling, an 8-hex-char deterministic FNV-1a suffix is appended so distinct ids such as
 * `layout.section.window` and `layout_section_window` can never collide.
 */
export function capabilityRuleId(sectionId: string): string {
  const sanitized = trimUnderscores(sectionId.toLowerCase().replace(/[^a-z0-9_]+/gu, '_'));
  const stem = sanitized === '' ? 'page' : sanitized;
  const direct = `${CAPABILITY_RULE_PREFIX}${stem}`;
  if (sanitized === sectionId && stem === sectionId && direct.length <= IDENTIFIER_MAX_LENGTH) {
    return direct;
  }
  const digest = fnv1aHex(sectionId);
  const maxStem = IDENTIFIER_MAX_LENGTH - CAPABILITY_RULE_PREFIX.length - digest.length - 1;
  const truncated = trimUnderscores(stem.slice(0, maxStem)) || 'page';
  return `${CAPABILITY_RULE_PREFIX}${truncated}_${digest}`;
}

/** Allocates a rule id absent from `declared`, starting from `base` inside the 64-char ceiling. */
function allocateFreshRuleId(declared: ReadonlySet<string>, base: string): string {
  const stem = base.slice(0, IDENTIFIER_MAX_LENGTH);
  if (!declared.has(stem)) return stem;
  for (let suffix = 2; ; suffix += 1) {
    const tail = `_${String(suffix)}`;
    const prefix = stem.slice(0, Math.max(1, IDENTIFIER_MAX_LENGTH - tail.length));
    const candidate = `${prefix}${tail}`;
    if (!declared.has(candidate)) return candidate;
  }
}

/**
 * A rule id no declared rule holds, from the base the caller names.
 *
 * `addRule` refuses a duplicate id rather than renumbering it, and the message key is minted from
 * the id, so two checks added after one has been removed must still get two distinct ids.
 */
export function freshRuleId(document: AuthoringDocument, base: string): string {
  const declared = new Set((document.rules ?? []).map((rule) => rule.ruleId));
  return allocateFreshRuleId(declared, base);
}

/** Maps all emitted gate items into the non-empty tuple `addRule` requires. */
function mappedGateItems(
  ruleId: string,
  gate: NonNullable<EmittedRule['gate']>,
  message: string,
  pendingKey: string | undefined,
): readonly [GateItemSpec, ...GateItemSpec[]] {
  // A host that supplies the literal text sends it and lets the store mint the item's key. A host
  // that named the key itself and holds the text elsewhere sends that key instead, so the item's
  // slot is declared with no sentence written into it.
  const text = pendingKey === undefined ? { message } : { messageKey: pendingKey };
  const [first, ...rest] = gate.items;
  if (first === undefined) {
    // A gate declares at least one item, which is the shape the union states; a gate
    // without one is not a document the metaschema admits.
    const stem = ruleId.slice(0, IDENTIFIER_MAX_LENGTH - 5).replace(/_+$/u, '') || 'r';
    return [
      {
        itemId: `${stem}_item`,
        ...text,
        expression: { mode: 'advanced', source: 'true' },
      },
    ];
  }
  const toSpec = (item: NonNullable<EmittedRule['gate']>['items'][number]): GateItemSpec => ({
    itemId: item.itemId,
    ...text,
    expression: { mode: 'advanced', source: item.expr },
  });
  return [toSpec(first), ...rest.map(toSpec)];
}

/**
 * The command sequence a committed `EmittedRule` becomes.
 *
 * `RuleBuilder` hands back an `EmittedRule` whose expression is canonical Expr v1 source. A host
 * that supplies a sentence can also name its key; otherwise `addRule` mints the key the text is
 * filed under. A host that names the key and supplies no text declares the slot for its own message
 * editor to fill. The `HOST_MESSAGE_KEY` placeholder a host-driven builder emits is neither: it
 * never reaches a document, and the host's text is filed under the minted key instead.
 *
 * When `options.translations` is supplied, a `setMessageText` command is appended for every
 * non-empty additional locale, addressed to the key the text actually landed under.
 */
export function commandsForRule(
  rule: EmittedRule,
  message: string,
  options?: RuleCommandOptions,
): readonly [AuthoringCommand, ...AuthoringCommand[]] {
  if (options?.document !== undefined && options.existingRuleIds !== undefined) {
    throw new TypeError(
      'commandsForRule: pass either `options.document` or `options.existingRuleIds`, not both',
    );
  }
  const defaultBase = rule.kind === 'defaultCompute' ? 'r_default_compute' : `r_${rule.kind}`;
  let ruleId: string;
  if (rule.ruleId !== undefined) {
    // An author-supplied id stays exact, including a duplicate the store must refuse rather than
    // silently rename.
    ruleId = rule.ruleId;
  } else if (options?.document !== undefined) {
    ruleId = allocateFreshRuleId(
      new Set((options.document.rules ?? []).map((entry) => entry.ruleId)),
      defaultBase,
    );
  } else if (options?.existingRuleIds !== undefined) {
    ruleId = allocateFreshRuleId(new Set(options.existingRuleIds), defaultBase);
  } else {
    ruleId = defaultBase;
  }
  // The key the author named, unless it is the placeholder the host-driven builder emits.
  const authorKey =
    rule.messageKey === undefined || rule.messageKey === HOST_MESSAGE_KEY
      ? undefined
      : rule.messageKey;
  // The author's key stands in for the text only when there is no text to mint a key from.
  const pendingKey = authorKey !== undefined && message.trim() === '' ? authorKey : undefined;
  const gateItems =
    rule.gate === undefined ? undefined : mappedGateItems(ruleId, rule.gate, message, pendingKey);
  const hasRuleMessage =
    rule.messageKey !== undefined ||
    rule.kind === 'validate' ||
    rule.kind === 'gate' ||
    rule.kind === 'screen';
  const addRule: AuthoringCommand = {
    kind: 'addRule',
    rule: {
      ruleId,
      kind: rule.kind,
      scope: rule.scope,
      expression: { mode: 'advanced', source: rule.expr },
      ...(rule.severity === undefined ? {} : { severity: rule.severity }),
      ...(rule.fieldId === undefined ? {} : { fieldId: rule.fieldId }),
      ...(rule.fieldIds === undefined ? {} : { fieldIds: rule.fieldIds }),
      ...(rule.overrideFieldId === undefined ? {} : { overrideFieldId: rule.overrideFieldId }),
      ...(rule.gate === undefined || gateItems === undefined
        ? {}
        : {
            gate: {
              hard: rule.gate.hard,
              items: gateItems,
              ...(rule.gate.activeWhen === undefined
                ? {}
                : { activeWhen: { mode: 'advanced', source: rule.gate.activeWhen } }),
            },
          }),
      ...(hasRuleMessage && pendingKey === undefined ? { message } : {}),
      ...(authorKey === undefined ? {} : { messageKey: authorKey }),
    },
  };

  if (options?.translations === undefined) {
    return [addRule];
  }

  // The keys the text landed under: the rule's own, and every gate item's. A key-only rule and
  // its item name one slot, so the set deduplicates them into one write per locale.
  const translationKeys = new Set([
    ...(hasRuleMessage ? [authorKey ?? ruleMessageKey(ruleId)] : []),
    ...(gateItems ?? []).map((item) => pendingKey ?? gateItemMessageKey(ruleId, item.itemId)),
  ]);
  const extra: AuthoringCommand[] = [];
  for (const [entryLocale, entryText] of Object.entries(options.translations)) {
    const trimmed = entryText.trim();
    if (entryLocale === options.defaultLocale || trimmed === '') continue;
    for (const messageKey of translationKeys) {
      extra.push({ kind: 'setMessageText', messageKey, locale: entryLocale, text: trimmed });
    }
  }
  return [addRule, ...extra];
}

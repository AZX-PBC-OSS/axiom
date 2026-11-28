import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  GateItemSpec,
} from '@azx-pbc/axiom-builder';
import type { EmittedRule } from '../rules/templates.js';
import type { ReadableRule, RuleContext, RuleField, RuleSection } from '../rules/types.js';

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

/** Optional localisation overrides for `ruleContextOf`. */
export interface RuleContextOptions {
  /** Fallback label for a layout section that declares no title text. */
  readonly defaultSectionLabel?: string | undefined;
  /** Fallback label for a wizard step that declares no title text. */
  readonly defaultStepLabel?: string | undefined;
}

/** Optional multi-locale translation settings for `commandsForRule`. */
export interface RuleCommandOptions {
  /**
   * Additional locale texts to write after the rule is added, keyed by canonical locale tag.
   *
   * `addRule` mints the rule's message key (and any gate item's key) in the document's default
   * locale. Supplying `translations` appends one `setMessageText` command per non-empty locale
   * entry so a host can commit a rule and its translations in one sequence.
   */
  readonly translations?: Readonly<Record<string, string>> | undefined;
  /**
   * The locale `message` was written in; skipped from `translations` so the default text is not
   * written twice when the caller passes a full locale map.
   */
  readonly defaultLocale?: string | undefined;
}

/** Narrows an unknown layout node to a plain object record without casting. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/** The document's fallback locale when the requested locale has no entry. */
function fallbackLocaleOf(document: AuthoringDocument): string | undefined {
  return document.defaultLocale ?? document.locales?.[0];
}

/** One catalogue entry looked up as an own property so prototype names never resolve. */
function messageEntryOf(
  document: AuthoringDocument,
  key: string,
): Readonly<Record<string, string>> | undefined {
  return Object.hasOwn(document.messages, key) ? document.messages[key] : undefined;
}

/** One locale text looked up as an own property of a catalogue entry. */
function localeTextOf(
  entry: Readonly<Record<string, string>> | undefined,
  locale: string | undefined,
): string | undefined {
  if (entry === undefined || locale === undefined) return undefined;
  return Object.hasOwn(entry, locale) ? entry[locale] : undefined;
}

/** The text of one message key in `locale`, falling back to the document's default. */
function textOf(document: AuthoringDocument, key: string | undefined, locale: string): string {
  if (key === undefined) return '';
  const entry = messageEntryOf(document, key);
  return localeTextOf(entry, locale) ?? localeTextOf(entry, fallbackLocaleOf(document)) ?? key;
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

/** Every declared field id, including the members nested inside a table's rows. */
function declaredIds(document: AuthoringDocument): ReadonlySet<string> {
  const ids = new Set<string>();
  const visit = (fields: readonly AuthoringField[]): void => {
    for (const field of fields) {
      ids.add(field.fieldId);
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(document.fields);
  return ids;
}

/** Every declared field id inside one section's subtree, in document order. */
function fieldsUnder(document: AuthoringDocument, nodes: readonly unknown[]): readonly string[] {
  // The walk is generic over every container kind: a group, a wizard and a step all hold their
  // rows in `children`, so a page whose questions sit inside a group reports those questions.
  // The filter reads the flattened declaration set rather than the top-level list, so a table's
  // nested members count as fields the section holds instead of vanishing from it.
  const declared = declaredIds(document);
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
  return found.filter((id) => declared.has(id));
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
  const sanitized = sectionId
    .toLowerCase()
    .replace(/[^a-z0-9_]+/gu, '_')
    .replace(/^_+|_+$/gu, '');
  const stem = sanitized === '' ? 'page' : sanitized;
  const direct = `${CAPABILITY_RULE_PREFIX}${stem}`;
  if (sanitized === sectionId && stem === sectionId && direct.length <= IDENTIFIER_MAX_LENGTH) {
    return direct;
  }
  const digest = fnv1aHex(sectionId);
  const maxStem = IDENTIFIER_MAX_LENGTH - CAPABILITY_RULE_PREFIX.length - digest.length - 1;
  const truncated = stem.slice(0, maxStem).replace(/_+$/gu, '') || 'page';
  return `${CAPABILITY_RULE_PREFIX}${truncated}_${digest}`;
}

/**
 * A rule id no declared rule holds, from the base the caller names.
 *
 * `addRule` refuses a duplicate id rather than renumbering it, and the message key is minted from
 * the id, so two checks added after one has been removed must still get two distinct ids.
 */
export function freshRuleId(document: AuthoringDocument, base: string): string {
  const declared = new Set((document.rules ?? []).map((rule) => rule.ruleId));
  const stem = base.slice(0, IDENTIFIER_MAX_LENGTH);
  if (!declared.has(stem)) return stem;
  for (let suffix = 2; ; suffix += 1) {
    const tail = `_${String(suffix)}`;
    const prefix = stem.slice(0, Math.max(1, IDENTIFIER_MAX_LENGTH - tail.length));
    const candidate = `${prefix}${tail}`;
    if (!declared.has(candidate)) return candidate;
  }
}

/** Maps all emitted gate items into the non-empty tuple `addRule` requires. */
function mappedGateItems(
  ruleId: string,
  gate: NonNullable<EmittedRule['gate']>,
  message: string,
): readonly [GateItemSpec, ...GateItemSpec[]] {
  const [first, ...rest] = gate.items;
  if (first === undefined) {
    // A gate declares at least one item, which is the shape the union states; a gate
    // without one is not a document the metaschema admits.
    const stem = ruleId.slice(0, IDENTIFIER_MAX_LENGTH - 5).replace(/_+$/u, '') || 'r';
    return [
      {
        itemId: `${stem}_item`,
        message,
        expression: { mode: 'advanced', source: 'true' },
      },
    ];
  }
  const toSpec = (item: NonNullable<EmittedRule['gate']>['items'][number]): GateItemSpec => ({
    itemId: item.itemId,
    message,
    expression: { mode: 'advanced', source: item.expr },
  });
  return [toSpec(first), ...rest.map(toSpec)];
}

/**
 * The command sequence a committed `EmittedRule` becomes.
 *
 * `RuleBuilder` hands back an `EmittedRule` whose expression is canonical Expr v1 source.
 * `addRule` mints the message key from the rule id in the document's default locale, so this
 * mapping sends `message` text rather than `messageKey`. When `options.translations` is supplied,
 * a `setMessageText` command is appended for each non-empty additional locale.
 */
export function commandsForRule(
  rule: EmittedRule,
  message: string,
  options?: RuleCommandOptions,
): readonly [AuthoringCommand, ...AuthoringCommand[]] {
  const ruleId = rule.ruleId ?? `r_${rule.kind}`;
  const gateItems =
    rule.gate === undefined ? undefined : mappedGateItems(ruleId, rule.gate, message);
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
      ...(hasRuleMessage ? { message } : {}),
    },
  };

  if (options?.translations === undefined) {
    return [addRule];
  }

  const extra: AuthoringCommand[] = [];
  for (const [entryLocale, entryText] of Object.entries(options.translations)) {
    const trimmed = entryText.trim();
    if (entryLocale === options.defaultLocale || trimmed === '') continue;
    if (hasRuleMessage) {
      extra.push({
        kind: 'setMessageText',
        messageKey: `rule.${ruleId}`,
        locale: entryLocale,
        text: trimmed,
      });
    }
    if (gateItems !== undefined) {
      for (const item of gateItems) {
        extra.push({
          kind: 'setMessageText',
          messageKey: `gate.${ruleId}.${item.itemId}`,
          locale: entryLocale,
          text: trimmed,
        });
      }
    }
  }
  return [addRule, ...extra];
}

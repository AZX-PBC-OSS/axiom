import { canonicalLocale, isLocaleTag } from '@azx-pbc/axiom-compiler';
import {
  assertNever,
  canonicalizeRestricted,
  IDENTIFIER_PATTERN,
  sha256Hex,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  Control,
  ContextRoot,
  DurationUnit,
  FieldRef,
  ItemPrimitive,
  OnHidePolicy,
  OptionSource,
  Primitive,
  RuleKind,
  SuggestedRowKey,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { AuthoredDatasetDocument } from './dataset.js';
import { AuthoringError } from './error.js';

/**
 * The authored schema document, as an authoring store holds it.
 *
 * It is the closed metaschema's document in the author's own state: a field list, a layout tree,
 * a message catalogue and the optional rule list, before any of it has been compiled. The store
 * never invents a second schema format — every member below is a member
 * `spec/metaschema/schema.v1.json` declares, and the store refuses a candidate the metaschema
 * refuses.
 *
 * A layout node is wire JSON rather than a builder type because the closed ten-kind grammar and
 * its structural rules are the compiler's, `LAYOUT_MEMBERS` and `layoutShapeErrors`. Re-declaring
 * those ten shapes here would be a second authority that drifts; the store contributes placement
 * and column arithmetic, not a grammar.
 */

/** A primitive a field may declare: every member except the two container primitives. */
export type ScalarPrimitive = Exclude<Primitive, 'record' | 'array'>;

/** One declared option: a code and the message key its label renders from (`schema.v1.json`). */
export interface AuthoringOption {
  readonly code: string | number;
  readonly labelKey: string;
  readonly deprecated?: boolean;
  /**
   * The condition under which this option may be chosen, `RULES-7.1.1`, as Expr v1 source.
   *
   * An authored draft stores the text an author writes; the compiler compiles it to the AST the
   * artifact carries. Admitted only on a declared option: a host-loaded domain answers its own
   * availability.
   */
  readonly availableWhen?: string;
  /** The message key of the sentence an unavailable option states. */
  readonly unavailableMessageKey?: string;
  /** The message arguments of `unavailableMessageKey`, each as Expr v1 source. */
  readonly unavailableParams?: Readonly<Record<string, string>>;
  /** The alternatives offered while this option's held code is unavailable, `RULES-7.1.4`. */
  readonly suggests?: readonly AuthoringSuggestion[];
}

/**
 * The binding one suggestion operation writes, `schema.v1.json` `suggestedRef`.
 *
 * A binding names a declared field, and inside an array the row it writes: a wire key, or the
 * reserved spelling `current` for the row an item-scoped rule judged. The reserved spelling is not
 * a separate type, because a natural key is the record's own text and the two are the same bytes
 * (`RULES-6.1.2`).
 */
export interface AuthoringSuggestedRef {
  readonly fieldId: string;
  readonly rowKey?: SuggestedRowKey;
}

/**
 * One write an alternative performs, `schema.v1.json` `suggestionOperation`.
 *
 * Every expression is the Expr v1 source an author writes, as a rule's own `expr` is.
 */
export type AuthoringSuggestionOperation =
  | { readonly kind: 'value'; readonly ref: AuthoringSuggestedRef; readonly value: string }
  | { readonly kind: 'null'; readonly ref: AuthoringSuggestedRef }
  | { readonly kind: 'remove'; readonly ref: AuthoringSuggestedRef }
  | {
      readonly kind: 'append';
      readonly fieldId: string;
      readonly row: Readonly<Record<string, string>>;
    }
  | {
      readonly kind: 'removeRow';
      readonly fieldId: string;
      readonly rowKey: SuggestedRowKey;
    };

/** One alternative a rule or an option declares, `schema.v1.json` `suggestion`. */
export interface AuthoringSuggestion {
  readonly labelKey: string;
  readonly operations: readonly AuthoringSuggestionOperation[];
}

/** How an array's rows are identified, `schema.v1.json` `rowKeyDeclaration`. */
export interface AuthoringRowKey {
  readonly mode: 'natural' | 'assigned';
  readonly fieldId?: string;
}

/** The item domain of a scalar or attachment array, `schema.v1.json` `itemDeclaration`. */
export interface AuthoringItem {
  readonly primitive: ItemPrimitive;
  readonly currency?: string;
  readonly scale?: number;
  readonly units?: readonly string[];
  readonly unit?: DurationUnit;
}

/** The governed per-field annotations, `schema.v1.json` `annotation`. */
export type AuthoringAnnotations = Readonly<Record<string, boolean | string>>;

/** One declared field, at any nesting level of the document. */
export interface AuthoringField {
  readonly fieldId: string;
  readonly primitive: Primitive;
  readonly control?: Control;
  readonly labelKey?: string;
  readonly descriptionKey?: string;
  readonly placeholderKey?: string;
  readonly currency?: string;
  readonly scale?: number;
  readonly units?: readonly string[];
  readonly unit?: DurationUnit;
  readonly step?: number | string;
  readonly options?: readonly AuthoringOption[];
  /**
   * Where the option domain comes from when the field declares no `options`, `schema.v1.json`
   * `optionSource`. A `host` source names a loader the host resolves, optionally keyed by other
   * fields; a `field` source derives the domain from another field's scalar array.
   */
  readonly optionSource?: OptionSource;
  readonly rowKey?: AuthoringRowKey;
  readonly items?: AuthoringItem;
  readonly fields?: readonly AuthoringField[];
  readonly annotations?: AuthoringAnnotations;
  readonly onHide?: OnHidePolicy;
  /** A `signature_capture` field's bound targets, in the order the signature declares them. */
  readonly covers?: readonly string[];
  /**
   * The media types a `media_ref` field — or an array whose `items.primitive` is `media_ref` —
   * admits, `MODEL-2.1.20`, in the spelling the author wrote. The compiler stores the canonical
   * lower-case form in the artifact; the draft keeps what the author typed.
   */
  readonly accept?: readonly string[];
  /** The smallest and largest `byteSize` a captured `media_ref` may carry, `MODEL-2.1.20`. */
  readonly minBytes?: number;
  readonly maxBytes?: number;
  /**
   * The Expr v1 integer source whose value is this array's expected row count, `MODEL-2.1.22`.
   *
   * The authored draft carries the source text; the compiler compiles it to the artifact's
   * `rowsFrom` AST and carries the text beside it as `rowsFromSource`.
   */
  readonly rowsFrom?: string;
  /**
   * The declaration members that compile into a rule, `MODEL-2.1.16`–`MODEL-2.1.19`.
   *
   * They stay on the authored document and never on the artifact's field: the compiler emits
   * the `required`, `visible` or `validate` rule each names. The message keys are the compiled
   * rule's own `messageKey`, so a declaration and the hand-written rule are one behaviour.
   */
  readonly required?: boolean;
  readonly requiredMessageKey?: string;
  readonly requiredWhen?: string;
  readonly visibleWhen?: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minLengthMessageKey?: string;
  readonly maxLengthMessageKey?: string;
  readonly minItems?: number;
  readonly maxItems?: number;
  /**
   * The largest number of fractional digits a `decimal` value may carry, `MODEL-2.1.27`.
   * The bound is a decided fact readiness folds, not a rule, so it carries no evidence member.
   */
  readonly maxScale?: number;
  /** The sentence an over-scale `decimal` value states, `MODEL-2.1.27`. */
  readonly maxScaleMessageKey?: string;
  /** A numeric bound, or a `date`/`instant` bound written as its canonical text. */
  readonly minimum?: number | string;
  readonly maximum?: number | string;
  readonly minimumMessageKey?: string;
  readonly maximumMessageKey?: string;
  /**
   * The evidence for the rule each declaration compiles to, `RULES-3.1.1`.
   *
   * The cases sit beside the member they evidence and are copied verbatim onto the synthesized
   * rule, so the author never meets `r_<fieldId>_min_length` and the artifact keeps one evidence
   * place. `minItems`/`maxItems` state a decided fact rather than a rule, so they carry no
   * evidence member.
   */
  readonly requiredTestCases?: readonly AuthoringTestCase[];
  readonly visibleWhenTestCases?: readonly AuthoringTestCase[];
  readonly minimumTestCases?: readonly AuthoringTestCase[];
  readonly maximumTestCases?: readonly AuthoringTestCase[];
  readonly minLengthTestCases?: readonly AuthoringTestCase[];
  readonly maxLengthTestCases?: readonly AuthoringTestCase[];
}

/** One gate item, `schema.v1.json` `gateItem`: a condition and the message it raises. */
export interface AuthoringGateItem {
  readonly itemId: string;
  readonly expr: string;
  readonly messageKey: string;
  readonly params?: Readonly<Record<string, string>>;
}

/** A gate rule's own payload, `schema.v1.json` `rule` `gate`. */
export interface AuthoringGate {
  readonly items: readonly AuthoringGateItem[];
  readonly hard: boolean;
  readonly activeWhen?: string;
  readonly onReadOnlyError?: 'defer' | 'warn' | 'block';
}

/** One reason a screen states, `schema.v1.json` `screenReasonDeclaration`. */
export interface AuthoringScreenReason {
  readonly code: string;
  readonly messageKey: string;
  readonly when: string;
  readonly params?: Readonly<Record<string, string>>;
}

/**
 * One embedded vector, `schema.v1.json` `testCase`.
 *
 * The inputs are keyed by `fieldId`, so a case names the declarations it submits: a field that
 * is retired while a case still supplies it is a reference the compiler reports as
 * `INVALID_TEST_VALUE`, not one a host has to find itself.
 */
export interface AuthoringTestCase {
  readonly caseId: string;
  /**
   * The outcome or value the rule is expected to produce. `Outcome` is four strings that
   * `WireValue` already admits, so the union is `WireValue` and the vocabulary is not restated
   * in a form the type already contains.
   */
  readonly expected: WireValue;
  /**
   * The record the case submits, keyed by field id. The metaschema's `testCase` composes
   * `recordInput`, whose `required` list names this member: a case without a value map states half
   * a vector and is refused before it reaches a compile.
   */
  readonly values: Readonly<Record<string, WireValue>>;
  /** Declared context values, keyed without the leading `context.` segment. */
  readonly context?: Readonly<Record<string, WireValue>>;
  /** Values the case's host withheld from the device. */
  readonly redacted?: readonly FieldRef[];
  /** Targets the case's session wrote, which a `write_only` field may read. */
  readonly sessionWrites?: readonly FieldRef[];
  /**
   * The access overlay the case evaluates under. The authored wire may omit `defaultAccess`;
   * the runtime resolves that omission as `read_only`.
   */
  readonly accessOverlay?: Omit<AccessOverlay, 'defaultAccess'> & {
    readonly defaultAccess?: AccessOverlay['defaultAccess'];
  };
  readonly recordDate?: string;
  readonly capabilities?: readonly string[];
  readonly tier?: 'client' | 'server';
}

/** One authored rule, `schema.v1.json` `rule`. */
export interface AuthoringRule {
  readonly ruleId: string;
  /**
   * Every rule kind the wire contract declares. A host loads a document carrying any of them,
   * and the store previews, compiles and reports field impact for it; the command union authors
   * all eight, with the gate, screen and `defaultCompute` payloads stated on `AddRuleSpec`.
   */
  readonly kind: RuleKind;
  readonly scope: 'field' | 'record' | 'array' | 'item';
  readonly evaluateOn: 'client' | 'server';
  /** The rule's expression as Expr v1 source; a visual rule's source is the printer's output. */
  readonly expr: string;
  /**
   * Author-facing documentation of why the rule exists, `schema.v1.json` `rule.note`.
   *
   * Plain text of 1 to 500 characters after trimming. It is never rendered and never
   * translated, travels into the compiled artifact, and is outside `behaviorHash`. It is not a
   * message key, so no catalogue entry and no locale carries it.
   */
  readonly note?: string;
  readonly severity?: 'block' | 'warn' | 'info';
  readonly fieldId?: string;
  /** The fields a `visible` or `enabled` rule decides, when it decides more than one. */
  readonly fieldIds?: readonly string[];
  readonly targetFieldId?: string;
  readonly messageKey?: string;
  readonly params?: Readonly<Record<string, string>>;
  /** A screen rule's referral condition, `schema.v1.json` `rule` `referWhen`. */
  readonly referWhen?: string;
  /** A screen rule's declared reasons, in the order the report lists them. */
  readonly reasons?: readonly AuthoringScreenReason[];
  /** A `defaultCompute` rule's companion override field, `schema.v1.json` `overrideFieldId`. */
  readonly overrideFieldId?: string;
  /** A gate rule's own items and policy. */
  readonly gate?: AuthoringGate;
  /** The alternatives this rule offers when it decides `FAIL`, `RULES-6.1.1`. */
  readonly suggests?: readonly AuthoringSuggestion[];
  /** The vectors embedded on this rule. */
  readonly testCases?: readonly AuthoringTestCase[];
}

/** The authored ICU MessageFormat 1 source text, keyed by message key and then by locale. */
export type AuthoringCatalogue = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** One presentation node as the author wrote it; the compiler's layout grammar reads it. */
export type AuthoringLayoutNode = Readonly<Record<string, unknown>>;

/** The declared read-only evaluation roots, `schema.v1.json` `context`. */
export interface AuthoringContext {
  readonly roots: readonly ContextRoot[];
}

/** One table a document names, with the version it was compiled against. */
export interface AuthoringDatasetReference {
  readonly tableId: string;
  readonly tableVersion: number;
}

/**
 * A schema document an author is editing.
 *
 * A type alias rather than an interface because the compiler's walkers read a document as
 * `Record<string, unknown>`: an object type is assignable to that, and an interface is not, so
 * the alias is what lets the store hand the compiler the very document it holds instead of a copy
 * or a cast.
 */
export type AuthoringDocument = {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly exprVersion: 1;
  readonly titleKey?: string;
  readonly context?: AuthoringContext;
  readonly fields: readonly AuthoringField[];
  readonly layout: readonly AuthoringLayoutNode[];
  readonly rules?: readonly AuthoringRule[];
  readonly primaryGateId?: string;
  readonly primaryScreenId?: string;
  readonly messages: AuthoringCatalogue;
  readonly locales?: readonly string[];
  readonly defaultLocale?: string;
  readonly datasets?: readonly AuthoringDatasetReference[];
  readonly onHide?: OnHidePolicy;
};

/** What a caller must state to start a document; the locale is explicit, never assumed. */
export interface CreateSchemaOptions {
  /** The document's identity, `schema.v1.json` `identifier`. */
  readonly schemaId: string;
  /** The locale an added literal is written in and a renderer shows by default. */
  readonly defaultLocale: string;
  /** Every locale the catalogue must be complete in; defaults to the one locale. */
  readonly locales?: readonly string[] | undefined;
  /** The version the document starts at; defaults to 1. */
  readonly schemaVersion?: number | undefined;
}

/**
 * The constructor arguments are not a document the contract admits.
 *
 * Starting a document is the one boundary where the store cannot answer with a refusal: there
 * is no candidate document yet to carry the path of the offending member. A caller that reads a
 * `schemaId` or a locale from a form asks `createEmptySchema` and reports this message, which
 * names the member and the repair.
 *
 * The class lives in `./error.js` so a dataset table's constructor states the same error without
 * this module and `./dataset.js` importing each other for one class.
 */
export { AuthoringError } from './error.js';

/** One declared field, with the field ids from its top-level container down to it. */
export interface AuthoredField {
  readonly field: AuthoringField;
  /**
   * The `fieldId` chain that reaches this declaration, outermost first and inclusive. It is what
   * a minted message key is built from, so two members named alike in different containers get
   * different keys.
   */
  readonly trail: readonly string[];
}

function refuseArgument(member: string, value: string, expected: string): never {
  throw new AuthoringError(
    `\`${member}\` is \`${value}\`; ${expected}. The store cannot start a document from it.`,
  );
}

/**
 * One way a document's locale policy is not the policy every authoring door states.
 *
 * The policy has four clauses: every tag is a locale tag, every tag is in canonical spelling, the
 * set names each locale once, and `defaultLocale` is one of them. `createEmptySchema` starts a
 * document under it and `readDocument` admits a stored one under it, so this is the one statement
 * both doors read — a host cannot be refused a policy it started with, and a document cannot enter
 * the store carrying a `defaultLocale` the catalogue does not own.
 *
 * Each door renders the same fact in its own vocabulary: `member`/`value`/`repair` are the
 * constructor's argument refusal, `path`/`detail` are the reader's document refusal.
 */
export interface LocalePolicyDefect {
  /** The constructor argument the author repairs. */
  readonly member: 'locales' | 'defaultLocale';
  /** The value that argument stated, as the constructor's message quotes it. */
  readonly value: string;
  /** What to write instead, as the constructor's message states it. */
  readonly repair: string;
  /** The document location of the defect, as the reader reports it. */
  readonly path: string;
  /** The cause and repair, as the reader's refusal states them. */
  readonly detail: string;
}

/** The tag sentence every door states when a value is not a locale tag at all. */
const LOCALE_TAG_REPAIR = 'write a locale tag such as `en`, `pt-BR` or `es-419`';

/** One entry of a locale set, as its defect states it: the tag and where the set holds it. */
function localeEntryDefect(
  locales: readonly string[],
  index: number,
  locale: string,
): LocalePolicyDefect | undefined {
  const path = `$.locales[${String(index)}]`;
  if (!isLocaleTag(locale)) {
    return {
      member: 'locales',
      value: locale,
      repair: LOCALE_TAG_REPAIR,
      path,
      detail: `\`${locale}\` is not a locale tag; ${LOCALE_TAG_REPAIR}`,
    };
  }
  const canonical = canonicalLocale(locale);
  if (canonical !== locale) {
    return {
      member: 'locales',
      value: locale,
      repair: `write the canonical form \`${canonical}\``,
      path,
      detail: `\`${locale}\` is not the canonical form; write \`${canonical}\` so the catalogue keys and the declared set compare as exact strings`,
    };
  }
  if (locales.indexOf(locale) !== index) {
    return {
      member: 'locales',
      value: locale,
      repair: 'declare each locale once',
      path,
      detail: `\`${locale}\` is declared twice; a locale set names each locale once`,
    };
  }
  return undefined;
}

/**
 * The first reason a locale policy is not the one authoring states, or `undefined` when it is.
 *
 * The order is the constructor's own — the default's spelling first, then the set entry by entry,
 * then whether the default is in the set — so both doors name the same member for the same pair.
 */
export function localePolicyDefect(
  defaultLocale: string,
  locales: readonly string[],
): LocalePolicyDefect | undefined {
  if (!isLocaleTag(defaultLocale)) {
    return {
      member: 'defaultLocale',
      value: defaultLocale,
      repair: LOCALE_TAG_REPAIR,
      path: '$.defaultLocale',
      detail: `\`${defaultLocale}\` is not a locale tag; ${LOCALE_TAG_REPAIR}`,
    };
  }
  const canonicalDefault = canonicalLocale(defaultLocale);
  if (canonicalDefault !== defaultLocale) {
    return {
      member: 'defaultLocale',
      value: defaultLocale,
      repair: `write the canonical form \`${canonicalDefault}\``,
      path: '$.defaultLocale',
      detail: `\`${defaultLocale}\` is not the canonical form; write \`${canonicalDefault}\``,
    };
  }
  if (locales.length === 0) {
    return {
      member: 'locales',
      value: '[]',
      repair: 'declare at least one locale',
      path: '$.locales',
      detail: '`locales` states no locale; a document declares at least one',
    };
  }
  for (const [index, locale] of locales.entries()) {
    const defect = localeEntryDefect(locales, index, locale);
    if (defect !== undefined) return defect;
  }
  if (!locales.includes(defaultLocale)) {
    const list = `[${locales.join(', ')}]`;
    return {
      member: 'locales',
      value: list,
      repair: `list the default locale \`${defaultLocale}\` among them`,
      path: '$.defaultLocale',
      detail: `default locale \`${defaultLocale}\` is not one of the declared locales (${list}); make it one the document declares`,
    };
  }
  return undefined;
}

/**
 * Whether the document's catalogue owns this locale: the declared set where it states one, and
 * otherwise the locales its own entries already state, which is the set the compiler reads a
 * single-locale catalogue as.
 *
 * A text filed under any other tag renders nowhere — the compile reports it as `MESSAGE_LOCALE`
 * — so both write doors ask this before they file one.
 */
export function admitsLocale(document: AuthoringDocument, locale: string): boolean {
  if (document.locales !== undefined) return document.locales.includes(locale);
  for (const entry of Object.values(document.messages)) {
    if (Object.hasOwn(entry, locale)) return true;
  }
  return false;
}

/**
 * Why the catalogue does not own `locale`, as the sentence a refusal states.
 *
 * `setMessageText` and `importTranslations` report the same fact in the same words, so a host that
 * meets one door's refusal already knows what the other will say.
 */
export function undeclaredLocaleDetail(document: AuthoringDocument, locale: string): string {
  const declared = document.locales;
  return declared === undefined
    ? `\`${locale}\` is the locale of no entry in \`messages\`, and the document declares no \`locales\`; a text filed under it renders nowhere and a compile reports it as \`MESSAGE_LOCALE\``
    : `\`${locale}\` is not one of the document's declared locales (${declared.join(', ')}); a text filed under it renders nowhere and a compile reports it as \`MESSAGE_LOCALE\``;
}

/**
 * Starts an empty document in an explicit locale.
 *
 * There is no English default and no starter field: a literal the author types is written in
 * `defaultLocale`, and a caller that has no locale yet asks for one instead of receiving a
 * document whose text is in a language nobody chose. The document has no fields yet, so it is a
 * starting point rather than a compilable schema — the first `addField` (or `addRecordArray`)
 * commits one.
 */
export function createEmptySchema(options: CreateSchemaOptions): AuthoringDocument {
  const { schemaId, defaultLocale } = options;
  if (!IDENTIFIER_PATTERN.test(schemaId)) {
    refuseArgument(
      'schemaId',
      schemaId,
      'write a lower-case identifier: a letter first, then up to 63 lower-case letters, digits or underscores',
    );
  }
  const declared = options.locales ?? [defaultLocale];
  const defect = localePolicyDefect(defaultLocale, declared);
  if (defect !== undefined) refuseArgument(defect.member, defect.value, defect.repair);
  const schemaVersion = options.schemaVersion ?? 1;
  if (!Number.isSafeInteger(schemaVersion) || schemaVersion < 1) {
    throw new AuthoringError(
      `\`schemaVersion\` is ${String(schemaVersion)}; write a positive whole number.`,
    );
  }
  return {
    schemaId,
    schemaVersion,
    exprVersion: 1,
    fields: [],
    layout: [],
    messages: {},
    locales: declared,
    defaultLocale,
  };
}

/**
 * The document as the JSON text a compiler check reads.
 *
 * The text is canonical restricted JSON, so it is a function of the document's value and not of
 * the order a caller inserted its members in. That is what makes the stored form stable across a
 * load and save: `serializeDocument(readDocument(serializeDocument(document)).document)` is the
 * same bytes, and two documents that differ only in member order are one document with one
 * serialisation.
 *
 * A dataset document states the same closed shape the dataset metaschema reads, so it answers the
 * same door: the schema store and the dataset store have one save path, and an undo/redo comparison
 * is the same assertion over either document.
 */
export function serializeDocument(document: AuthoringDocument | AuthoredDatasetDocument): string {
  return canonicalizeRestricted(document);
}

/** Every declared member of a field list, at any nesting level, with its id chain. */
export function declaredMembers(fields: readonly AuthoringField[]): readonly AuthoredField[] {
  const declared: AuthoredField[] = [];
  const visit = (members: readonly AuthoringField[], prefix: readonly string[]): void => {
    for (const field of members) {
      const trail = [...prefix, field.fieldId];
      declared.push({ field, trail });
      if (field.fields !== undefined) visit(field.fields, trail);
    }
  };
  visit(fields, []);
  return declared;
}

/** Every declared field at any nesting level, in declaration order, with its id chain. */
export function authoredFields(document: AuthoringDocument): readonly AuthoredField[] {
  return declaredMembers(document.fields);
}

/**
 * A copy of a document under a new schema identity, at its first edition.
 *
 * A duplicate is a new document, not a new edition: it keeps every field, layout node, rule, pin
 * and catalogue text, and starts at `schemaVersion: 1` so its editions are its own. Copying under
 * the id it already states is refused, because that value is not a second document — it is the same
 * one, and resetting its edition would make two different artifacts claim one identity.
 */
export function duplicateDocument(
  document: AuthoringDocument,
  schemaId: string,
): AuthoringDocument {
  if (!IDENTIFIER_PATTERN.test(schemaId)) {
    refuseArgument(
      'schemaId',
      schemaId,
      'write a lower-case identifier: a letter first, then up to 63 lower-case letters, digits or underscores',
    );
  }
  if (schemaId === document.schemaId) {
    refuseArgument(
      'schemaId',
      schemaId,
      'state the new document’s identity: a duplicate is a second `schemaId`, not a new edition of this one',
    );
  }
  return { ...document, schemaId, schemaVersion: 1 };
}

/** One declared field by id, or `undefined` when the document declares none such. */
export function authoredField(
  document: AuthoringDocument,
  fieldId: string,
): AuthoredField | undefined {
  // Walk with a shared stack so lookup short-circuits on the first match and allocates only the
  // winning trail instead of materializing every field in the document.
  const trail: string[] = [];
  const find = (members: readonly AuthoringField[]): AuthoredField | undefined => {
    for (const field of members) {
      trail.push(field.fieldId);
      if (field.fieldId === fieldId) return { field, trail: [...trail] };
      if (field.fields !== undefined) {
        const found = find(field.fields);
        if (found !== undefined) return found;
      }
      trail.pop();
    }
    return undefined;
  };
  return find(document.fields);
}

/**
 * The message key a declaration's copy slot is filed under: the declaration's id chain under the
 * `field` namespace, with `'help'` or `'placeholder'` appended for those slots.
 *
 * Omitting `member` or passing `'label'` returns `field.<trail>` (so `field.panel.measure` is the
 * label of `measure` inside `panel`); `'help'` returns `field.<trail>.help` and `'placeholder'`
 * returns `field.<trail>.placeholder`.
 */
export function fieldMessageKey(
  trail: readonly string[],
  member?: 'label' | 'help' | 'placeholder',
): string {
  switch (member) {
    case undefined:
    case 'label':
      return ['field', ...trail].join('.');
    case 'help':
    case 'placeholder':
      return ['field', ...trail, member].join('.');
    default:
      return assertNever(member);
  }
}

/**
 * The message key segment a slug becomes, or `fallback` when the text slugs to nothing.
 *
 * A key segment starts with a lower-case letter, so a slug that starts with a digit or an
 * underscore is prefixed rather than left to fail the key grammar.
 */
function messageSegment(slug: string, fallback: string): string {
  if (slug === '') return fallback;
  return /^[a-z]/u.test(slug) ? slug : `code_${slug}`;
}

/** The segment an option code occupies in the keys its declaration mints. */
function optionCodeSegment(code: string | number): string {
  return messageSegment(slugOf(String(code)), 'value');
}

/**
 * The message key an option's label is filed under, unique per field and code.
 *
 * A message key segment starts with a lower-case letter, so a numeric code — a rating's `1` — is
 * spelled `code_1`; a code that slugs to nothing becomes `value`. The key is derived from the code
 * rather than from its position, so reordering a domain never moves a label.
 */
export function optionMessageKey(fieldTrail: readonly string[], code: string | number): string {
  return ['option', ...fieldTrail, optionCodeSegment(code)].join('.');
}

/**
 * The message key an option's `unavailableMessageKey` is filed under.
 *
 * The reason belongs to the option's own slot, so it derives from the field trail and the code as
 * the label does. The extra `unavailable` segment keeps it distinct from every option label,
 * including a code that ends in `_unavailable`, and reordering a domain never moves one.
 */
export function optionAvailabilityMessageKey(
  fieldTrail: readonly string[],
  code: string | number,
): string {
  return ['option', ...fieldTrail, optionCodeSegment(code), 'unavailable'].join('.');
}

/**
 * The message key one alternative's label is filed under, unique per owner and label text.
 *
 * An alternative states no id of its own, so its text is its identity: deriving the key from the
 * text keeps a translated label attached to the alternative when a host reorders the list, and
 * makes relabelling one alternative a rewrite of one sentence.
 *
 * `owner` is the key namespace the owner's own messages sit in: `rule.<ruleId>` for a rule's
 * alternatives and the option's label key for an option's. A label with no ASCII slug keeps a
 * digest of its text instead of collapsing every non-Latin alternative onto one fallback key.
 */
export function suggestionMessageKey(owner: string, label: string): string {
  const slug = slugOf(label);
  const segment =
    slug === '' ? `value_${sha256Hex(label).slice(0, 16)}` : messageSegment(slug, 'value');
  return `${owner}.suggestion.${segment}`;
}

/** The message key a rule's message is filed under. */
export function ruleMessageKey(ruleId: string): string {
  return `rule.${ruleId}`;
}

/**
 * Every message key a field's declaration members state.
 *
 * A bound's sentence and a requirement's sentence are the compiled rule's `messageKey`, so they
 * belong to the declaration's own card and the catalogue's key index; both the card projection
 * and `namedMessageKeys` read this list rather than restating five members each.
 */
export function fieldDeclarationMessageKeys(field: AuthoringField): readonly string[] {
  return [
    field.requiredMessageKey,
    field.minLengthMessageKey,
    field.maxLengthMessageKey,
    field.maxScaleMessageKey,
    field.minimumMessageKey,
    field.maximumMessageKey,
  ].filter((key): key is string => key !== undefined);
}

/** The message key the document's title is filed under. */
export function titleMessageKey(): string {
  return 'title';
}

/** The message key one gate item's text is filed under. */
export function gateItemMessageKey(ruleId: string, itemId: string): string {
  return `gate.${ruleId}.${itemId}`;
}

/**
 * The message key one screen reason's text is filed under.
 *
 * A reason code is the upper-case problem grammar, while a message key segment is lower-case, so
 * the code is slugged and a slug that does not start a segment is prefixed the way
 * `optionMessageKey` states it.
 */
export function screenReasonMessageKey(ruleId: string, code: string): string {
  return `screen.${ruleId}.${messageSegment(slugOf(code), 'reason')}`;
}

/**
 * Whether `value` is a canonical locale tag — the spelling a catalogue key and `locales` must use.
 *
 * One predicate for the three doors that accept a locale (starting a document, setting one
 * message's text, importing a batch), so a host cannot write `PT-br` through one and be refused by
 * another.
 */
export function isCanonicalLocale(value: string): boolean {
  return isLocaleTag(value) && canonicalLocale(value) === value;
}

/** The ASCII slug a message key segment and a suggested field id are both built from. */
export function slugOf(text: string): string {
  return (
    text
      .toLowerCase()
      .match(/[a-z0-9]+/gu)
      ?.join('_') ?? ''
  );
}

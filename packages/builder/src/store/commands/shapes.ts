import type {
  AccessOverlay,
  Control,
  DatasetColumn,
  DurationUnit,
  ItemPrimitive,
  MoneyValue,
  OnHidePolicy,
  Outcome,
  Primitive,
  QuantityValue,
  RuleKind,
  ScalarWireValue,
  SuggestedRowKey,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type {
  AuthoringAnnotations,
  AuthoringLayoutNode,
  ScalarPrimitive,
} from '../../schema/document.js';
import type { AuthoredHitPolicy } from '../../schema/dataset.js';
import type { TranslationEntry } from '../../i18n/translations.js';
import type { RuleExpression } from '../../visual/vocabulary.js';
import { assertNever } from '@azx-pbc/axiom-runtime';

/**
 * The shape of every authoring intent, and the union a store dispatches.
 *
 * A command states one author's intent. It is deliberately narrower than the wire contract in
 * the values it accepts, and deliberately as wide as the document the compiler admits: a member
 * `spec/metaschema/schema.v1.json` requires has a command that writes it, and `coverage.ts`
 * fails the gate when the metaschema grows one this file does not.
 *
 * Every command carries validated values. `parseCommand` is the only constructor of one, and it
 * narrows untrusted input — a form state, a stored draft, a JSON round trip — into this union or
 * a `MALFORMED_COMMAND` refusal. The union is what keeps a host's switch over intents
 * exhaustive.
 */

/** A path into the document's `layout` tree: the index of each child from the root. */
export type LayoutPath = readonly number[];

/**
 * The rule kinds a command authors: every kind the metaschema's `rule.kind` enumerates.
 *
 * The runtime's tuple is the one authority for the vocabulary, so a ninth kind is one edit
 * there and this name follows it.
 */
export type AuthoringRuleKind = RuleKind;

/** One option a field declares at the moment it is added, with its literal label. */
export interface AddOptionSpec {
  readonly code: string | number;
  readonly label: string;
}

/** One binding a command suggestion operation writes, with explicit `undefined` permitted on `rowKey`. */
export interface SuggestedRefSpec {
  readonly fieldId: string;
  readonly rowKey?: SuggestedRowKey | undefined;
}

/**
 * One write an alternative performs, as a command states it.
 *
 * Derived from `AuthoringSuggestionOperation` with explicit `undefined` admitted on optional
 * members so callers under `exactOptionalPropertyTypes` can pass normalized or un-stripped input;
 * the command reader and apply layer strip `undefined` before mutating the canonical document.
 */
export type SuggestionOperationSpec =
  | { readonly kind: 'value'; readonly ref: SuggestedRefSpec; readonly value: string }
  | { readonly kind: 'null'; readonly ref: SuggestedRefSpec }
  | { readonly kind: 'remove'; readonly ref: SuggestedRefSpec }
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

/**
 * Where an option domain comes from when a field declares no `options`, as a command states it.
 *
 * Derived from `OptionSource` so command inputs admit explicit `undefined` on `dependsOn` without
 * weakening the canonical `OptionSource` shape carried by `AuthoringDocument` and `CompiledSchema`.
 */
export type OptionSourceSpec =
  | {
      readonly kind: 'host';
      readonly sourceId: string;
      readonly dependsOn?: readonly string[] | undefined;
    }
  | { readonly kind: 'field'; readonly fieldId: string };

/** How an array's rows are identified, as a command states it. */
export interface RowKeySpec {
  readonly mode: 'natural' | 'assigned';
  readonly fieldId?: string | undefined;
}

/** The item domain of a scalar or attachment array, as a command states it. */
export interface ItemDeclarationSpec {
  readonly primitive: ItemPrimitive;
  readonly currency?: string | undefined;
  readonly scale?: number | undefined;
  readonly units?: readonly string[] | undefined;
  readonly unit?: DurationUnit | undefined;
}

/** One field reference, as a command test case states it. */
export interface FieldRefSpec {
  readonly fieldId: string;
  readonly rowKey?: string | number | undefined;
}

/** The access overlay a command test case evaluates under. */
export type AccessOverlaySpec = Omit<AccessOverlay, 'defaultAccess' | 'allowMaskedRead'> & {
  readonly defaultAccess?: AccessOverlay['defaultAccess'] | undefined;
  readonly allowMaskedRead?: AccessOverlay['allowMaskedRead'] | undefined;
};

/** One declared dataset column, as `setDatasetColumns` states it. */
export type DatasetColumnSpec = Omit<DatasetColumn, 'units' | 'scale'> & {
  readonly units?: readonly string[] | undefined;
  readonly scale?: number | undefined;
};

/**
 * One sentence a command states: the text to write, or the key it is already filed under.
 *
 * Text is what an author wrote: the store mints the message key from it and files it in the
 * document's own language. A key states the slot alone, exactly as a rule's `messageKey` without
 * `message` does: the store keeps that key and writes no text, for a sentence written in a
 * language the command does not name or not written yet. The object arms are exclusive because a
 * slot has one owner, and a caller that knows the key is how a copy or a language switch keeps it.
 * A bare string is the original literal-text spelling, kept so existing commands remain valid.
 */
export type AuthoredMessage =
  | string
  | { readonly text: string; readonly key?: never }
  | { readonly key: string; readonly text?: never };

/**
 * One alternative a rule or an option offers, as the author states it.
 *
 * The label is the sentence a reader sees; the store mints the message key it is filed under from
 * that text, exactly as it mints a field's label or an option's.
 */
export interface SuggestionSpec {
  readonly label: AuthoredMessage;
  readonly operations: readonly SuggestionOperationSpec[];
}

/**
 * The availability one declared option states, `schema.v1.json` `option`.
 *
 * The condition, its reason and the alternatives it offers are edited as one fact, so replacing
 * or clearing availability cannot leave a reason or an alternative attached to an old condition.
 * A reason is optional where the host supplies the fallback sentence.
 */
export interface OptionAvailabilitySpec {
  /** The condition under which the option may be chosen, as Expr v1 source. */
  readonly availableWhen: string;
  /** The sentence a reader sees when the option is unavailable, as text or as its existing key. */
  readonly reason?: AuthoredMessage | undefined;
  /** The reason's message arguments, each an expression. */
  readonly params?: Readonly<Record<string, string>> | undefined;
  /**
   * The parameter-free sentence the option states when an argument of the reason reads a
   * withheld binding, as the key it is already filed under.
   *
   * The alternate is key-only: it binds no arguments, so it cannot be minted from text. It
   * requires the reason and its arguments, which it replaces.
   */
  readonly withheldMessageKey?: string | undefined;
  /** The alternatives the option offers while its held code is unavailable. */
  readonly suggests?: readonly SuggestionSpec[] | undefined;
}

/**
 * States, replaces or clears one declared option's availability.
 *
 * A `null` availability clears every member the specification states, so an option can go back to
 * being always available without being removed and re-added, which would lose its identity and
 * every record that names its code. The option's own label and code are not editable here: they
 * are the option's identity.
 */
export interface SetOptionAvailabilityCommand {
  readonly kind: 'setOptionAvailability';
  readonly fieldId: string;
  readonly code: string | number;
  readonly availability: OptionAvailabilitySpec | null;
}

/**
 * Replaces one validate rule's alternatives, or clears them.
 *
 * This is the suggestion-list edit on its own, for a host that offers the alternative editor
 * without the rest of the rule payload. `editRule` states the same member; both reach the one
 * document member, and the store refuses either on a rule whose kind states no verdict.
 */
export interface SetRuleSuggestsCommand {
  readonly kind: 'setRuleSuggests';
  readonly ruleId: string;
  readonly suggests: readonly SuggestionSpec[] | null;
}

/** The field a new declaration adds and the placement it gets. */
export interface AddFieldSpec {
  readonly fieldId: string;
  /** The literal label, written into `defaultLocale` under the minted `labelKey`. */
  readonly label: string;
  readonly primitive: ScalarPrimitive | 'array' | 'record';
  readonly control?: Control | undefined;
  /** Required on a scalar or attachment array; refused on a scalar field. */
  readonly items?: ItemPrimitive | undefined;
  readonly currency?: string | undefined;
  readonly scale?: number | undefined;
  /**
   * A `quantity` field's unit domain, `MODEL-2.1.21`, or a `quantity` item's.
   *
   * It travels to the item declaration where the quantity is the array's element, the way
   * `currency` and `scale` travel to a money item: the domain belongs to the declaration that
   * holds the measured value.
   */
  readonly units?: readonly string[] | undefined;
  /** A `duration` field's unit, `MODEL-2.1.24`, or a `duration` item's. Defaults to `minutes`. */
  readonly unit?: DurationUnit | undefined;
  /**
   * A number control's increment, `MODEL-2.1.16`: a positive safe integer on an `integer` field
   * and positive canonical decimal text on a `decimal` one. Presentation only.
   */
  readonly step?: number | string | undefined;
  /**
   * A value bound and the literal sentence it raises, `MODEL-2.1.16`.
   *
   * The store mints `field.<trail>.minimum`/`.maximum`, exactly as it mints a label from `label`,
   * so a caller states the author's words rather than a key derived from an id it may not know.
   * The two members are a pair: a bound without its sentence is a declaration the compiler
   * refuses, and `readFieldSpec` refuses it here with the repair.
   */
  readonly minimum?: number | string | undefined;
  readonly maximum?: number | string | undefined;
  readonly minimumMessage?: string | undefined;
  readonly maximumMessage?: string | undefined;
  /**
   * A record's members: at least one, `minItems: 1`.
   *
   * A `record` is the one container `addField` authors, because a top-level record is a document
   * declaration like any other and `FIELD_PALETTE` offers it. Refused on every other primitive,
   * and a member's own placement is its container's, so a member spec states neither `parent`
   * nor `colSpan`.
   */
  readonly members?: readonly MemberSpec[] | undefined;
  /**
   * A scalar array's closed option domain, with a literal label per option.
   *
   * An array states either this or `rowKey`, never both and never neither: the metaschema makes
   * an option-bearing array identified by its values and a freeform one identified by a row key.
   * Options written here are minted exactly as `addOption` mints them.
   */
  readonly options?: readonly AddOptionSpec[] | undefined;
  /**
   * Where the option domain comes from when the field declares no `options`, `schema.v1.json`
   * `optionSource`. The two are two authorities for one domain, so a field states at most one.
   */
  readonly optionSource?: OptionSourceSpec | undefined;
  /**
   * A `signature_ref`'s bound targets: the `fieldId` of every value its signature signs, in
   * binding order (`field.covers`, `CANON-4.1.1`).
   *
   * Mandatory on a `signature_capture` declaration, because a signature only binds what its
   * coverage declares. Every target has to be declared before it is named, so a host adds the
   * signed fields first; `setSignatureCovers` edits the list until the field is published.
   */
  readonly covers?: readonly string[] | undefined;
  /** How an array's rows are identified; required on a freeform array, refused elsewhere. */
  readonly rowKey?: RowKeySpec | undefined;
  /**
   * Whether the declaration gets a layout leaf now.
   *
   * `append` (the default) places it at the top level or under `parent`. `none` declares the
   * field without a placement, which is the draft state a later `placeField` completes: a
   * declared field is not yet a presented one, and forcing a placement on every add would make
   * the store invent a layout the author had not designed.
   */
  readonly placement?: 'append' | 'none' | undefined;
  readonly colSpan?: number | undefined;
  readonly parent?: LayoutPath | undefined;
  /**
   * The position among `parent`'s children, with append when absent.
   *
   * A duplicate is placed immediately after its source and an "insert after this row" is the
   * same fact; appending would make the author move the thing they just asked to place.
   */
  readonly index?: number | undefined;
  readonly annotations?: AuthoringAnnotations | undefined;
}

/** A member field has no top-level placement; its container owns the layout leaf. */
export type MemberFieldSpec = Omit<AddFieldSpec, 'colSpan' | 'parent' | 'placement'>;

/** One member a container command adds: a field, or a nested record with its own members. */
export type MemberSpec =
  | { readonly kind: 'field'; readonly field: MemberFieldSpec }
  | {
      readonly kind: 'record';
      readonly recordId: string;
      readonly members: readonly [MemberSpec, ...MemberSpec[]];
    };

/** A repeating structure's declaration: its row key and the members one row holds. */
export interface AddRecordArraySpec {
  readonly fieldId: string;
  /**
   * The literal label of the table itself, written into `defaultLocale` under the minted
   * `labelKey`.
   *
   * A table is a declaration a reader sees as a region with a title, so it names itself the way
   * every other authored field does. A host that authors a table for a person supplies one; the
   * builder palette always does. Omitted, the declaration states no label key and a renderer has
   * no text but the field id.
   */
  readonly label?: string | undefined;
  readonly rowKey: RowKeySpec;
  /** At least one row member: the metaschema's `fields` states `minItems: 1`. */
  readonly members: readonly [MemberSpec, ...MemberSpec[]];
  /** `append` (the default) places the array now; `none` leaves it for `placeField`. */
  readonly placement?: 'append' | 'none' | undefined;
  readonly colSpan?: number | undefined;
  readonly parent?: LayoutPath | undefined;
  readonly annotations?: AuthoringAnnotations | undefined;
}

/**
 * One declared field's editable metadata.
 *
 * An absent member is left as it is and a `null` removes it, so one command expresses "change the
 * control", "give the field help text", "update its option source" and "drop its placeholder"
 * without separate shapes. Value-domain identity members (`primitive`, `items`, `rowKey` and
 * declared `options`) remain declaration decisions (`setFieldPrimitive` is the one that changes a
 * domain while keeping the field's identity); an unpublished field's `optionSource` is editable
 * here so its loader or `dependsOn` list can move without removing and re-adding the declaration.
 */
export interface EditFieldSpec {
  /** The semantic hint the field offers; the control matrix is the authority on the pairing. */
  readonly control?: Control | null | undefined;
  /** The message key a renderer shows as the field's help text. */
  readonly descriptionKey?: string | null | undefined;
  /** The message key a renderer shows as the field's empty-input placeholder. */
  readonly placeholderKey?: string | null | undefined;
  /** This declaration's own hiding policy, overriding the document's. */
  readonly onHide?: OnHidePolicy | null | undefined;
  /** The governed per-field annotations, replaced as one value. */
  readonly annotations?: AuthoringAnnotations | null | undefined;
  /** Where the option domain comes from when the field declares no `options`; `null` removes it. */
  readonly optionSource?: OptionSourceSpec | null | undefined;
}

/**
 * The field members that compile into a rule, as one edit states them.
 *
 * An absent member is left alone and a `null` removes it, so this is the same three-state edit
 * `EditFieldSpec` states. A bound and the key of the sentence it raises are separate members
 * because the metaschema states them separately; a caller changing one changes both, and the
 * closed shape refuses a bound whose message key is missing. The expressions are Expr v1 source
 * text, the spelling an authored document stores, so the compiler's parser is the authority on
 * what they mean.
 */
export interface FieldDeclarationSpec {
  /** Whether the field must hold a value; compiles to a `required` rule. */
  readonly required?: boolean | null | undefined;
  /** The message key the required rule raises. */
  readonly requiredMessageKey?: string | null | undefined;
  /** The condition that requires the field; compiles to a `required` rule with that condition. */
  readonly requiredWhen?: string | null | undefined;
  /** The condition that reveals the field; compiles to a `visible` rule. */
  readonly visibleWhen?: string | null | undefined;
  /** The smallest and largest number of code points a string may hold. */
  readonly minLength?: number | null | undefined;
  readonly maxLength?: number | null | undefined;
  readonly minLengthMessageKey?: string | null | undefined;
  readonly maxLengthMessageKey?: string | null | undefined;
  /** The smallest and largest number of entries an array may hold. */
  readonly minItems?: number | null | undefined;
  readonly maxItems?: number | null | undefined;
  /**
   * The largest number of fractional digits a `decimal` value may carry, `MODEL-2.1.27`, with
   * the sentence an over-scale value states. A declared fact, not a rule, so it carries no
   * evidence member.
   */
  readonly maxScale?: number | null | undefined;
  readonly maxScaleMessageKey?: string | null | undefined;
  /** An inclusive value bound: a number, or a `date`/`instant` written as canonical text. */
  readonly minimum?: number | string | null | undefined;
  readonly maximum?: number | string | null | undefined;
  readonly minimumMessageKey?: string | null | undefined;
  readonly maximumMessageKey?: string | null | undefined;
  /**
   * The increment a number control steps by, `MODEL-2.1.16`: a positive safe integer on an
   * `integer` field, positive canonical decimal text on a `decimal` one.
   */
  readonly step?: number | string | null | undefined;
  /**
   * The media types a capture declaration admits, `MODEL-2.1.20`. The compiler canonicalises
   * the lower-case spelling on the artifact and refuses an empty, malformed or duplicate entry.
   */
  readonly accept?: readonly string[] | null | undefined;
  /** The smallest and largest `byteSize` a captured `media_ref` may carry, `MODEL-2.1.20`. */
  readonly minBytes?: number | null | undefined;
  readonly maxBytes?: number | null | undefined;
  /**
   * The Expr v1 integer source whose value is an array's expected row count, `MODEL-2.1.22`.
   * The compiler compiles it and carries the text beside the AST; a non-integer, a negative
   * literal and a count derived from the rows it sizes are refused by that pass.
   */
  readonly rowsFrom?: string | null | undefined;
  /**
   * The evidence for the rule each declaration compiles to, `RULES-3.1.1`.
   *
   * A case list sits beside the member it evidences; `null` clears the list, an absent member
   * keeps it, and a stated list replaces it. The compiler copies the cases onto the synthesized
   * rule, so the author never addresses `r_<fieldId>_…`.
   */
  readonly requiredTestCases?: readonly TestCaseSpec[] | null | undefined;
  readonly visibleWhenTestCases?: readonly TestCaseSpec[] | null | undefined;
  readonly minimumTestCases?: readonly TestCaseSpec[] | null | undefined;
  readonly maximumTestCases?: readonly TestCaseSpec[] | null | undefined;
  readonly minLengthTestCases?: readonly TestCaseSpec[] | null | undefined;
  readonly maxLengthTestCases?: readonly TestCaseSpec[] | null | undefined;
}

/** Edits one declared field's members that compile into a rule. */
export interface SetFieldDeclarationCommand {
  readonly kind: 'setFieldDeclaration';
  readonly fieldId: string;
  readonly declaration: FieldDeclarationSpec;
}

/** One item a gate states: its identity, its condition and the text it raises (`gateItem`). */
export interface GateItemSpec {
  readonly itemId: string;
  readonly expression: RuleExpression;
  /**
   * The literal message text, written into `defaultLocale` under `messageKey` or the minted
   * `gate.<ruleId>.<itemId>`.
   *
   * A gate item raises a sentence of its own, so the metaschema requires a `messageKey` on it;
   * stating the text here is how the store mints one. A host that files the text itself states
   * `messageKey` instead and writes the text through `setMessageText`.
   */
  readonly message?: string | undefined;
  /**
   * The message key the item's text is filed under, for a host that supplies the text separately.
   *
   * With no `message`, the key declares the catalogue slot and writes no text into it, so
   * `setMessageText` can fill it afterwards. With `message`, that text is filed under this key.
   * Omitted, the store mints `gateItemMessageKey(ruleId, itemId)` from the item's own id, exactly
   * as it always has.
   */
  readonly messageKey?: string | undefined;
  /** The item's own message arguments, each an expression source. */
  readonly params?: Readonly<Record<string, string>> | undefined;
  /**
   * The key of the parameter-free sentence the item states when an argument of its message reads
   * a withheld binding, `RULES-1.1.8`. Key-only: the alternate binds no arguments, so it is
   * filed by the host rather than minted from text. It requires `params`.
   */
  readonly withheldMessageKey?: string | undefined;
}

/** A gate rule's own payload, `schema.v1.json` `rule.gate`. */
export interface GateSpec {
  /** At least one item: the metaschema states `minItems: 1` on `gate.items`. */
  readonly items: readonly [GateItemSpec, ...GateItemSpec[]];
  readonly hard: boolean;
  /** The condition that takes the gate out of force (`RULES-2.1.14`). */
  readonly activeWhen?: RuleExpression | undefined;
  /** A non-hard gate's policy for a read-only diagnostic; absent means `block`. */
  readonly onReadOnlyError?: 'defer' | 'warn' | 'block' | undefined;
}

/** One reason a screen states, `schema.v1.json` `screenReasonDeclaration`. */
export interface ScreenReasonSpec {
  /** The stable problem the reason states; `diagnosticCode`'s upper-case grammar. */
  readonly code: string;
  readonly when: RuleExpression;
  /** The literal message text, written into `defaultLocale` under the minted `messageKey`. */
  readonly message: string;
  /** The reason's own message arguments, each an expression source. */
  readonly params?: Readonly<Record<string, string>> | undefined;
  /**
   * The key of the parameter-free sentence the reason states when an argument of its message
   * reads a withheld binding, `RULES-1.1.8`. Key-only, and it requires `params`.
   */
  readonly withheldMessageKey?: string | undefined;
}

/**
 * One embedded vector, as a command states it.
 *
 * Derived from `AuthoringTestCase` with explicit `undefined` permitted on optional members so
 * command callers under `exactOptionalPropertyTypes` can pass un-stripped objects; the command
 * reader and apply layer normalize them into canonical `AuthoringTestCase` records.
 */
export interface TestCaseSpec {
  readonly caseId: string;
  readonly expected: WireValue;
  readonly values: Readonly<Record<string, WireValue>>;
  readonly context?: Readonly<Record<string, WireValue>> | undefined;
  readonly redacted?: readonly FieldRefSpec[] | undefined;
  readonly sessionWrites?: readonly FieldRefSpec[] | undefined;
  readonly accessOverlay?: AccessOverlaySpec | undefined;
  readonly recordDate?: string | undefined;
  readonly capabilities?: readonly string[] | undefined;
  readonly tier?: 'client' | 'server' | undefined;
}

/** One rule a command adds. */
export interface AddRuleSpec {
  readonly ruleId: string;
  readonly kind: AuthoringRuleKind;
  readonly scope: 'field' | 'record' | 'array' | 'item';
  /**
   * The rule's expression, as the editor holds it.
   *
   * A visual expression is stored as the printer's canonical source and a source expression is
   * stored unchanged, so a rule created in the visual editor and one typed as source reach the
   * document through this one member.
   */
  readonly expression: RuleExpression;
  /**
   * Why the rule exists, as author-facing documentation.
   *
   * Plain text of 1 to 500 characters after trimming; a blank note is refused at the member.
   * It is never rendered and never translated, so it has no message key and no locale; it
   * travels into the compiled artifact and is excluded from `behaviorHash`.
   */
  readonly note?: string | undefined;
  readonly evaluateOn?: 'client' | 'server' | undefined;
  /**
   * The verdict a failing `validate` rule states.
   *
   * A `validate` rule defaults to `block`, the value the closed metaschema requires it to state
   * and the one a validation is for; every other kind states the severity it means, because a
   * `visible` or `compute` rule has no verdict of its own.
   */
  readonly severity?: 'block' | 'warn' | 'info' | undefined;
  readonly fieldId?: string | undefined;
  /**
   * The fields a `visible` or `enabled` rule decides, for a rule that names more than one.
   * `schema.v1.json` admits it only there, only at `record` scope, and never with `fieldId`.
   */
  readonly fieldIds?: readonly string[] | undefined;
  readonly targetFieldId?: string | undefined;
  /**
   * The literal message text, written into `defaultLocale` under `messageKey` or `rule.<ruleId>`.
   *
   * Required wherever the metaschema requires a `messageKey` unless `messageKey` names the slot:
   * a `validate`, `gate` or `screen` rule. The store mints the key from this text, so a rule that
   * needs a message and states neither member is refused at the boundary rather than by a compile
   * that cannot name the repair.
   */
  readonly message?: string | undefined;
  /**
   * The message key the rule's text is filed under, for a host that supplies the text separately.
   *
   * With no `message`, the rule is stored under this key and no text is written into it, so a
   * host's own message editor can fill the slot afterwards with `setMessageText`. With `message`,
   * that text is filed under this key. The key is the rule's own, so editing and removing the rule
   * follow it. Omitted, the store files the literal `message` under `ruleMessageKey(ruleId)`,
   * exactly as it always has, and a rule that states neither member stays keyless unless its kind
   * requires a message.
   */
  readonly messageKey?: string | undefined;
  readonly params?: Readonly<Record<string, string>> | undefined;
  /**
   * The key of the parameter-free sentence the rule states when an argument of its message reads
   * a withheld binding, `RULES-1.1.8`. Key-only: it binds no arguments, so it is filed by the
   * host rather than minted from text. It requires the rule's message and a non-empty `params`.
   */
  readonly withheldMessageKey?: string | undefined;
  /** A screen rule's referral condition, `schema.v1.json` `rule.referWhen`. */
  readonly referWhen?: RuleExpression | undefined;
  /** A screen's declared reasons, in the order the report lists them. */
  readonly reasons?: readonly ScreenReasonSpec[] | undefined;
  /** A `defaultCompute` rule's companion override field, `schema.v1.json` `overrideFieldId`. */
  readonly overrideFieldId?: string | undefined;
  /** A gate rule's own items and policy. */
  readonly gate?: GateSpec | undefined;
  /**
   * The alternatives this rule offers when it decides `FAIL`, `RULES-6.1.1`.
   *
   * Admitted on `kind: validate` only, because every other kind states a branch rather than a
   * verdict and an alternative to one names nothing. The store refuses the pair at the member, so
   * an author reads the repair rather than a compile that has to name the same fact.
   */
  readonly suggests?: readonly SuggestionSpec[] | undefined;
  /** The vectors embedded on the rule, executed by `verifyPublishReadiness`. */
  readonly testCases?: readonly TestCaseSpec[] | undefined;
}

/**
 * One declaration's new value domain.
 *
 * Changing a primitive is not a metadata edit: a device reads a value through `primitive`,
 * `items`, `currency`, `scale` and the option or row identity, so all of them move together and
 * the new declaration has to state the whole domain. The field's identity, its copy (label, help
 * text, placeholder), its annotations and its layout placement stay. Declaration members that
 * compile into rules — `required`, bounds and their evidence — belong to the old domain and are
 * cleared, because a bound on a string is not a bound on an integer.
 *
 * A `record` is refused here: its members are its declaration, so a record is added and its old
 * declaration removed rather than retyped underneath the members that depend on it.
 */
export interface FieldPrimitiveSpec {
  readonly primitive: ScalarPrimitive | 'array';
  readonly control?: Control | undefined;
  readonly items?: ItemPrimitive | undefined;
  readonly currency?: string | undefined;
  readonly scale?: number | undefined;
  /** A `quantity` declaration's unit domain, as `addField` states it. */
  readonly units?: readonly string[] | undefined;
  /** A `duration` declaration's unit, as `addField` states it. */
  readonly unit?: DurationUnit | undefined;
  /** An option-bearing array's closed domain; a scalar field's options are stated here too. */
  readonly options?: readonly AddOptionSpec[] | undefined;
  /** How an array's rows are identified; required on a freeform array. */
  readonly rowKey?: RowKeySpec | undefined;
  /** A `signature_ref`'s bound targets, as `addField` states them. */
  readonly covers?: readonly string[] | undefined;
}

/**
 * One rule's new payload, as an edit states it.
 *
 * The rule's `ruleId`, `kind` and `scope` are its identity (`RULES-1.1.2`): an edit keeps all
 * three, so a case, a gate override or a layout step that names the rule keeps naming it. A rule
 * whose kind has to change is a second rule with its own id.
 *
 * An absent member is left alone and a `null` removes it, matching `EditFieldSpec`. `gate`,
 * `reasons` and `testCases` replace the whole list they state: a gate item or a screen reason is
 * identified by its own id, and reusing the id the rule already stated keeps its message key and
 * its translations.
 */
export interface EditRuleSpec {
  /** The expression the editor now holds; the printer stores a visual form as canonical source. */
  readonly expression?: RuleExpression | undefined;
  readonly evaluateOn?: 'client' | 'server' | undefined;
  readonly severity?: 'block' | 'warn' | 'info' | null | undefined;
  readonly fieldId?: string | null | undefined;
  readonly fieldIds?: readonly string[] | null | undefined;
  readonly targetFieldId?: string | null | undefined;
  /** The literal text under `rule.<ruleId>`; `null` removes the key. */
  readonly message?: string | null | undefined;
  readonly params?: Readonly<Record<string, string>> | null | undefined;
  /**
   * The key of the rule's parameter-free sentence, or `null` to clear it.
   *
   * A stated key requires the rule to keep (or gain) a message and a non-empty `params` block.
   * The alternate is key-only, so it is filed by the host rather than minted from text.
   */
  readonly withheldMessageKey?: string | null | undefined;
  readonly referWhen?: RuleExpression | null | undefined;
  /** A screen's reasons, replacing the list; a reason whose code it already stated keeps its text. */
  readonly reasons?: readonly ScreenReasonSpec[] | null | undefined;
  readonly overrideFieldId?: string | null | undefined;
  /** A gate's items and policy, replacing the payload; a gate keeps its own message key. */
  readonly gate?: GateEditSpec | null | undefined;
  /** The alternatives the rule offers on `FAIL`, replacing the list; `null` removes it. */
  readonly suggests?: readonly SuggestionSpec[] | null | undefined;
  /** The vectors embedded on the rule, replacing the list; `null` removes it. */
  readonly testCases?: readonly TestCaseSpec[] | null | undefined;
}

/** A gate payload as an edit states it. */
export interface GateEditSpec {
  readonly items: readonly [GateItemSpec, ...GateItemSpec[]];
  readonly hard: boolean;
  readonly activeWhen?: RuleExpression | null | undefined;
  readonly onReadOnlyError?: 'defer' | 'warn' | 'block' | null | undefined;
}

/** One read-only evaluation root, `schema.v1.json` `contextRoot`. */
export interface ContextRootSpec {
  readonly path: string;
  readonly primitive: Primitive;
  readonly nullability?: 'required' | 'optional' | undefined;
  /** A scalar or attachment array root's item domain, as a field declares one. */
  readonly items?: ItemDeclarationSpec | undefined;
  /**
   * The value domain a `money`, `quantity` or `duration` root declares, spelled as a field spells
   * it: a currency and scale, a unit domain and scale, or a duration unit. A host fact is read
   * against this domain, so a number where the root declares `money<AUD, 2>` is a host bug the
   * engine names rather than a value it coerces.
   */
  readonly currency?: string | undefined;
  readonly scale?: number | undefined;
  readonly units?: readonly string[] | undefined;
  readonly unit?: 'minutes' | 'hours' | 'seconds' | undefined;
}

/** One table a document names, with the version it was compiled against. */
export interface DatasetPinSpec {
  readonly tableId: string;
  readonly tableVersion: number;
}

interface AddFieldCommand {
  readonly kind: 'addField';
  readonly field: AddFieldSpec;
}

interface AddOptionCommand {
  readonly kind: 'addOption';
  readonly fieldId: string;
  readonly code: string | number;
  readonly label: string;
}

/** Edits one declared field's metadata. */
export interface EditFieldCommand {
  readonly kind: 'editField';
  readonly fieldId: string;
  readonly field: EditFieldSpec;
}

/**
 * Retires one option of a field's domain.
 *
 * A code is an identity: existing records and signatures name it, so an option is retired rather
 * than deleted, and a renderer keeps showing it as retired.
 */
export interface DeprecateOptionCommand {
  readonly kind: 'deprecateOption';
  readonly fieldId: string;
  readonly code: string | number;
}

/**
 * Moves one declared option to a position in its field's domain.
 *
 * The code is the option's identity and never changes: a record, a signature or a rule names it,
 * so reordering is presentation and the domain's members move while their values stay. A code the
 * field does not declare is refused; an index is clamped to the domain, exactly as a layout move
 * clamps its destination.
 */
interface MoveOptionCommand {
  readonly kind: 'moveOption';
  readonly fieldId: string;
  readonly code: string | number;
  readonly index: number;
}

export interface AddRuleCommand {
  readonly kind: 'addRule';
  readonly rule: AddRuleSpec;
}

/** Appends one embedded vector to a declared rule. */
export interface AddRuleTestCaseCommand {
  readonly kind: 'addRuleTestCase';
  readonly ruleId: string;
  readonly testCase: TestCaseSpec;
}

/** Replaces one declared rule's expression: the visual or source form the editor now holds. */
export interface SetRuleExprCommand {
  readonly kind: 'setRuleExpr';
  readonly ruleId: string;
  readonly expression: RuleExpression;
}

/**
 * Replaces one declared rule's author-facing note.
 *
 * The note documents why the rule exists; it is never rendered, never translated and is not a
 * message key. A blank note is refused at the member (`MALFORMED_COMMAND`), so this command
 * cannot empty the documentation it exists to write.
 */
export interface SetRuleNoteCommand {
  readonly kind: 'setRuleNote';
  readonly ruleId: string;
  readonly note: string;
}

/**
 * Replaces one declared rule's payload, keeping its id, kind and scope.
 *
 * This is the command that makes a gate item's condition, a gate's `hard` flag, a screen's reasons
 * and a rule's severity editable after `addRule`. The store refuses an edit whose result would
 * still be two rules with one id, and a rule the caller's published baseline names is edited here
 * on purpose: moving behaviour is what a new edition is for, and the publish diff refuses the
 * same version. Removing a published rule is refused instead (`removeRule`).
 */
export interface EditRuleCommand {
  readonly kind: 'editRule';
  readonly ruleId: string;
  readonly rule: EditRuleSpec;
}

/** Removes one declared rule; a published rule id is permanent and is refused. */
export interface RemoveRuleCommand {
  readonly kind: 'removeRule';
  readonly ruleId: string;
}

interface SetMessageTextCommand {
  readonly kind: 'setMessageText';
  readonly messageKey: string;
  readonly locale: string;
  readonly text: string;
}

interface DeprecateFieldCommand {
  readonly kind: 'deprecateField';
  readonly fieldId: string;
}

/**
 * Removes one unpublished declaration and every layout reference to it.
 *
 * `EVOL-3.1.2` forbids deleting a declaration the published revision states, so a field the
 * baseline names is refused: a published field is retired with `deprecateField`, which keeps the
 * declaration and the values recorded under it readable. For a draft's own field removal is safe
 * only while nothing else names it, so a rule read or target, a signature's coverage, another
 * field's option source or row key, and an unreadable expression slot are all refused first.
 */
export interface RemoveFieldCommand {
  readonly kind: 'removeField';
  readonly fieldId: string;
}

/** Changes one unpublished declaration's value domain, keeping its id and copy. */
export interface SetFieldPrimitiveCommand {
  readonly kind: 'setFieldPrimitive';
  readonly fieldId: string;
  readonly field: FieldPrimitiveSpec;
}

interface AddLayoutNodeCommand {
  readonly kind: 'addLayoutNode';
  /** The node as the layout grammar spells it; the compiler's walk is the authority on it. */
  readonly node: AuthoringLayoutNode;
  readonly parent?: LayoutPath | undefined;
}

interface SetGroupColumnsCommand {
  readonly kind: 'setGroupColumns';
  readonly group: LayoutPath;
  readonly columns: number;
}

/**
 * Edits the members of the layout node at a path.
 *
 * The node's members are merged over the node that is there, so a caller states what it changed:
 * an absent member is left as it is and a `null` removes it, which is how an author clears a
 * conditional or a label they set earlier. Three members are not editable here because each has a
 * command that owns it: `kind` is the node's identity, `children` is the tree below it
 * (`addLayoutNode`, `removeLayoutNode`), and a group's `columns` narrows its children and reports
 * what it narrowed (`setGroupColumns`).
 */
export interface EditLayoutNodeCommand {
  readonly kind: 'editLayoutNode';
  readonly target: LayoutPath;
  readonly node: AuthoringLayoutNode;
}

/** Removes the layout node at a path, and everything below it. */
export interface RemoveLayoutNodeCommand {
  readonly kind: 'removeLayoutNode';
  readonly target: LayoutPath;
}

/** Places a declared field that has no layout leaf yet. */
export interface PlaceFieldCommand {
  readonly kind: 'placeField';
  readonly fieldId: string;
  readonly parent?: LayoutPath | undefined;
  readonly colSpan?: number | undefined;
}

/** Removes the node at `target` and places it under `parent` at `index` (append when absent). */
export interface MoveLayoutNodeCommand {
  readonly kind: 'moveLayoutNode';
  readonly target: LayoutPath;
  readonly parent?: LayoutPath | undefined;
  /** The position among the destination's children after the node has been removed. */
  readonly index?: number | undefined;
}

/**
 * Replaces the document's locale policy: the set every catalogue entry is complete in, and the one
 * a renderer shows by default.
 *
 * The two members are one fact — the default has to be one of the set — so one command states both
 * and no intermediate state can declare a default the set does not carry. Adding a language, moving
 * the default and dropping a language are the same edit with different arguments.
 */
export interface SetLocalesCommand {
  readonly kind: 'setLocales';
  readonly locales: readonly string[];
  readonly defaultLocale: string;
}

export interface AddRecordArrayCommand {
  readonly kind: 'addRecordArray';
  readonly array: AddRecordArraySpec;
}

interface AddRowMemberCommand {
  readonly kind: 'addRowMember';
  readonly arrayFieldId: string;
  readonly member: MemberSpec;
}

interface AddRecordMemberCommand {
  readonly kind: 'addRecordMember';
  readonly parentFieldId: string;
  readonly member: MemberSpec;
}

interface SetRowKeyCommand {
  readonly kind: 'setRowKey';
  readonly fieldId: string;
  readonly rowKey: RowKeySpec;
}

interface SetSchemaVersionCommand {
  readonly kind: 'setSchemaVersion';
  /** The edition the draft now states; it must advance past the version it holds. */
  readonly schemaVersion: number;
}

interface ImportTranslationsCommand {
  readonly kind: 'importTranslations';
  readonly translations: readonly TranslationEntry[];
}

/** Declares or repoints a section's primary designation. */
export interface SetPrimaryCommand {
  readonly kind: 'setPrimary';
  readonly ruleKind: 'gate' | 'screen';
  readonly ruleId: string;
}

/** Declares a table version this document resolves against (`schema.v1.json` `datasetRef`). */
export interface PinDatasetCommand {
  readonly kind: 'pinDataset';
  readonly tableId: string;
  readonly tableVersion: number;
}

/** Removes a dataset pin by table id. */
export interface UnpinDatasetCommand {
  readonly kind: 'unpinDataset';
  readonly tableId: string;
}

/** Declares or replaces one read-only evaluation root. */
export interface SetContextRootCommand {
  readonly kind: 'setContextRoot';
  readonly root: ContextRootSpec;
}

/** Removes a declared context root by path. */
export interface RemoveContextRootCommand {
  readonly kind: 'removeContextRoot';
  readonly path: string;
}

/** Replaces the document-level hiding policy, or clears it when `null`. */
export interface SetOnHideCommand {
  readonly kind: 'setOnHide';
  readonly onHide: OnHidePolicy | null;
}

/** Sets the document's title, minted under the `title` message key. */
export interface SetDocumentTitleCommand {
  readonly kind: 'setDocumentTitle';
  readonly text: string;
}

/** Binds a `signature_ref` declaration to the field ids it signs (`field.covers`). */
export interface SetSignatureCoversCommand {
  readonly kind: 'setSignatureCovers';
  readonly fieldId: string;
  readonly covers: readonly string[];
}

/** Every intent the store accepts. */
export type AuthoringCommand =
  | AddFieldCommand
  | AddOptionCommand
  | EditFieldCommand
  | SetFieldDeclarationCommand
  | DeprecateOptionCommand
  | MoveOptionCommand
  | SetOptionAvailabilityCommand
  | AddRuleCommand
  | AddRuleTestCaseCommand
  | SetRuleExprCommand
  | SetRuleNoteCommand
  | SetRuleSuggestsCommand
  | EditRuleCommand
  | RemoveRuleCommand
  | SetMessageTextCommand
  | DeprecateFieldCommand
  | RemoveFieldCommand
  | SetFieldPrimitiveCommand
  | AddLayoutNodeCommand
  | EditLayoutNodeCommand
  | RemoveLayoutNodeCommand
  | SetGroupColumnsCommand
  | PlaceFieldCommand
  | MoveLayoutNodeCommand
  | AddRecordArrayCommand
  | AddRowMemberCommand
  | AddRecordMemberCommand
  | SetRowKeyCommand
  | SetLocalesCommand
  | SetSchemaVersionCommand
  | ImportTranslationsCommand
  | SetPrimaryCommand
  | PinDatasetCommand
  | UnpinDatasetCommand
  | SetContextRootCommand
  | RemoveContextRootCommand
  | SetOnHideCommand
  | SetDocumentTitleCommand
  | SetSignatureCoversCommand;

/* ------------------------------------------------------------------------------------ *
 * Dataset authoring.
 *
 * A dataset document is a second closed document, so it is a second command family rather than
 * members on the schema's: `dispatch` over a schema draft never sees one of these, and the dataset
 * store never sees a field edit. `tableId` travels on every command because a Studio holds several
 * tables, and a command dispatched to the wrong one is refused (`UNKNOWN_TABLE`) rather than
 * rewriting the table the store was handed.
 * ------------------------------------------------------------------------------------ */

/**
 * One typed cell a command writes.
 *
 * The `kind` is the declared column's primitive, so the command states the type it means and the
 * store compares it with the column rather than coercing text into whatever the column holds. A
 * value is the canonical wire spelling of that primitive; `parseDatasetCommand` is the only
 * constructor of one, so a half-typed grid cell is refused at the member before it reaches a table.
 */
export type DatasetCellInput =
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'integer'; readonly value: number }
  | { readonly kind: 'decimal'; readonly value: string }
  | { readonly kind: 'money'; readonly value: MoneyValue }
  /**
   * A measured quantity, `MODEL-2.1.21`.
   *
   * A quantity is a dataset scalar (`dataset.v1.json` `$defs.scalarPrimitive`) and a column may
   * declare one, so the cell kind is the same vocabulary the column states. The required
   * `unit` is the value's own; the column's declared unit domain and scale are checked against
   * this pair where the cell is read, not left to the compile.
   */
  | { readonly kind: 'quantity'; readonly value: QuantityValue }
  | { readonly kind: 'date'; readonly value: string }
  | { readonly kind: 'instant'; readonly value: string };

/**
 * One row a command adds or replaces.
 *
 * Every member the metaschema's `row` states is here: the identity, the composite key and — when
 * the table kind states them — the verdict and the output. Which of `outcome`/`output` the table
 * requires is the table's answer, so the store decides it against the table it holds and refuses
 * with `INVALID_ROW` rather than parsing the same rule twice.
 */
export interface DatasetRowSpec {
  readonly rowId: string;
  /** One cell per key column, in declaration order (`DATA-1.2.3`). */
  readonly key: readonly DatasetCellInput[];
  /** A decision row's verdict; absent on a lookup row. */
  readonly outcome?: Outcome | undefined;
  /** The output record's cells, keyed by each output column's `columnId`. */
  readonly output?: Readonly<Record<string, DatasetCellInput>> | undefined;
}

/** Appends one row to a keyed table. */
export interface AddDatasetRowCommand {
  readonly kind: 'addDatasetRow';
  readonly tableId: string;
  readonly row: DatasetRowSpec;
}

/** Replaces one row's key, verdict and output, addressed by its `rowId`. */
export interface ReplaceDatasetRowCommand {
  readonly kind: 'replaceDatasetRow';
  readonly tableId: string;
  readonly rowId: string;
  readonly row: DatasetRowSpec;
}

/** Removes one row, addressed by its `rowId`. */
export interface RemoveDatasetRowCommand {
  readonly kind: 'removeDatasetRow';
  readonly tableId: string;
  readonly rowId: string;
}

/** Writes one cell of one row, with the typed value its column's primitive requires. */
export interface SetDatasetCellCommand {
  readonly kind: 'setDatasetCell';
  readonly tableId: string;
  readonly rowId: string;
  readonly columnId: string;
  readonly input: DatasetCellInput;
}

/** Declares a keyed table's columns, and with them its composite key (`DATA-1.2.2`). */
export interface SetDatasetColumnsCommand {
  readonly kind: 'setDatasetColumns';
  readonly tableId: string;
  readonly columns: readonly DatasetColumnSpec[];
}

/** Replaces a set table's closed membership domain. */
export interface SetDatasetValuesCommand {
  readonly kind: 'setDatasetValues';
  readonly tableId: string;
  readonly values: readonly ScalarWireValue[];
}

/** States a keyed table's hit policy and, for `COLLECT`, its cap (`DATA-3.1.5`). */
export interface SetDatasetHitPolicyCommand {
  readonly kind: 'setDatasetHitPolicy';
  readonly tableId: string;
  readonly policy: AuthoredHitPolicy;
}

/** States a `data` table's half-open effective range (`DATA-2.1.3`). */
export interface SetDatasetEffectiveRangeCommand {
  readonly kind: 'setDatasetEffectiveRange';
  readonly tableId: string;
  readonly effectiveFrom: string;
  readonly effectiveTo: string;
}

/** Every intent a dataset store accepts. */
export type DatasetCommand =
  | AddDatasetRowCommand
  | ReplaceDatasetRowCommand
  | RemoveDatasetRowCommand
  | SetDatasetCellCommand
  | SetDatasetColumnsCommand
  | SetDatasetValuesCommand
  | SetDatasetHitPolicyCommand
  | SetDatasetEffectiveRangeCommand;

/**
 * The coalescing identity of a dataset command, or `undefined` when it never coalesces.
 *
 * Typing into one grid cell is one edit however many values the field reports while the author
 * types, so consecutive `setDatasetCell` commands for the same `(tableId, rowId, columnId)` merge
 * into one undo step. Nothing else merges: a row replacement is a discrete decision, not a
 * keystroke.
 */
export function datasetCoalesceKeyOf(command: DatasetCommand): string | undefined {
  switch (command.kind) {
    case 'setDatasetCell':
      return `datasetCell\u0000${command.tableId}\u0000${command.rowId}\u0000${command.columnId}`;
    case 'addDatasetRow':
    case 'replaceDatasetRow':
    case 'removeDatasetRow':
    case 'setDatasetColumns':
    case 'setDatasetValues':
    case 'setDatasetHitPolicy':
    case 'setDatasetEffectiveRange':
      return undefined;
    default:
      return assertNever(command);
  }
}

/**
 * The coalescing identity of a command, or `undefined` when it never coalesces.
 *
 * Typing into one field's text produces one undo entry however many keystrokes arrive: the store
 * merges consecutive `setMessageText` for the same `(messageKey, locale)` because each keystroke
 * is a revision of one edit. Nothing else merges, and there is no clock — the key is the whole
 * identity, so a replayed sequence coalesces the same way it did live.
 */
export function coalesceKeyOf(command: AuthoringCommand): string | undefined {
  switch (command.kind) {
    case 'setMessageText':
      return `message\u0000${command.messageKey}\u0000${command.locale}`;
    case 'setRuleExpr':
      // Typing source is one edit, like typing a message; choosing a visual form is a discrete
      // change of shape, so consecutive visual edits stay separate undo steps.
      return command.expression.mode === 'advanced'
        ? `ruleExpr\u0000${command.ruleId}\u0000advanced`
        : undefined;
    case 'setRuleNote':
      // A note is typed text too, so consecutive edits of one rule's note are one undo step.
      return `ruleNote\u0000${command.ruleId}`;
    case 'setRuleSuggests':
      // An alternative list is a discrete editorial decision rather than typed text, so two
      // lists in a row are two undo steps.
      return undefined;
    case 'editRule':
      // The rule panel types source through `editRule`; one keystroke is a revision of the same
      // edit, so the same key `setRuleExpr` uses keeps the undo chain one step.
      return command.rule.expression?.mode === 'advanced'
        ? `ruleExpr\u0000${command.ruleId}\u0000advanced`
        : undefined;
    case 'addField':
    case 'addOption':
    case 'editField':
    case 'setFieldDeclaration':
    case 'deprecateOption':
    case 'moveOption':
    case 'setOptionAvailability':
    case 'addRule':
    case 'addRuleTestCase':
    case 'removeRule':
    case 'deprecateField':
    case 'removeField':
    case 'setFieldPrimitive':
    case 'addLayoutNode':
    case 'editLayoutNode':
    case 'removeLayoutNode':
    case 'setGroupColumns':
    case 'placeField':
    case 'moveLayoutNode':
    case 'addRecordArray':
    case 'addRowMember':
    case 'addRecordMember':
    case 'setRowKey':
    case 'setLocales':
    case 'setSchemaVersion':
    case 'importTranslations':
    case 'setPrimary':
    case 'pinDataset':
    case 'unpinDataset':
    case 'setContextRoot':
    case 'removeContextRoot':
    case 'setOnHide':
    case 'setDocumentTitle':
    case 'setSignatureCovers':
      return undefined;
    default:
      return assertNever(command);
  }
}

/** Every command kind, as the vocabulary a refusal and the coverage gate read. */
export const COMMAND_KINDS: readonly AuthoringCommand['kind'][] = [
  'addField',
  'addOption',
  'editField',
  'setFieldDeclaration',
  'deprecateOption',
  'moveOption',
  'setOptionAvailability',
  'addRule',
  'addRuleTestCase',
  'setRuleExpr',
  'setRuleNote',
  'setRuleSuggests',
  'editRule',
  'removeRule',
  'setMessageText',
  'deprecateField',
  'removeField',
  'setFieldPrimitive',
  'addLayoutNode',
  'editLayoutNode',
  'removeLayoutNode',
  'setGroupColumns',
  'placeField',
  'moveLayoutNode',
  'addRecordArray',
  'addRowMember',
  'addRecordMember',
  'setRowKey',
  'setLocales',
  'setSchemaVersion',
  'importTranslations',
  'setPrimary',
  'pinDataset',
  'unpinDataset',
  'setContextRoot',
  'removeContextRoot',
  'setOnHide',
  'setDocumentTitle',
  'setSignatureCovers',
];

/** Every dataset command kind, as the vocabulary a refusal and the coverage gate read. */
export const DATASET_COMMAND_KINDS: readonly DatasetCommand['kind'][] = [
  'addDatasetRow',
  'replaceDatasetRow',
  'removeDatasetRow',
  'setDatasetCell',
  'setDatasetColumns',
  'setDatasetValues',
  'setDatasetHitPolicy',
  'setDatasetEffectiveRange',
];

/**
 * The dataset vocabulary as a total map.
 *
 * A new member of `DatasetCommand` is a missing key here, which is a typecheck failure, so the
 * refusal text and the test that counts kinds cannot drift from the union. An extra key is an
 * excess-property error, so the map cannot claim a command the union does not declare.
 */
export const DATASET_COMMAND_KIND_SET: Readonly<Record<DatasetCommand['kind'], true>> = {
  addDatasetRow: true,
  replaceDatasetRow: true,
  removeDatasetRow: true,
  setDatasetCell: true,
  setDatasetColumns: true,
  setDatasetValues: true,
  setDatasetHitPolicy: true,
  setDatasetEffectiveRange: true,
};

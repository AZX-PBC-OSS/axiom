/**
 * Axiom's shared wire contracts.
 *
 * Everything here is the runtime's public vocabulary for a compiled artifact: the
 * closed expression AST, the schema and rule shapes a compiler emits, the outcome
 * lattice, and the frozen sentinels for a value the runtime could not determine.
 * Shapes follow `spec/metaschema/schema.v1.json`; meaning follows
 * `spec/semantics/*-v1.md`.
 */

import type { CompositionReport } from './composition.js';
import type { Tier } from './tier.js';

/** A JSON object holding only canonical wire values. */
export interface WireRecord {
  readonly [fieldId: string]: WireValue;
}

/** A money amount in minor units, per `spec/semantics/model-v1.md`. */
export type MoneyValue = {
  readonly minor: string;
  readonly currency: string;
  readonly scale: number;
};

/**
 * A measured quantity, `spec/semantics/model-v1.md` `MODEL-2.1.21`.
 *
 * `value` is canonical decimal text at the declaration's scale and `unit` is one of the unit
 * codes the field declares. Carrying the unit in the value is what makes a mixed-unit sum a
 * refusal rather than a silent conversion: v1 defines no unit conversion.
 */
export type QuantityValue = {
  readonly value: string;
  readonly unit: string;
};

/**
 * A bookable slot, `spec/semantics/model-v1.md`.
 *
 * `start` and `end` are UTC instants and `localDate` is the service-local civil date of
 * `start`. Axiom carries no timezone database, so `localDate` is a host commitment it cannot
 * verify; `start < end` it does verify. `slotId` is the option identity, so two resources may
 * share one range.
 */
export type TimeslotValue = {
  readonly slotId: string;
  readonly localDate: string;
  readonly start: string;
  readonly end: string;
};

/** The three units a duration may state, `spec/semantics/model-v1.md` `MODEL-2.1.24`. */
export const DURATION_UNITS = ['minutes', 'hours', 'seconds'] as const;
export type DurationUnit = (typeof DURATION_UNITS)[number];

/** Whether an untrusted value names a duration unit. */
export function isDurationUnit(value: unknown): value is DurationUnit {
  return typeof value === 'string' && (DURATION_UNITS as readonly string[]).includes(value);
}

/**
 * A length of time, `spec/semantics/model-v1.md` `MODEL-2.1.24`.
 *
 * `amount` is a whole number of units and `unit` travels with it, so a mixed-unit sum is a refusal
 * rather than a silent conversion. v1 defines no unit conversion between minutes, hours and
 * seconds; `duration_minutes` and `duration_seconds` are the explicit conversions.
 */
export type DurationValue = {
  readonly amount: number;
  readonly unit: DurationUnit;
};

/**
 * A postal address, `spec/semantics/model-v1.md` `MODEL-2.1.25`.
 *
 * Structural only: the required members are non-empty, an optional `postalCode` is non-empty when
 * present, `country` is an upper-case ISO alpha-2 code, and no other member is admitted. Axiom
 * validates no world postal format, so a country that issues no postal code states an address
 * without one.
 */
export type AddressValue = {
  readonly line1: string;
  readonly line2?: string;
  readonly city: string;
  readonly region?: string;
  readonly postalCode?: string;
  readonly country: string;
};

/**
 * A geographic position, `spec/semantics/model-v1.md` `MODEL-2.1.26`.
 *
 * Latitude and longitude are canonical decimal text so no JSON float enters a canonical hash;
 * `accuracy` is the optional radius in metres. v1 offers no distance and no geocoding.
 */
export type CoordinateValue = {
  readonly latitude: string;
  readonly longitude: string;
  readonly accuracy?: string;
};

/**
 * A canonical wire value. Floats, `NaN`, `Infinity`, `BigInt` and boxed primitives
 * are not part of this union: a value outside it is invalid input, never coerced.
 *
 * The six closed wire object shapes (`MoneyValue`, `QuantityValue`, `DurationValue`,
 * `AddressValue`, `CoordinateValue`, `TimeslotValue`) are structural type aliases whose members
 * are wire values, so every one of them is assignable to `WireRecord` (and therefore to both
 * `WireValue` and `JsonValue`) while keeping `isRecord(value)` narrowing to the indexable
 * `WireRecord` arm.
 */
export type WireValue = string | boolean | number | null | readonly WireValue[] | WireRecord;

/**
 * A dataset scalar, `spec/metaschema/dataset.v1.json` `$defs/scalar`.
 *
 * A table's values, key columns and every provenance key are drawn from this union, which
 * is narrower than `WireValue`: no `null`, no record and no list is a member, a column value
 * or a query key. The report's contract states the same union, so a key
 * vector typed this way cannot produce an entry the published metaschema refuses.
 */
export type ScalarWireValue = string | boolean | number | MoneyValue | QuantityValue;

declare const decimalStringBrand: unique symbol;

/**
 * Canonical decimal text, as `spec/semantics/expr-v1.md` defines it:
 * no exponent, no leading zeros, no trailing fractional zeros and never `-0`.
 * Branding keeps a plain string from being passed where a normalised decimal is required;
 * construction goes through the runtime's decimal readers.
 */
export type DecimalString = string & { readonly [decimalStringBrand]: 'DecimalString' };

/** Canonical decimal text, as `asDecimalString` accepts it. */
export const DECIMAL_TEXT_PATTERN: RegExp = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*[1-9])?$/;

/**
 * Canonical integer text, `spec/semantics/model-v1.md` `MODEL-2.1.5` and
 * `spec/semantics/expr-v1.md` `EXPR-7.2.9`: an optional `-`, then `0` or a non-zero digit
 * followed by digits. A leading `+`, a leading zero and `-0` are outside it, and `-0` is refused
 * by the pattern itself rather than by a second test beside it, so one authority decides what an
 * integer spelling is.
 */
export const INTEGER_TEXT_PATTERN: RegExp = /^(?:0|-?[1-9][0-9]*)$/;

/** A civil date, `spec/semantics/model-v1.md`. */
export const PLAIN_DATE_PATTERN: RegExp = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * The single canonical spelling of a fixed-millisecond UTC instant.
 *
 * The pattern bounds the field widths and ranges that are expressible as a pattern;
 * `parseInstant` also refuses an impossible civil date or clock time.
 */
export const INSTANT_PATTERN: RegExp =
  /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$/;

/** An ISO 4217-shaped currency code: three upper-case ASCII letters. */
export const CURRENCY_CODE_PATTERN: RegExp = /^[A-Z]{3}$/;

/** An ISO 3166-1 alpha-2 country code as the address primitive states it, `MODEL-2.1.25`. */
export const COUNTRY_CODE_PATTERN: RegExp = /^[A-Z]{2}$/;

/** A stable opaque identifier, `schema.v1.json` `identifier`. */
export const IDENTIFIER_PATTERN: RegExp = /^[a-z][a-z0-9_]{0,63}$/;

/** A host-owned upper-case vocabulary code, `schema.v1.json` `code`. */
export const CODE_PATTERN: RegExp = /^[A-Z][A-Z0-9_]{1,63}$/;

/** Lower-case hexadecimal SHA-256. */
export const SHA256_HEX_PATTERN: RegExp = /^[0-9a-f]{64}$/;

/** A media type, `schema.v1.json` `mediaRef.mime`. */
export const MIME_TYPE_PATTERN: RegExp = /^[a-z]+\/[a-z0-9.+-]+$/;

/** A lower-case unit code, `schema.v1.json` `unitCode`, `MODEL-2.1.21`. */
export const UNIT_CODE_PATTERN: RegExp = /^[a-z][a-z0-9_]{0,15}$/;

/** The admitted ceiling on a `rowsFrom` expected count, `MODEL-2.1.22`. */
export const ROW_COUNT_CEILING = 1000;

/**
 * The undetermined values. They are frozen singleton objects, never strings and
 * never `null`, so identity is the only test that admits them:
 * `spec/semantics/expr-v1.md`.
 */
export type Undetermined =
  { readonly undetermined: 'UNKNOWN' } | { readonly undetermined: 'DEFERRED' };

/** A required local reading is missing or unreadable. */
export const UNKNOWN: Undetermined = Object.freeze({ undetermined: 'UNKNOWN' });

/** The value is computed elsewhere: redacted input or a server-tier rule. */
export const DEFERRED: Undetermined = Object.freeze({ undetermined: 'DEFERRED' });

/**
 * One row's members a writer could not produce, with the sentinel a read of each states.
 *
 * The row's wire value cannot carry an undetermined member, and the sentinel differs per row —
 * `UNKNOWN` for a local miss, `DEFERRED` for a value computed elsewhere. Keeping the member path
 * only would collapse both to one answer, so the sideband carries the pair. It is aligned with
 * the array's elements, the same way `withheldRows` names the members access removed.
 */
export type UndeterminedRows = readonly (readonly (readonly [string, Undetermined])[])[];

/** Admits exactly the two frozen sentinels, so a lookalike object is never undetermined. */
export function isUndetermined(value: unknown): value is Undetermined {
  return value === UNKNOWN || value === DEFERRED;
}

/**
 * One computed field's value in an evaluation's overlay: the writer's semantic result, or the
 * sentinel that says why the writer could not produce one.
 *
 * `null` is a decided value — the empty value of every domain — so it is not a third state.
 * The union keeps "the value is null" and "the value is undetermined" apart, which is what
 * lets a reader propagate `UNKNOWN`/`DEFERRED` instead of handing a consumer a plausible
 * empty value.
 */
export type ComputedValue =
  | {
      readonly kind: 'decided';
      readonly value: WireValue;
      /** Access sideband the stripped wire value cannot carry through a later binder. */
      readonly withheldMembers?: readonly string[];
      readonly withheldRows?: readonly (readonly string[])[];
      /** The members a writer could not produce, per row, with the sentinel each read states. */
      readonly undeterminedRows?: UndeterminedRows;
    }
  | { readonly kind: 'undetermined'; readonly sentinel: Undetermined };

/** The result lattice, `spec/semantics/expr-v1.md`. */
export type Outcome = 'PASS' | 'FAIL' | 'UNKNOWN' | 'DEFERRED';

/** Rule severity, `spec/semantics/rules-v1.md`. */
export type Severity = 'block' | 'warn' | 'info';

/**
 * Every rule kind, `spec/semantics/rules-v1.md`.
 *
 * The tuple is the vocabulary's one authority: `RuleKind` derives from it and every reader —
 * `isRuleKind`, the `no_blocking` checks in the runtime and the compiler, the compiled rule
 * walk — reads this list rather than spelling the eight names again. A kind added here is one
 * edit, and the exhaustive switches over `RuleKind` fail typecheck until they account for it.
 */
export const RULE_KINDS = [
  'validate',
  'visible',
  'required',
  'enabled',
  'compute',
  'defaultCompute',
  'gate',
  'screen',
] as const;

/** Rule kinds, `spec/semantics/rules-v1.md`. */
export type RuleKind = (typeof RULE_KINDS)[number];

/** Rule scopes, `spec/semantics/rules-v1.md`. */
export type RuleScope = 'field' | 'record' | 'array' | 'item';

/**
 * The tiers a rule, an artifact and an evaluation may name, `spec/semantics/rules-v1.md`.
 *
 * One vocabulary: a compiled rule's `evaluateOn`, an artifact's target, an evaluation's
 * environment and a publish report's environment are all a `Tier`. Every boundary that reads a
 * tier from untrusted input — the request reader, the CLI's `--target`, the CSV cell and the
 * scenario document — checks it against this tuple rather than restating the pair.
 */
export { DEFAULT_EVIDENCE_TIER, DEFAULT_EVALUATION_TIER, isTier, TIERS } from './tier.js';
export type { Tier };

/** Field access states, `spec/semantics/access-v1.md`. */
export type FieldAccess = 'read_write' | 'read_only' | 'write_only' | 'masked' | 'hidden';

/**
 * The seventeen wire primitives, `spec/semantics/model-v1.md` section 2.
 *
 * The tuple is the registry and states the model order: `Primitive` derives from it, so a
 * primitive the contract gains has one place to be added and every reader sees one inventory.
 */
export const PRIMITIVES = [
  'string',
  'boolean',
  'integer',
  'decimal',
  'money',
  'date',
  'instant',
  'time',
  'media_ref',
  'signature_ref',
  'timeslot',
  'quantity',
  'duration',
  'address',
  'coordinate',
  'record',
  'array',
] as const;

export type Primitive = (typeof PRIMITIVES)[number];

/**
 * The primitives one item of a scalar or attachment array may hold,
 * `spec/semantics/model-v1.md`. A record or a list is declared through
 * `fields`, never through `items`, and `timeslot` is one field's value rather than a list
 * element: its identity is the option it names, which a bare element would not carry.
 *
 * The tuple is the registry: the union is its key set, and every reader, palette and guard
 * derives from it, so a primitive this contract gains has one place to be added.
 */
export const ITEM_PRIMITIVES = [
  'string',
  'integer',
  'decimal',
  'money',
  'date',
  'media_ref',
  'quantity',
  'duration',
  'boolean',
  'instant',
  'time',
] as const;
export type ItemPrimitive = (typeof ITEM_PRIMITIVES)[number];

/** Whether untrusted text names an item primitive. */
export function isItemPrimitive(value: unknown): value is ItemPrimitive {
  return typeof value === 'string' && ITEM_PRIMITIVES.some((primitive) => primitive === value);
}

/** The item declaration of a scalar or attachment array, `schema.v1.json` `itemDeclaration`. */
export interface FieldItem {
  readonly primitive: ItemPrimitive;
  /**
   * The declared money domain of a `money` item, `spec/semantics/model-v1.md` `MODEL-2.1.15`.
   * `currency` and `scale` are present together on a money item and absent on every other
   * primitive, so a reader never has to guess how to parse or format the item.
   */
  readonly currency?: string;
  readonly scale?: number;
  /**
   * The declared unit domain of a `quantity` item, `MODEL-2.1.21`: a non-empty, duplicate-free,
   * ordered list of lower-case unit codes. Present on a quantity item and absent otherwise.
   */
  readonly units?: readonly string[];
  /**
   * The declared unit of a `duration` item, `MODEL-2.1.24`. Present on a duration item and
   * absent otherwise; the value's `unit` must name it.
   */
  readonly unit?: DurationUnit;
}

/**
 * Every control hint the language defines, `spec/semantics/model-v1.md`.
 *
 * A hint names a semantic affordance and never a UI component. Which hints a primitive admits
 * is the compiler's single control matrix, `CONTROLS_BY_PRIMITIVE`; this union is the closed
 * vocabulary the wire contract enumerates.
 *
 * The vocabulary is stated here rather than derived from that matrix because the dependency
 * runs compiler -> runtime: the runtime may not import the compiler, so the wire contract owns
 * the names and the matrix owns the pairing. `artifact-alignment.test.ts` pins the two
 * together — every control the union names is paired with some primitive, and the matrix
 * invents none — so a control added on either side fails the other.
 */
export const CONTROLS = [
  'text',
  'textarea',
  'email',
  'phone',
  'url',
  'password',
  'barcode',
  'select',
  'radio',
  'checkbox',
  'combobox',
  'switch',
  'integer',
  'decimal',
  'money',
  'quantity',
  'duration',
  'date',
  'datetime',
  'time',
  'slider',
  'media_capture',
  'signature_capture',
  'multiselect',
  'rank',
  'tags',
  'rating',
  'likert',
  'percentage',
  'timeslot',
  'address',
  'map',
] as const;
export type Control = (typeof CONTROLS)[number];

/** One declared option code and its localized label, `schema.v1.json` `option`. */
export interface FieldOption {
  /** A string code, or a safe integer for an ordinal scale such as a star rating. */
  readonly code: string | number;
  readonly labelKey: string;
  readonly deprecated?: boolean;
  /**
   * The condition under which this option may be chosen, `RULES-7.1.1`.
   *
   * Present only on an option the document declares: a host-loaded domain answers availability
   * itself, so no declaration exists for the compiler to evaluate. An absent member means the
   * option is always available.
   */
  readonly availableWhen?: ExprNode;
  /** The message key of the sentence an unavailable option states, `RULES-7.1.1`. */
  readonly unavailableMessageKey?: string;
  /** The message arguments of `unavailableMessageKey`, each evaluated against the record. */
  readonly unavailableParams?: Readonly<Record<string, ExprNode>>;
  /**
   * The parameter-free sentence an unavailable option states in place of
   * `unavailableMessageKey` when an argument of it read a withheld binding, `RULES-1.1.8`.
   *
   * Selected into the answer's `messageKey` only on a withheld argument list. It binds no
   * arguments of its own, so the compiler refuses any interpolation in it.
   */
  readonly unavailableWithheldMessageKey?: string;
  /** The alternatives offered while this option's held code is unavailable, `RULES-7.1.4`. */
  readonly suggests?: readonly CompiledSuggestion[];
}

/**
 * A row address inside a suggestion, `schema.v1.json` `suggestedRef` and `suggestionOperation`.
 *
 * The reserved spelling `current` stands for the row an item-scoped rule judged, which the engine
 * resolves before it looks a row up. It is not a separate type: a natural key is the record's own
 * text, so a key spelled `current` is the same bytes the symbol is, and the contract states the
 * reserved spelling rather than inventing a second wire form for one word. A report states the key
 * the engine resolved, never the symbol (`RULES-6.1.2`).
 */
export type SuggestedRowKey = string | number;

/**
 * The binding one suggestion operation writes, `schema.v1.json` `suggestedRef`.
 *
 * `current` stands for the row an item-scoped rule judged. The engine resolves it to the row's
 * key at evaluation, so the compiled artifact names the row relationally and the report states
 * the key it resolved to.
 */
export interface SuggestedRef {
  readonly fieldId: string;
  readonly rowKey?: SuggestedRowKey;
}

/**
 * One write a suggestion performs, `schema.v1.json` `suggestionOperation`.
 *
 * A compiled operation names an expression; the evaluated form a report carries is
 * `SuggestedOperation`, whose values are the wire values those expressions produced.
 */
export type CompiledSuggestionOperation =
  | { readonly kind: 'value'; readonly ref: SuggestedRef; readonly value: ExprNode }
  | { readonly kind: 'null'; readonly ref: SuggestedRef }
  | { readonly kind: 'remove'; readonly ref: SuggestedRef }
  | {
      readonly kind: 'append';
      readonly fieldId: string;
      readonly row: Readonly<Record<string, ExprNode>>;
    }
  | {
      readonly kind: 'removeRow';
      readonly fieldId: string;
      readonly rowKey: SuggestedRowKey;
    };

/** One alternative a rule or an option declares, `schema.v1.json` `suggestion`. */
export interface CompiledSuggestion {
  readonly labelKey: string;
  readonly operations: readonly CompiledSuggestionOperation[];
}

/**
 * Where a field's option domain comes from when the document does not declare it,
 * `schema.v1.json` `optionSource`.
 *
 * `host` names a loader the host resolves for `sourceId` (optionally keyed by the values of
 * `dependsOn`); `field` derives the domain from another field's scalar array, which is what
 * makes "enter three things, then rank them" configuration rather than code.
 */
export type OptionSource =
  | { readonly kind: 'host'; readonly sourceId: string; readonly dependsOn?: readonly string[] }
  | { readonly kind: 'field'; readonly fieldId: string };

/**
 * The comparison operators: infix only and non-associative.
 *
 * The tuple is the single source. The union is derived from it, so a name cannot exist in
 * the type without existing at runtime, and `EXPR_OPERATORS` below cannot drift from it.
 */
export const COMPARISON_OPERATORS = ['==', '!=', '<', '<=', '>', '>=', 'in'] as const;
export type ComparisonOperator = (typeof COMPARISON_OPERATORS)[number];

/**
 * The arithmetic operators written infix in source.
 *
 * `/` is a canonical operator rather than an alias: it has its own semantics (numeric division
 * at 34 significant digits, and the money ratio) and its own refusals, so it is not parse-time
 * sugar for another node.
 */
export const ARITHMETIC_OPERATORS = ['+', '-', '*', '/', '%', '//'] as const;
export type ArithmeticOperator = (typeof ARITHMETIC_OPERATORS)[number];

/** The callable built-ins. `in` is infix-only, so it is not one. */
export const BUILTIN_OPERATORS = [
  'len',
  'lower',
  'upper',
  'trim',
  'starts_with',
  'ends_with',
  'contains',
  'between',
  'ascii_match',
  'is_email',
  'is_phone',
  'is_url',
  'is_unique',
  'all',
  'any',
  'present',
  'absent',
  'empty',
  'is_relevant',
  'sum',
  'count_where',
  'count_distinct',
  'min',
  'max',
  'to_decimal',
  'to_string',
  'parse_integer',
  'parse_decimal',
  'round',
  'round_up',
  'round_down',
  'round_even',
  'pow',
  'money_minor',
  'money_from_minor',
  'money_currency',
  'money_scale',
  'add_days',
  'add_months',
  'add_minutes',
  'days_between',
  'months_between',
  'minutes_between',
  'duration_minutes',
  'duration_seconds',
  'in_set',
  'lookup',
  'decide_keys',
  'digest',
  'member',
  'keys',
  'values',
  'has_cap',
  'rule_ok',
  'no_blocking',
  'rule_ok_in',
  'no_blocking_in',
  'required_in',
  'abs',
  'ceil',
  'floor',
  'avg',
  'median',
  'first',
  'last',
  'replace',
  'split',
  'join',
  'substring',
  'index_of',
  'add_years',
  'start_of_day',
  'civil_date',
  'matches',
  'map',
  'filter',
  'mode',
  'concat',
  'year',
  'month',
  'day',
  'weekday',
  'parse_date',
  'parse_instant',
  'sort',
  'slice',
  'distinct',
  'reverse',
] as const;
export type BuiltinOperator = (typeof BUILTIN_OPERATORS)[number];

/**
 * The built-ins that name a table. Their first operand is an identifier
 * rather than a read, so every consumer that walks an expression asks this one set instead
 * of spelling the names again: the check that the table is declared, the typing rule, and
 * the dependency graph all start their operand walk at the second argument.
 */
export const DATASET_BUILTINS: ReadonlySet<string> = new Set(['in_set', 'lookup', 'decide_keys']);

/** Every operator name a `call` node may carry, `schema.v1.json` `callOperator`. */
export type CallOperator = ArithmeticOperator | BuiltinOperator;

/** Every operator name the closed language defines. */
export type ExprOperator = ComparisonOperator | CallOperator;

/**
 * The closed operator set of `spec/semantics/expr-v1.md`, assembled from
 * the three families so a name added to one cannot be missing here.
 */
export const EXPR_OPERATORS: readonly ExprOperator[] = [
  ...COMPARISON_OPERATORS,
  ...ARITHMETIC_OPERATORS,
  ...BUILTIN_OPERATORS,
];

/**
 * The static domain of a literal: the value's domain is declared by the
 * compiler rather than guessed from the text, so the string `"1.5"` and the decimal
 * `1.5` are two literals of different domains, and `date`/`instant`/`money` literals
 * carry their domain explicitly.
 */
export type LiteralDomain = Primitive | 'null';

export interface LiteralNode {
  readonly kind: 'literal';
  readonly domain: LiteralDomain;
  readonly value: WireValue;
}

export interface PathNode {
  readonly kind: 'path';
  /** Dot-separated path, keeping the `$` sigil of an implicit binder. */
  readonly path: string;
}

export interface ListNode {
  readonly kind: 'list';
  readonly items: readonly ExprNode[];
}

export interface AndNode {
  readonly kind: 'and';
  readonly args: readonly ExprNode[];
}

export interface OrNode {
  readonly kind: 'or';
  readonly args: readonly ExprNode[];
}

export interface NotNode {
  readonly kind: 'not';
  readonly args: readonly [ExprNode];
}

export interface CompareNode {
  readonly kind: 'compare';
  readonly op: ComparisonOperator;
  readonly args: readonly [ExprNode, ExprNode];
}

export interface IfNode {
  readonly kind: 'if';
  readonly args: readonly [ExprNode, ExprNode, ExprNode];
}

export interface CoalesceNode {
  readonly kind: 'coalesce';
  readonly args: readonly ExprNode[];
}

export interface CallNode {
  readonly kind: 'call';
  readonly op: CallOperator;
  readonly args: readonly ExprNode[];
}

export interface ComprehensionBinder {
  readonly name: string;
}

export interface ComprehensionNode {
  readonly kind: 'comprehension';
  readonly binder: ComprehensionBinder;
  readonly source: ExprNode;
  readonly valueExpr?: ExprNode;
  readonly predicate?: ExprNode;
}

/** A node of the closed compiled AST, `spec/metaschema/schema.v1.json` `exprNode`. */
export type ExprNode =
  | LiteralNode
  | PathNode
  | ListNode
  | AndNode
  | OrNode
  | NotNode
  | CompareNode
  | IfNode
  | CoalesceNode
  | CallNode
  | ComprehensionNode;

/** A declared context root, `spec/semantics/context-v1.md`. */
export interface ContextRoot {
  readonly path: string;
  readonly primitive: Primitive;
  readonly nullability?: 'required' | 'optional';
  /**
   * The declared money domain, present on a `money` root and absent otherwise. A root is the one
   * channel where the artifact declares a host-supplied fact, so the same domain a field states
   * travels here (`CTX-3.1.6`): a value outside it is refused at the boundary rather than read.
   */
  readonly currency?: string;
  readonly scale?: number;
  /**
   * The declared unit domain of a `quantity` root, `MODEL-2.1.21`. `units` is required on a
   * quantity root, exactly as it is on a quantity field, so a mixed unit cannot be read; `scale`
   * is the largest number of fractional digits the value may carry.
   */
  readonly units?: readonly string[];
  /** The declared unit of a `duration` root, `MODEL-2.1.24`; absent means `minutes`. */
  readonly unit?: string;
  /** A scalar or attachment array root declares its item domain, as a field does. */
  readonly items?: FieldItem;
}

/**
 * The context roots every schema may read without declaring them.
 *
 * Their values come from the evaluation environment rather than from the record: the record
 * date is the host's and the schema version is the artifact's own. A schema
 * that declares one of these names is refused at the document boundary, so the two channels
 * cannot disagree about what `context.record_date` means.
 */
export type ReservedContextRoot = 'record_date' | 'schema_version';

export const RESERVED_CONTEXT_ROOTS: readonly {
  readonly path: ReservedContextRoot;
  readonly primitive: Primitive;
}[] = [
  { path: 'record_date', primitive: 'date' },
  { path: 'schema_version', primitive: 'integer' },
];

/** Whether a root path (without the `context.` prefix) names a reserved root. */
export function isReservedContextRoot(path: string): path is ReservedContextRoot {
  return RESERVED_CONTEXT_ROOTS.some((root) => root.path === path);
}

const CONTEXT_ROOT_PREFIX = 'context.';

/**
 * The key a declared context root is supplied under in `input.context`, stripping a single
 * leading `context.` prefix when present.
 *
 * An authored artifact may spell a `ContextRoot.path` with or without its leading `context.`
 * segment, while `input.context` keys roots without it. This helper strips at most one leading
 * `context.` prefix and never mutates the authored artifact path.
 */
export function toContextRootKey(path: string): string {
  return path.startsWith(CONTEXT_ROOT_PREFIX) ? path.slice(CONTEXT_ROOT_PREFIX.length) : path;
}

/**
 * What a hidden field's captured value does in the submission projection,
 * `spec/semantics/rules-v1.md`: `preserve` keeps it and `exclude` drops
 * it. Hiding never destroys a value in a live draft either way.
 */
export type OnHidePolicy = 'preserve' | 'exclude';

/** A declared field, `spec/metaschema/schema.v1.json` `field`. */
export interface CompiledField {
  readonly fieldId: string;
  readonly primitive: Primitive;
  readonly control?: Control;
  /**
   * The declared money domain, `spec/semantics/model-v1.md` `MODEL-2.1.15`. Present together
   * on a `money` field and absent on every other primitive. It is the parse/validate authority
   * the renderer and the wire reader read, so an artifact that dropped it would force every
   * host to configure a money format per field.
   */
  readonly currency?: string;
  readonly scale?: number;
  /**
   * The declared unit domain of a `quantity` field, `MODEL-2.1.21`. Present on a quantity field
   * and absent otherwise. `scale` states the largest number of fractional digits a captured
   * `value` may carry; it defaults to `0`, the integer quantity.
   */
  readonly units?: readonly string[];
  /**
   * The declared unit of a `duration` field, `MODEL-2.1.24`. Present on a duration field and
   * absent otherwise; it defaults to `minutes`, and every captured value must name it.
   */
  readonly unit?: DurationUnit;
  readonly labelKey?: string;
  /** The message key a renderer shows as the field's help text. */
  readonly descriptionKey?: string;
  /** The message key a renderer shows as the field's empty-input placeholder. */
  readonly placeholderKey?: string;
  /** The declared option domain, closed and with unique codes. */
  readonly options?: readonly FieldOption[];
  /** The host or cross-field domain a field without `options` takes instead. */
  readonly optionSource?: OptionSource;
  /** The item declaration of a scalar or attachment array. */
  readonly items?: FieldItem;
  readonly fields?: readonly CompiledField[];
  readonly rowKey?: { readonly mode: 'natural' | 'assigned'; readonly fieldId?: string };
  /**
   * The smallest and largest number of entries this array may hold, `MODEL-2.1.17`.
   *
   * They are declarations rather than rules because a count is a fact about the shape: a
   * `validate` over a length is undecided when the list is absent, and an undecided rule does
   * not block, so the empty form would submit. The runtime folds the count into readiness as a
   * decided fact, with an absent array counting as zero entries.
   */
  readonly minItems?: number;
  readonly maxItems?: number;
  /**
   * The largest number of fractional digits a `decimal` value may carry, `MODEL-2.1.27`.
   *
   * The bound counts the fractional digits the canonical decimal text carries, so `1.25` has
   * scale 2 and `1.5` has scale 1. It is a declaration rather than a rule for the reason
   * `minItems` is: a `validate` over fractional digits is undecided when the value is absent,
   * and an undecided rule does not block, so the empty form would submit. The runtime folds the
   * scale into readiness as a decided fact, and a value above it is a blocker naming the field,
   * the bound and the value.
   */
  readonly maxScale?: number;
  /**
   * The sentence a value above `maxScale` states, `MODEL-2.1.27`. Present with `maxScale`: the
   * fact is not a rule, so the artifact carries the message the blocker names rather than
   * leaving the host to invent one.
   */
  readonly maxScaleMessageKey?: string;
  /**
   * The Expr v1 integer expression whose value is this array's expected row count,
   * `spec/semantics/model-v1.md` `MODEL-2.1.22`. The compiled AST; `rowsFromSource` carries the
   * authored text a blocker names. A difference from the array's length is a decided blocker,
   * and the engine never creates or removes a row.
   */
  readonly rowsFrom?: ExprNode;
  /** The authored `rowsFrom` text the blocker states, when the field declares one. */
  readonly rowsFromSource?: string;
  /**
   * The media types a capture field admits, `MODEL-2.1.20`, in canonical lower-case spelling.
   *
   * Present on a `media_ref` field or on an array whose items are `media_ref`. A renderer
   * restricts its picker with the list, and the runtime folds a captured value that matches no
   * entry into readiness as a blocker. Absent means the declaration constrains no media type.
   */
  readonly accept?: readonly string[];
  /**
   * The smallest and largest `byteSize` a captured `media_ref` may carry, `MODEL-2.1.20`.
   *
   * They are declarations rather than rules for the reason `minItems` is: a size is a fact about
   * a captured value, and a `validate` rule cannot read a media value's intrinsic members under
   * this contract. A captured value outside the range is a decided blocker.
   */
  readonly minBytes?: number;
  readonly maxBytes?: number;
  /**
   * The inclusive bounds a number or temporal control presents, `MODEL-2.1.16`.
   *
   * These are presentation hints copied from the declaration, not the enforcement: a declared
   * bound still compiles to its `r_<fieldId>_minimum`/`r_<fieldId>_maximum` rule, and a renderer
   * paints the range without deciding anything. A `slider` requires both, so its range input has
   * a track; every other number or temporal control reads them only to set a native `min`/`max`.
   * A `decimal` bound is canonical decimal text; an integer bound is a safe integer.
   */
  readonly minimum?: number | string;
  readonly maximum?: number | string;
  /**
   * The increment a number control steps by, `MODEL-2.1.16`. A positive number of the field's
   * own kind: a safe integer on an `integer` field, canonical positive decimal text on a
   * `decimal` field. Absent means the control's own default. Presentation only, like the bounds.
   */
  readonly step?: number | string;
  readonly annotations?: Readonly<Record<string, WireValue>>;
  /** This declaration's own policy, absent when it follows the document's. */
  readonly onHide?: OnHidePolicy;
  /**
   * The `(fieldId)` targets a `signature_capture` field's signature binds, in the order the
   * signature declares them. The compiler refuses a list that names an undeclared field,
   * the declaring field itself or an ancestor container, an array item member, or a
   * different target list or version from the `digest(...)` that verifies the signature, so
   * the artifact's declared coverage and the binding it verifies are one fact.
   */
  readonly covers?: readonly string[];
}

export interface GateItemDeclaration {
  readonly itemId: string;
  readonly expr: ExprNode;
  readonly messageKey: string;
  /** The message arguments this item binds; validated against its message. */
  readonly params?: Readonly<Record<string, ExprNode>>;
  /**
   * The parameter-free sentence this item states when an argument of `messageKey` read a
   * withheld binding, `RULES-1.1.8`. Selected into the item result's `messageKey` only on a
   * withheld argument list.
   */
  readonly withheldMessageKey?: string;
}

/**
 * What a non-hard gate does when a read-only diagnostic reaches it:
 * `defer` reports the diagnostic and lets the gate pass on this device, `warn` reports it
 * without blocking, and `block` fails the gate. A hard gate declares no policy because it
 * has no permissive setting.
 */
export type GatePolicy = 'defer' | 'warn' | 'block';

export interface RuleGate {
  readonly items: readonly GateItemDeclaration[];
  readonly hard: boolean;
  /**
   * The condition that turns the gate off, `spec/semantics/rules-v1.md` `[RULES-2.1.14]`.
   * Only a definite `FAIL` deactivates: an `UNKNOWN` or `DEFERRED` condition leaves the gate in
   * force, because a gate nobody could switch off is not one an author switched off.
   */
  readonly activeWhen?: ExprNode;
  /** Absent means `block`: silence must fail closed. */
  readonly onReadOnlyError?: GatePolicy;
}

/**
 * One reason a screen declares, `spec/semantics/rules-v1.md` `[RULES-2.1.3]`.
 *
 * The screen states the reason when `when` decides true, in declaration order. Its message is
 * bound by its own `params` block, so one reason's payload never borrows another's. An engine
 * cause is never declared here: the engine's reasons stay derived from the diagnostics it
 * recorded, so only the reasons a screen itself states are stored on the artifact.
 */
export interface ScreenReasonDeclaration {
  /** The stable problem code the reason states, an upper-case vocabulary code. */
  readonly code: string;
  readonly messageKey: string;
  readonly when: ExprNode;
  readonly params?: Readonly<Record<string, ExprNode>>;
  /**
   * The parameter-free sentence this reason states when an argument of `messageKey` read a
   * withheld binding, `RULES-1.1.8`. Selected into the reported reason's `messageKey` only on a
   * withheld argument list.
   */
  readonly withheldMessageKey?: string;
}

/**
 * The members every compiled rule carries, `spec/metaschema/schema.v1.json` `rule`. A
 * member is optional here when only some kinds may state it; the per-kind interfaces
 * below make the members a kind cannot work without required, so an illegal rule is a
 * type error where a host or the compiler builds one rather than a throw at evaluation.
 */
interface CompiledRuleBase {
  readonly ruleId: string;
  readonly scope: RuleScope;
  readonly evaluateOn: Tier;
  readonly expr: ExprNode;
  /**
   * Author-facing documentation of why the rule exists, `schema.v1.json` `rule.note`.
   *
   * Never rendered, never translated and never a message key. It travels into the compiled
   * artifact so a shipped document stays self-describing, and it is presentation to the
   * behaviour identity (`RULES-5.1.2`), so annotating a rule moves neither `behaviorHash` nor
   * `reportHash`.
   */
  readonly note?: string;
  readonly severity?: Severity;
  readonly fieldId?: string;
  readonly messageKey?: string;
  readonly params?: Readonly<Record<string, ExprNode>>;
  /**
   * The parameter-free sentence this rule states when an argument of `messageKey` read a
   * withheld binding, `RULES-1.1.8`.
   *
   * Selected into the result's `messageKey` only on a withheld argument list, so a consumer needs
   * no second fallback: the result names the sentence it can render, and `paramsWithheld` still
   * marks why the argument list is absent.
   */
  readonly withheldMessageKey?: string;
  readonly referWhen?: ExprNode;
  readonly overrideFieldId?: string;
  readonly gate?: RuleGate;
  readonly testCases?: readonly unknown[];
  /**
   * The fields a `visible` or `enabled` rule decides. Only those two kinds
   * may declare it; the list is duplicate-free and the compiler emits it in code-point
   * order so two documents that differ only in target order share one `ruleHash`.
   */
  readonly fieldIds?: readonly string[];
  /**
   * The member of the row an `item`-scope rule writes or constrains,
   * `spec/semantics/rules-v1.md` `RULES-1.1.11`. `fieldId` names the array; this names the
   * member inside one of its rows, so a per-row writer has a target the engine can address.
   * Optional on `validate`, where absent means the rule speaks about the whole row.
   */
  readonly targetFieldId?: string;
  /**
   * The alternatives this rule offers when it decides `FAIL`, `RULES-6.1.1`.
   *
   * Admitted on `kind: validate` only. They are evaluated only on `FAIL` and produce concrete
   * wire values, so the report carries data a host applies rather than source text; the engine
   * never applies one itself.
   */
  readonly suggests?: readonly CompiledSuggestion[];
}

/**
 * The fields a rule decides: the target list a `visible` or `enabled` rule
 * names, or the one field every other scoped rule is about. A rule naming several fields
 * declares `fieldIds` and is record-scoped, so the single-target spelling and the list never
 * describe one rule twice.
 */
export function ruleTargets(rule: CompiledRule): readonly string[] {
  if (rule.fieldIds !== undefined) return rule.fieldIds;
  return rule.fieldId === undefined ? [] : [rule.fieldId];
}

/** A validation rule must state the message key it raises. */
export interface ValidateRule extends CompiledRuleBase {
  readonly kind: 'validate';
  readonly messageKey: string;
}

export interface VisibleRule extends CompiledRuleBase {
  readonly kind: 'visible';
}

export interface RequiredRule extends CompiledRuleBase {
  readonly kind: 'required';
}

export interface EnabledRule extends CompiledRuleBase {
  readonly kind: 'enabled';
}

export interface ComputeRule extends CompiledRuleBase {
  readonly kind: 'compute';
}

export interface DefaultComputeRule extends CompiledRuleBase {
  readonly kind: 'defaultCompute';
}

/** A gate rule must declare the items it always reports. */
export interface GateRule extends CompiledRuleBase {
  readonly kind: 'gate';
  readonly gate: RuleGate;
}

export interface ScreenRule extends CompiledRuleBase {
  readonly kind: 'screen';
  readonly referWhen?: ExprNode;
  /** The reasons this screen itself states, in the order the report lists them. */
  readonly reasons?: readonly ScreenReasonDeclaration[];
}

/** A compiled rule, discriminated by its kind. */
export type CompiledRule =
  | ValidateRule
  | VisibleRule
  | RequiredRule
  | EnabledRule
  | ComputeRule
  | DefaultComputeRule
  | GateRule
  | ScreenRule;

/** A compiled ICU MF1 subset node, `spec/metaschema/schema.v1.json` `messageNode`. */
export interface MessageContentNode {
  readonly kind: 'content';
  readonly value: string;
}

export interface MessageArgumentNode {
  readonly kind: 'argument';
  readonly name: string;
}

export interface MessageSelectNode {
  readonly kind: 'select';
  readonly name: string;
  readonly cases: Readonly<Record<string, readonly MessageNode[]>>;
}

export interface MessagePluralNode {
  readonly kind: 'plural';
  readonly name: string;
  readonly offset: number;
  readonly cases: Readonly<Record<string, readonly MessageNode[]>>;
}

export interface MessagePoundNode {
  readonly kind: 'pound';
}

export type MessageNode =
  | MessageContentNode
  | MessageArgumentNode
  | MessageSelectNode
  | MessagePluralNode
  | MessagePoundNode;

/** The compiled message form: data-only nodes beside the source text. */
export interface CompiledMessage {
  readonly source: string;
  readonly nodes: readonly MessageNode[];
  /**
   * The locale this entry was compiled for, which is the catalogue key it is filed under.
   *
   * A renderer needs it to select the plural branches of this text, and the key it reads the
   * entry from is not always passed on; carrying it removes the chance of rendering `pt` text
   * through `pt-PT` rules. Absent only on an AST a host assembled itself.
   */
  readonly locale?: string;
}

/**
 * One locale's entry in a message catalogue: the compiled AST a runtime interprets, or
 * the authored source text before an AST exists. A runtime never parses the latter, so
 * the two states cannot be confused at the seam.
 */
export type CompiledMessageEntry = string | CompiledMessage;

/**
 * A field a rule, a report or an access projection refers to. `rowKey` is the natural
 * key's canonical wire value (a string or an integer) or the host-assigned id
 * so an integer natural key keeps its canonical form.
 */
export interface FieldRef {
  readonly fieldId: string;
  readonly rowKey?: string | number | undefined;
}

/** How a decimal is rounded when it must lose digits. */
export type RoundingMode = 'up' | 'down' | 'ceiling' | 'floor' | 'half_up' | 'half_even';

/**
 * One field's effective access in a report.
 *
 * The report states the answer per declaration, never per row: a container read carries every
 * row it holds, so an entry that withholds one row already answers the container as hidden and
 * a row key would only restate part of that answer.
 */
export interface ReportAccessEntry {
  readonly fieldId: string;
  readonly access: FieldAccess;
}

/**
 * The declarations an expression is checked against. `fields` is the record the expression
 * may read; a standalone guard compiled without a form omits it, and a record read is then
 * a compile error.
 */
export interface ExpressionDeclarations {
  readonly fields?: readonly CompiledField[];
  readonly context?: { readonly roots: readonly ContextRoot[] };
  /** The tables the expression may name; a name absent here is refused. */
  readonly datasets?: readonly DatasetDeclaration[];
  /**
   * The schema version the expression was compiled against, where it was compiled against
   * one: `context.schema_version` reads it, and a standalone guard that names
   * no version reads the root as undetermined rather than inventing one.
   */
  readonly schemaVersion?: number;
}

/**
 * A standalone compiled expression: the closed AST plus the language
 * version and the declarations it was typed against. The declarations travel with the
 * artifact so a guard evaluates exactly the schema it was compiled for, with the same
 * stored-value validation and operand typing a rule expression receives.
 */
export interface CompiledExpression {
  readonly exprVersion: 1;
  readonly expr: ExprNode;
  readonly declarations: ExpressionDeclarations;
}

/**
 * The codes a report may carry, `spec/semantics/expr-v1.md`.
 *
 * The tuple is the single source: the union and the guard are derived from it, so the
 * compiler's reused code list and the runtime guard cannot disagree about the vocabulary.
 */
export const RUNTIME_DIAGNOSTIC_CODES = [
  'UNDETERMINED',
  'ENGINE_ERROR',
  'STALE_DATA',
  'ACCESS_DENIED',
  'DEFERRED_SERVER_CHECK',
  'REQUIRED_UNKNOWN',
  'SIGNATURE_COVER_EXCLUDED',
  // A row-addressed question the array's identity cannot answer: two rows share one key, a
  // row states none, or the array's identity does not reconcile. It is its own code so a
  // duplicate is a cause a host can name, never an `ENGINE_ERROR` that says only that
  // evaluation stopped (`spec/semantics/identity-v1.md` `IDENT-2.1.9`).
  'ROW_IDENTITY',
  // A host supplied a value that contradicts the declaration it is read into. The cause is the
  // host, not the form: the rule that read it stays `UNKNOWN` rather than inventing a verdict,
  // and the host logs the diagnostic. The path, declared domain, received domain and origin
  // travel in the diagnostic's params.
  'LATE_BOUND_TYPE_MISMATCH',
  // A stored signature names a schema version the host's catalogue does not retain, so the
  // declarations that locate its covered values cannot be resolved. Its own code because the
  // repair is a missing retained artifact, not a corrupt blob or a changed record
  // (`spec/semantics/expr-v1.md` `EXPR-18.1.1`).
  'UNKNOWN_SCHEMA_VERSION',
  // A client-tier compiled artifact was passed to a server-tier evaluation. A client artifact
  // carries deferred stubs for server-tier rules, so evaluating it at the server tier would
  // credit stubs as checks that ran (`spec/semantics/expr-v1.md` `EXPR-18.1.1`).
  'CLIENT_ARTIFACT_AT_SERVER_TIER',
] as const;

export type RuntimeDiagnosticCode = (typeof RUNTIME_DIAGNOSTIC_CODES)[number];

/** A compile problem code. */
export const COMPILE_DIAGNOSTIC_CODES = [
  'EXPR_PARSE_ERROR',
  'TYPE_MISMATCH',
  'UNKNOWN_IDENTIFIER',
  'MONEY_ARITHMETIC',
  'PATTERN_UNSUPPORTED',
  'COST_BUDGET_EXCEEDED',
  'CYCLE_DETECTED',
  'DUPLICATE_WRITER',
  'TABLE_NOT_DECLARED',
  // A refusal: `rule_ok`, `no_blocking` or a step fold reads the gate fold outside the gate
  // rule that owns it, so the expression names state its evaluation context cannot supply
  // (`EXPR-15.1.7`, `EXPR-15.1.8`). Both the document door and `compileExpr` raise it.
  'RULE_REFERENCE',
  // A warning, not a refusal: the compiler accepts the expression and returns the finding
  // beside the artifact (`EXPR-7.1.6`). The code lives in the compile vocabulary so the
  // generated catalogue and a host branch on the same name.
  'DEPRECATED_BUILTIN',
  // A warning, not a refusal: an aggregate folds a list that may be empty, so the expression
  // is legal and silently decides nothing on an empty form (`EXPR-10.2.2`, `EXPR-18.1.2`).
  'UNDECIDED_AGGREGATE',
  // A warning, not a refusal: `required: true` on an array asks only that a value is present,
  // and an empty list is a value, so the declaration admits `[]` where the author meant at
  // least one entry (`MODEL-2.1.17`). The code lives in the compile vocabulary so the
  // generated catalogue and a host branch on the same name.
  'REQUIRED_ON_ARRAY',
  // A refusal: literal arithmetic overflows the integer domain, divides by a literal zero, or
  // states a `between` range whose low bound is above its high bound. The document can never
  // be right, so the compile refuses it (`EXPR-11.1.6`, `EXPR-11.1.10`, `EXPR-6.1.14`).
  'INVALID_CONSTANT_EXPRESSION',
  // A warning, not a refusal: a comparison that is always true or always false from the
  // operand's declared range, or a `matches` over a literal empty pattern
  // (`EXPR-6.1.3`, `EXPR-14.1.13`). The document compiles and decides one way on every record.
  'CONSTANT_COMPARISON',
  // A warning, not a refusal: a conjunction or disjunction whose literal bounds cannot both
  // hold, or a rule or gate item whose condition can never fire. The document compiles and
  // the condition decides nothing an author meant (`EXPR-6.1.3`).
  'UNSATISFIABLE_CONDITION',
  // A warning, not a refusal: a disjunction repeats one of its own branches, so the branch
  // states nothing the first one did not.
  'REDUNDANT_CONDITION',
  // A warning, not a refusal: a field is required but its `visibleWhen` can never hold, so the
  // requirement is addressed to a control the form never shows (`MODEL-2.1.18`).
  'REQUIRED_NEVER_VISIBLE',
] as const;

export type CompileDiagnosticCode = (typeof COMPILE_DIAGNOSTIC_CODES)[number];

/** Every diagnostic code the language defines. */
export type DiagnosticCode = RuntimeDiagnosticCode | CompileDiagnosticCode;

/**
 * A compile-time code reaching the runtime is a programmer error, so the guard separates the
 * two vocabularies instead of letting a report claim ``TYPE_MISMATCH`` at evaluation.
 */
const RUNTIME_DIAGNOSTIC_CODE_SET: ReadonlySet<string> = new Set(RUNTIME_DIAGNOSTIC_CODES);

export function isRuntimeDiagnosticCode(value: DiagnosticCode): value is RuntimeDiagnosticCode {
  return RUNTIME_DIAGNOSTIC_CODE_SET.has(value);
}

/* ------------------------------------------------------------------------------------ *
 * Supporting datasets, `spec/semantics/datasets-v1.md`.
 *
 * The table contract lives here rather than beside the store because a compiled
 * expression names the tables it reads (`ExpressionDeclarations.datasets`), the store
 * resolves them, and the evaluation report records what it resolved. One description of a
 * table keeps those three from drifting apart.
 * ------------------------------------------------------------------------------------ */

/** A table's clock binding. */
export type TableBinding = 'behavior' | 'data';

/** A table kind. */
export type TableKind = 'set' | 'lookup' | 'decision_table';

/** The hit policy a keyed table resolves with. */
export type HitPolicy = 'UNIQUE' | 'FIRST' | 'COLLECT';

/**
 * The primitives a dataset column may declare. Record and array columns
 * are invalid, so a column's domain is this narrower set rather than `Primitive`.
 */
export type ScalarPrimitive =
  'string' | 'boolean' | 'integer' | 'decimal' | 'money' | 'quantity' | 'date' | 'instant';

/**
 * The dataset scalar primitives, `spec/metaschema/dataset.v1.json` `$defs/scalarPrimitive`.
 *
 * This table is the registry every surface derives from: the type above is its key set, the
 * compiler's CSV declaration reader and set-membership guard read the tuple built from it, and
 * the installer derives a column's wire declaration from the column itself. A primitive added to
 * the metaschema and not here fails the type: `satisfies Record<ScalarPrimitive, true>` makes a
 * missing member a compile error, and the object's own literal is the only list.
 */
const DATASET_SCALAR_PRIMITIVE_TABLE = {
  string: true,
  boolean: true,
  integer: true,
  decimal: true,
  money: true,
  quantity: true,
  date: true,
  instant: true,
} as const satisfies Record<ScalarPrimitive, true>;

/** Whether untrusted text names a dataset scalar primitive. */
export function isScalarPrimitive(value: unknown): value is ScalarPrimitive {
  return typeof value === 'string' && Object.hasOwn(DATASET_SCALAR_PRIMITIVE_TABLE, value);
}

/** The dataset scalar primitives in the order a refusal lists them: the metaschema's own. */
export const DATASET_SCALAR_PRIMITIVES: readonly ScalarPrimitive[] = Object.keys(
  DATASET_SCALAR_PRIMITIVE_TABLE,
).filter(isScalarPrimitive);

/** The same registry as a membership test, for a guard that asks once per value. */
export const DATASET_SCALAR_PRIMITIVE_SET: ReadonlySet<ScalarPrimitive> = new Set(
  DATASET_SCALAR_PRIMITIVES,
);

/** A declared column and its role. */
export interface DatasetColumn {
  readonly columnId: string;
  /** A key or output member is named by `columnId`, so it follows the identifier grammar. */
  readonly primitive: ScalarPrimitive;
  readonly role: 'key' | 'output';
  /**
   * The declared unit domain of a `quantity` column, `MODEL-2.1.21`. Present on a quantity
   * column and absent otherwise; a value whose `unit` is not a member is refused rather than
   * converted. A quantity column without it admits every unit code.
   */
  readonly units?: readonly string[];
  /**
   * The declared fractional scale of a `quantity` column, `MODEL-2.1.21`. Present on a
   * quantity column and absent otherwise; it defaults to `0`, the integer quantity, because a
   * money value carries its own scale and a quantity's is the declaration's.
   */
  readonly scale?: number;
}

/**
 * The declared shape of one table, without its rows.
 *
 * A compiled expression carries these for every table it names, so `in_set`, `lookup` and
 * `decide` are checked against the table's kind, key arity and output members at compile
 * time. Rows are deliberately absent: an expression
 * artifact has no business carrying a 30k-row catalogue.
 */
export interface DatasetDeclaration {
  readonly tableId: string;
  readonly kind: TableKind;
  readonly binding: TableBinding;
  readonly hitPolicy?: HitPolicy;
  readonly columns?: readonly DatasetColumn[];
}

/**
 * One table row. A lookup row carries no outcome; a
 * decision-table row declares one. `output` is required on a `PASS` row and may be absent
 * on a row that produces no result.
 */
export interface LookupRow {
  readonly rowId: string;
  readonly key: readonly WireValue[];
  readonly outcome?: Outcome;
  readonly output?: Readonly<Record<string, WireValue>>;
}

/** A dataset document as the store consumes it, `spec/metaschema/dataset.v1.json`. */
export interface LookupTableDocument {
  readonly tableId: string;
  readonly tableVersion: number;
  readonly binding: TableBinding;
  readonly kind: TableKind;
  readonly values?: readonly WireValue[];
  readonly columns?: readonly DatasetColumn[];
  readonly rows?: readonly LookupRow[];
  readonly hitPolicy?: HitPolicy;
  /** The hard cap on rows a `COLLECT` hit may return. */
  readonly collectLimit?: number;
  readonly effectiveFrom?: string;
  /** Exclusive upper bound of a data-bound table's effective range. */
  readonly effectiveTo?: string;
}

/** Why a table could not answer. */
export type LookupMissReason =
  | 'missing_table'
  | 'missing_as_of'
  | 'out_of_range'
  /** The store serves a version other than the one the artifact pins. */
  | 'version_mismatch';

/**
 * The identity of the table version a call resolved against.
 *
 * Every resolution that reached a table carries it, so a hit and a miss are equally
 * reproduceable seven years later. `asOfDate` is present exactly when the table was
 * resolved by date. A table the store could not resolve has no identity
 * and answers `STALE` with the reason instead.
 */
export interface ResolvedTable {
  readonly tableId: string;
  readonly tableVersion: number;
  /** The restricted-JCS SHA-256 of the document that was resolved. */
  readonly tableSha256: string;
  readonly asOfDate?: string;
}

/**
 * The result of a set-membership test.
 *
 * `key` is the queried value as the canonical one-entry key vector, so a set test produces
 * the same provenance shape a keyed lookup does.
 */
export type SetResolution =
  | {
      readonly outcome: 'MEMBER' | 'ABSENT';
      readonly table: ResolvedTable;
      readonly key: readonly ScalarWireValue[];
    }
  | { readonly outcome: 'STALE'; readonly reason: LookupMissReason; readonly tableId: string };

/**
 * The result of resolving one key or one input record against one table.
 *
 * `HIT` carries the hit policy because the policy decides the result's shape: one row for
 * `UNIQUE` and `FIRST`, an ordered list for `COLLECT`. `MISS` carries it
 * for the same reason — an empty collection is an empty list, while a missed single hit is
 * a reading this device does not hold. `UNDETERMINED` is a query rows matched whose verdict
 * could not be decided; it carries the policy and the matched rows for the same reason `HIT`
 * does, so the report states the match it observed instead of claiming the query matched
 * nothing, and `UNKNOWN` beats `DEFERRED`.
 *
 * `hit`, `matchedRowId` and single-versus-collection are not stored: the report derives
 * them from `rows` through `toProvenance`, so one fact never has two spellings.
 */
export type LookupResolution =
  | {
      readonly outcome: 'HIT';
      readonly table: ResolvedTable;
      readonly key: readonly ScalarWireValue[];
      readonly hitPolicy: HitPolicy;
      readonly rows: readonly LookupRow[];
    }
  | {
      readonly outcome: 'MISS';
      readonly table: ResolvedTable;
      readonly key: readonly ScalarWireValue[];
      readonly hitPolicy: HitPolicy;
    }
  | {
      readonly outcome: 'UNDETERMINED';
      /**
       * The table that was resolved, absent when no complete query was formed. The table, key,
       * policy and matched rows are stated together: without all four there is no question to
       * reproduce, and the report records no entry.
       */
      readonly table?: ResolvedTable;
      /** The key the query was made with, absent when no complete query was formed. */
      readonly key?: readonly ScalarWireValue[];
      /** The policy whose shape the matched rows take, present with `table` and `key`. */
      readonly hitPolicy?: HitPolicy;
      /** The rows whose key matched, in source order, present with `table` and `key`. */
      readonly rows?: readonly LookupRow[];
      readonly value: 'UNKNOWN' | 'DEFERRED';
    }
  | { readonly outcome: 'STALE'; readonly reason: LookupMissReason; readonly tableId: string };

/** The resolution interface a host or a larger store backs. */
export interface LookupPort {
  /**
   * `in_set(table, v, asOf?)`. `recordDate` is the host's own record date
   * it resolves a data-bound set when the call names no `asOf` of its own,
   * and a behavior-bound set ignores it.
   */
  contains(tableId: string, value: ScalarWireValue, recordDate?: string): SetResolution;
  /** `lookup(table, keys, asOf?)`. */
  resolve(tableId: string, keys: readonly ScalarWireValue[], asOf?: string): LookupResolution;
  /** `decide(table, inputs, asOf?)`: key columns are matched by name. */
  decide(tableId: string, inputs: WireRecord, asOf?: string): LookupResolution;
  /** `decide_keys(table, keys, asOf?)`: key values in column order. */
  decideKeys(tableId: string, keys: readonly ScalarWireValue[], asOf?: string): LookupResolution;
  /**
   * The declared columns of one table this port holds, or `undefined` when it cannot answer.
   *
   * The evaluator reads an output member's primitive here, so a value a decision table returns
   * is the decimal its column declares rather than text that happens to be numeric. A port that
   * cannot answer leaves the member's domain undeclared, and an aggregate over it is undecided
   * rather than compared as text — the safe answer, never a wrong one.
   */
  columns?(tableId: string): readonly DatasetColumn[] | undefined;
}

/**
 * One entry in a report's `lookups`, `spec/semantics/datasets-v1.md`.
 *
 * A resolved entry states what was resolved against and whether it matched; a `STALE` entry
 * states the table that could not answer and why, because a table with no resolved document
 * has no version or digest to record.
 */
export type LookupProvenance = ResolvedLookupProvenance | StaleLookupProvenance;

/** One lookup or set test that reached a table and did or did not match. */
export interface ResolvedLookupProvenance extends ResolvedTable {
  /**
   * The canonical query key, one value per key-role column in declaration order, and the
   * tested value as a one-entry vector for a set.
   */
  readonly key: readonly ScalarWireValue[];
  /**
   * Whether the query matched a row; a set test matches its value. A row whose key matched
   * matched even when its verdict was undecided, so `hit` is `true` exactly when
   * `matchedRowId` is not `null`.
   */
  readonly hit: boolean;
  /**
   * The single matched row id, the ordered row ids of a `COLLECT` hit, or `null` when the
   * query matched no row. A resolution whose verdict is undetermined states the rows that
   * matched rather than reporting the query as one that matched nothing.
   */
  readonly matchedRowId: string | readonly string[] | null;
}

/** One lookup that could not resolve a table at all. */
export interface StaleLookupProvenance {
  readonly tableId: string;
  readonly reason: LookupMissReason;
}

/** A diagnostic in a report: a code, a severity, a key and raw params. */
export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly severity: Severity;
  readonly messageKey: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly fieldId?: string;
  /** The row a row-scoped diagnostic belongs to: a string or a safe integer. */
  readonly rowKey?: string | number;
  readonly ruleId?: string;
  readonly itemId?: string;
}

/** One rule's result, `spec/metaschema/report.v1.json` `ruleResult`. */
export interface RuleResult {
  readonly ruleId: string;
  readonly ruleHash: string;
  readonly kind: RuleKind;
  readonly scope: RuleScope;
  readonly severity: Severity;
  readonly evaluateOn: Tier;
  readonly status: Outcome;
  readonly messageKey?: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  /**
   * Present as `true` when at least one declared message parameter was omitted because its
   * expression read a `write_only` or otherwise withheld binding (`RULES-1.1.8`, `ACCESS-1.3.4`).
   * Absent when all parameters resolved or omission was not caused by withholding.
   */
  readonly paramsWithheld?: true;
  readonly fields?: readonly FieldRef[];
  /**
   * The row an item-scoped rule produced this result for, keyed by the
   * natural key's canonical wire value so `"1"` and `1` never name one row.
   */
  readonly rowKey?: string | number;
  readonly value?: WireValue | null;
  /**
   * The alternatives a failing `validate` rule offers, `RULES-6.1.3`.
   *
   * Present only when the rule decided `FAIL` and at least one alternative survived the access
   * filter: an alternative naming a withheld target or reading a withheld value is absent rather
   * than stubbed, because a stub is still an answer about a value the reader may not see.
   */
  readonly suggestions?: readonly EvaluatedSuggestion[];
}

/**
 * One evaluated alternative, `report.v1.json` `ruleSuggestion`.
 *
 * This is the evaluated stage of `CompiledSuggestion`. A rule's alternatives travel on its
 * result and an option's on the blocker that states the unavailable code, so one type covers
 * both owners; the values are already evaluated against the record, so a host applies data
 * rather than compiling the source text it was handed.
 */
export interface EvaluatedSuggestion {
  readonly labelKey: string;
  readonly operations: readonly SuggestedOperation[];
  /**
   * Why a host must not apply this alternative though a reader may still see it.
   *
   * `read_only` is the one reason in this cut: the target is visibly read-only, and the write
   * guard stays authoritative at apply.
   */
  readonly disabledReason?: 'read_only';
}

/** One write an alternative performs, with the value it writes, `report.v1.json` `ruleSuggestedOperation`. */
export type SuggestedOperation =
  | { readonly kind: 'value'; readonly ref: FieldRef; readonly value: WireValue }
  | { readonly kind: 'null'; readonly ref: FieldRef }
  | { readonly kind: 'remove'; readonly ref: FieldRef }
  | {
      readonly kind: 'append';
      readonly fieldId: string;
      readonly row: Readonly<Record<string, WireValue>>;
    }
  | { readonly kind: 'removeRow'; readonly fieldId: string; readonly rowKey: string | number };

/**
 * One gate item's result, `spec/semantics/rules-v1.md`. `ruleId` names the rule the item folds
 * when its expression is exactly `rule_ok(<ruleId>)`. An item that composes its own condition
 * folds no single rule and states none.
 */
export interface GateItemResult {
  readonly itemId: string;
  readonly ruleId?: string;
  readonly status: Outcome;
  readonly messageKey: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  /**
   * Present as `true` when at least one declared item parameter was omitted because its
   * expression read a `write_only` or otherwise withheld binding (`RULES-1.1.8`, `ACCESS-1.3.4`).
   */
  readonly paramsWithheld?: true;
  readonly fields?: readonly FieldRef[];
}

/**
 * One gate's result. The gate's identity is its key in `EvaluationReport.gates` — the gate
 * rule's `ruleId` — so the body never repeats it and a report cannot carry two identities that
 * disagree.
 *
 * A gate whose `activeWhen` decided false is not in force, so it states `active: false` and no
 * item verdicts: nothing the gate would have judged was read, and every item it would have reported
 * was never decided. An active gate states its items and no `active` member, so the two states
 * cannot both be read.
 */
export type GateReport =
  | {
      readonly active: false;
      /** The overrides this gate was satisfied by, in the order the host supplied them. */
      readonly overrides?: readonly GateOverride[];
    }
  | {
      readonly items: readonly GateItemResult[];
      /** The overrides this gate was satisfied by, in the order the host supplied them. */
      readonly overrides?: readonly GateOverride[];
    };

/** Every gate the artifact declares, keyed by the gate rule's `ruleId`, in code-point order. */
export type GatesReport = Readonly<Record<string, GateReport>>;

/**
 * A host's record of an approved gate override, `spec/semantics/rules-v1.md`
 * and `spec/metaschema/report.v1.json` `gateOverride`.
 *
 * Axiom never approves an override: the host does, and passes the record in. There is no
 * approval-state member, because that state is the host's own record and a constant here could
 * only be read as the engine's verdict. The three hashes are what makes an approval belong to
 * one gate decision, so `evaluateGate` refuses a record whose `inputHash`, `ruleHash` or
 * `behaviorHash` no longer matches the evaluation it would satisfy, and refuses any override of
 * a hard gate.
 */
export interface GateOverride {
  /** The `ruleId` of the gate rule the override was approved for. */
  readonly gateId: string;
  readonly actor: string;
  readonly reasonCode: string;
  /**
   * SHA-256 of the record the gate judged: the value tree, the submission projection, the
   * context, the withheld targets, the record date and every resolved table commitment
   * A change to any of them invalidates the approval.
   */
  readonly inputHash: string;
  readonly ruleHash: string;
  readonly behaviorHash: string;
}

/** The five screen outcomes. */
export type ScreenOutcome = 'SCREEN_PASS' | 'SCREEN_FAIL' | 'SCREEN_REFER' | 'UNKNOWN' | 'DEFERRED';

/**
 * A structured screen reason: a cause the record needs attention for.
 *
 * `code` is an upper-case problem code. An engine reason carries the runtime diagnostic code
 * the evaluation recorded, so it corresponds to an entry in the report's `diagnostics` — by `code`
 * alone for a cause the engine does not attribute to a rule (`STALE_DATA`, `ACCESS_DENIED`), and by
 * `code` and `ruleId` where it does. An author reason carries the code the artifact declares for
 * it. The message is rendered from `messageKey` and `params`, never spelled here, so one reason
 * reads the same in every locale.
 */
export interface ScreenReason {
  readonly code: string;
  readonly messageKey: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  /**
   * Present as `true` when at least one declared reason parameter was omitted because its
   * expression read a `write_only` or otherwise withheld binding (`RULES-1.1.8`, `ACCESS-1.3.4`).
   */
  readonly paramsWithheld?: true;
}

/**
 * One screen's result. The screen's identity is its key in `EvaluationReport.screens` — the
 * screen rule's `ruleId` — and `outcome` keeps the five states a screen decides so a report
 * distinguishes `SCREEN_REFER` from `SCREEN_FAIL` even though both fold to `FAIL` in
 * `rules[].status`.
 */
export interface ScreenReport {
  readonly outcome: ScreenOutcome;
  readonly reasons: readonly ScreenReason[];
}

/** Every screen the artifact declares, keyed by the screen rule's `ruleId`, in code-point order. */
export type ScreensReport = Readonly<Record<string, ScreenReport>>;

/** The canonical evaluation report, `spec/metaschema/report.v1.json`. */
export interface EvaluationReport {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly exprVersion: 1;
  readonly behaviorHash: string;
  readonly reportHash: string;
  /**
   * The rules fold: every block-severity rule result and diagnostic, and nothing else.
   *
   * It is deliberately not readiness. A declared `minItems`, a media constraint, a `rowsFrom`
   * count, a missing `required` value or a hidden section's blocker is not a rule result, so it
   * does not move this status; changing that would change the meaning of every sealed v1 report
   * (`EXPR-1.1.4`). Admission is `evaluateReadiness()`, or `submissionVerdict()`'s `outcome`, or
   * `evaluateSubmission().readiness`; a host decides whether to submit by one of those, never by
   * this value.
   */
  readonly status: Outcome;
  readonly accessVersion: number;
  readonly access: readonly ReportAccessEntry[];
  readonly rules: readonly RuleResult[];
  /**
   * Every declared gate, keyed by its rule's `ruleId`. Absent when the schema declares none,
   * never an empty object.
   */
  readonly gates?: GatesReport;
  /**
   * Every declared screen, keyed by its rule's `ruleId`. Absent when the schema declares none,
   * never an empty object.
   */
  readonly screens?: ScreensReport;
  /**
   * The gate a caller acts on when it names none: the designation this artifact carries, and
   * one of the gate rule ids it declares. Absent when the artifact declares no gate.
   */
  readonly primaryGateId?: string;
  /**
   * The screen a caller acts on when it names none: the designation this artifact carries, and
   * one of the screen rule ids it declares. Absent when the artifact declares no screen.
   */
  readonly primaryScreenId?: string;
  readonly diagnostics: readonly Diagnostic[];
  readonly lookups: readonly LookupProvenance[];
  /**
   * The base edition and every overlay edition the artifact was composed from, in order
   * (`[EVOL-4.1.4]`). Absent on a report produced from a single document, so an existing
   * report keeps its bytes and its `reportHash`.
   *
   * Copied from the artifact by the report assembly, and therefore covered by `reportHash`:
   * a dispute that names an artifact can read the exact configuration that produced it.
   */
  readonly composition?: CompositionReport;
}

/**
 * A report without its digest: every fact a derived form state carries.
 *
 * Sealing a report canonicalises it and hashes the result, which is the cost of *proving* a
 * decision, not of describing one. A per-keystroke derivation therefore carries the body and
 * leaves the digest to the entry point that returns a decision — `evaluate()`, an explicit
 * `sealReport(body)`, or `engine.report()`, which seals once per committed report body.
 */
export type ReportFacts = Omit<EvaluationReport, 'reportHash'>;

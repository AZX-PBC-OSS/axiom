import { CONTROLS_BY_PRIMITIVE, closedShapeErrors } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  CONTROLS,
  copyRestricted,
  isItemPrimitive,
  isRecord,
  isWireValue,
  toAccessOverlay,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  Control,
  ContextRoot,
  DurationUnit,
  FieldItem,
  FieldRef,
  GatePolicy,
  ItemPrimitive,
  OnHidePolicy,
  OptionSource,
  Primitive,
  RuleKind,
  RuleScope,
  Severity,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type {
  AuthoringAnnotations,
  AuthoringCatalogue,
  AuthoringContext,
  AuthoringDatasetReference,
  AuthoringDocument,
  AuthoringField,
  AuthoringGate,
  AuthoringGateItem,
  AuthoringLayoutNode,
  AuthoringOption,
  AuthoringRule,
  AuthoringRowKey,
  AuthoringScreenReason,
  AuthoringSuggestedRef,
  AuthoringSuggestion,
  AuthoringSuggestionOperation,
  AuthoringTestCase,
  LocalePolicyDefect,
} from './document.js';
import { localePolicyDefect } from './document.js';
import type { AuthoringRefusal } from '../store/refusals.js';
import { authoringRefusal, closedShapeRefusal } from '../store/refusals.js';

/**
 * The one door a host-loaded draft comes through.
 *
 * A stored draft, a fixture on disk and a value from another process all arrive as `unknown`.
 * This reads one into the authoring document or states why it is not one, so no caller has to
 * assert the type of a value it did not build — the failure a cast hides until a document reaches
 * a walker that assumes a member the file never stated.
 *
 * Validity is the closed metaschema's, not a second grammar: `closedShapeErrors` is the stage
 * `compile()` itself runs, so a draft this reader refuses is one the compiler refuses, at the same
 * location and in the same words. What this module adds is the narrowing — the metaschema proves
 * the shape and the walk below turns the validated tree into the declared document types. A member
 * the metaschema admits and this walk cannot read is a disagreement between the contract and its
 * reader, which is a defect here rather than an authoring mistake, so it throws rather than
 * reporting a refusal no author could act on.
 *
 * Two slots are narrower than the metaschema because they are the *authored* form of a value the
 * compiler also accepts already parsed: an `expr` may be source text or the closed AST, and a
 * catalogue entry may be source text or a compiled message AST. A draft carries the text an author
 * writes, so a document holding the parsed form is refused with the repair an author has.
 */

/** One host-loaded value, read as a draft document or refused. */
export type DocumentRead =
  | { readonly ok: true; readonly document: AuthoringDocument }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/** A host value read against the closed contract, or refused at one authored slot. */
type Read<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/**
 * A member the closed metaschema admitted and this walk cannot read.
 *
 * Not an authoring mistake — the metaschema is the gate — but the contract and the types derived
 * from it disagreeing, which no refusal an author reads could repair.
 */
function impossible(detail: string): never {
  throw new Error(`a document the closed metaschema admits carries ${detail}`);
}

/** A validated member as an object. */
function record(value: unknown, detail: string): Record<string, unknown> {
  if (!isRecord(value)) return impossible(detail);
  return value;
}

/** A required text member. */
function text(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== 'string') return impossible(`a \`${key}\` that is not text`);
  return value;
}

/** An absent-or-text member. */
function optionalText(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return impossible(`a \`${key}\` that is not text`);
  return value;
}

/** The one duration unit a declaration may state, narrowed from the metaschema's enum. */
function optionalDurationUnit(
  source: Record<string, unknown>,
  key: string,
): DurationUnit | undefined {
  const value = optionalText(source, key);
  if (value === undefined) return undefined;
  if (value === 'minutes' || value === 'hours' || value === 'seconds') return value;
  return impossible(`a \`${key}\` that is not a duration unit`);
}

/** A required whole-number member. */
function wholeNumber(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    return impossible(`a \`${key}\` that is not a safe integer`);
  }
  return value;
}

/** A required boolean member. */
function booleanMember(source: Record<string, unknown>, key: string): boolean {
  const value = source[key];
  if (typeof value !== 'boolean') return impossible(`a \`${key}\` that is not a boolean`);
  return value;
}

/** An absent-or-whole-number member. */
function optionalWholeNumber(source: Record<string, unknown>, key: string): number | undefined {
  const value = source[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    return impossible(`a \`${key}\` that is not a safe integer`);
  }
  return value;
}

/** An absent-or-boolean member. */
function optionalBoolean(source: Record<string, unknown>, key: string): boolean | undefined {
  const value = source[key];
  if (value === undefined) return undefined;
  return booleanMember(source, key);
}

/**
 * An absent value bound: a canonical JSON number, or the text a `date`/`instant` bound states.
 *
 * The metaschema's `oneOf` is the gate; the walk only has to keep the two shapes apart so a
 * `number` never becomes a string on its way through the store.
 */
function optionalBound(source: Record<string, unknown>, key: string): number | string | undefined {
  const value = source[key];
  if (value === undefined) return undefined;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  if (typeof value === 'string') return value;
  return impossible(`a \`${key}\` that is neither a safe integer nor text`);
}

/** A validated object member, or `undefined` when the document states none. */
function objectMember(
  source: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  const value = source[key];
  return value === undefined ? undefined : record(value, `a \`${key}\` that is not an object`);
}

/** The elements of a validated array member, or an empty list when it states none. */
function members(source: Record<string, unknown>, key: string): readonly unknown[] {
  const value = source[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) return impossible(`a \`${key}\` that is not an array`);
  const entries: readonly unknown[] = value;
  return entries;
}

/** The text an array member states, element by element. */
function textMembers(source: Record<string, unknown>, key: string): readonly string[] {
  return members(source, key).map((entry) =>
    typeof entry === 'string' ? entry : impossible(`a \`${key}\` entry that is not text`),
  );
}

/** One of a closed set of words, narrowed after the metaschema proved it is one of them. */
function oneOf<T extends string>(
  value: unknown,
  vocabulary: Readonly<Record<T, true>>,
  detail: string,
): T {
  if (typeof value !== 'string' || !Object.hasOwn(vocabulary, value)) return impossible(detail);
  return value as T;
}

/** An item primitive, narrowed by the runtime registry rather than a list restated here. */
function itemPrimitive(value: unknown): ItemPrimitive {
  return isItemPrimitive(value) ? value : impossible('an item primitive');
}

/** The eight rule kinds, as the set the metaschema enumerates. */
const RULE_KINDS = {
  validate: true,
  visible: true,
  required: true,
  enabled: true,
  compute: true,
  defaultCompute: true,
  gate: true,
  screen: true,
} satisfies Record<RuleKind, true>;

const RULE_SCOPES = {
  field: true,
  record: true,
  array: true,
  item: true,
} satisfies Record<RuleScope, true>;

const SEVERITIES = { block: true, warn: true, info: true } satisfies Record<Severity, true>;

const TIERS = { client: true, server: true } as const;

const ON_HIDE = { preserve: true, exclude: true } satisfies Record<OnHidePolicy, true>;

const GATE_POLICIES = { defer: true, warn: true, block: true } satisfies Record<GatePolicy, true>;

/**
 * The primitive a declaration states, read from the compiler's control matrix.
 *
 * The matrix is `Record<Primitive, …>`, so its own keys are the primitive vocabulary: one
 * authority states it, and a primitive added to the runtime union cannot be missing from the
 * matrix without failing the matrix's typecheck.
 */
function isPrimitive(value: string): value is Primitive {
  return Object.hasOwn(CONTROLS_BY_PRIMITIVE, value);
}

function requiredPrimitive(source: Record<string, unknown>): Primitive {
  const primitive = text(source, 'primitive');
  return isPrimitive(primitive) ? primitive : impossible(`a \`${primitive}\` primitive`);
}

function isControl(value: unknown): value is Control {
  return typeof value === 'string' && CONTROLS.some((control) => control === value);
}

function isWireRecord(value: unknown): value is Readonly<Record<string, WireValue>> {
  if (!isRecord(value)) return false;
  return Object.values(value).every(isWireValue);
}

/**
 * A value the metaschema checked as a canonical wire value, as the type the runtime states.
 *
 * The metaschema's `wireValue` and the runtime's guard describe one canonical JSON domain, so a
 * value the metaschema admitted and this refuses is the two representations disagreeing.
 */
function wireValue(value: unknown): WireValue {
  if (!isWireValue(value)) return impossible('a `wireValue` the runtime does not read as one');
  return value;
}

function wireRecord(value: unknown, detail: string): Readonly<Record<string, WireValue>> {
  if (!isWireRecord(value)) return impossible(detail);
  return value;
}

/** One field reference, `schema.v1.json` `fieldRef`. */
function fieldRef(value: unknown, path: string): FieldRef {
  const source = record(value, `a \`${path}\` that is not an object`);
  const rowKey = source['rowKey'];
  if (rowKey !== undefined && typeof rowKey !== 'string' && typeof rowKey !== 'number') {
    return impossible(`a \`${path}.rowKey\` that is neither text nor a whole number`);
  }
  return {
    fieldId: text(source, 'fieldId'),
    ...(rowKey === undefined ? {} : { rowKey }),
  };
}

/** The item declaration of a scalar or attachment array. */
function fieldItem(value: unknown): FieldItem {
  const source = record(value, 'an `items` that is not an object');
  const currency = optionalText(source, 'currency');
  const scale = source['scale'];
  const units = textMembers(source, 'units');
  const unit = optionalDurationUnit(source, 'unit');
  return {
    primitive: itemPrimitive(source['primitive']),
    ...(currency === undefined ? {} : { currency }),
    ...(scale === undefined ? {} : { scale: wholeNumber(source, 'scale') }),
    ...(units.length === 0 ? {} : { units }),
    ...(unit === undefined ? {} : { unit }),
  };
}

function fieldOption(value: unknown, path: string): Read<AuthoringOption> {
  const source = record(value, 'an `options` entry that is not an object');
  const code = source['code'];
  if (typeof code !== 'string' && (typeof code !== 'number' || !Number.isSafeInteger(code))) {
    return impossible('an option `code` that is neither text nor a whole number');
  }
  const availableWhenValue = source['availableWhen'];
  const availableWhen =
    availableWhenValue === undefined
      ? undefined
      : expressionSource(availableWhenValue, `${path}.availableWhen`);
  if (availableWhen !== undefined && !availableWhen.ok) return availableWhen;
  const unavailableParamsValue = source['unavailableParams'];
  const unavailableParams =
    unavailableParamsValue === undefined
      ? undefined
      : expressionParams(unavailableParamsValue, `${path}.unavailableParams`);
  if (unavailableParams !== undefined && !unavailableParams.ok) return unavailableParams;
  const suggests: AuthoringSuggestion[] = [];
  for (const [index, entry] of members(source, 'suggests').entries()) {
    const read = suggestion(entry, `${path}.suggests[${String(index)}]`);
    if (!read.ok) return read;
    suggests.push(read.value);
  }
  const deprecated = source['deprecated'];
  const unavailableMessageKey = optionalText(source, 'unavailableMessageKey');
  return {
    ok: true,
    value: {
      code,
      labelKey: text(source, 'labelKey'),
      ...(deprecated === undefined ? {} : { deprecated: booleanMember(source, 'deprecated') }),
      ...(availableWhen === undefined ? {} : { availableWhen: availableWhen.value }),
      ...(unavailableMessageKey === undefined ? {} : { unavailableMessageKey }),
      ...(unavailableParams === undefined ? {} : { unavailableParams: unavailableParams.value }),
      ...(suggests.length === 0 ? {} : { suggests }),
    },
  };
}

/** One alternative, with every expression kept in the authored source form. */
function suggestion(value: unknown, path: string): Read<AuthoringSuggestion> {
  const source = record(value, `a \`${path}\` that is not an object`);
  const operations: AuthoringSuggestionOperation[] = [];
  for (const [index, entry] of members(source, 'operations').entries()) {
    const operation = suggestionOperation(entry, `${path}.operations[${String(index)}]`);
    if (!operation.ok) return operation;
    operations.push(operation.value);
  }
  return { ok: true, value: { labelKey: text(source, 'labelKey'), operations } };
}

/** One suggestion operation, narrowed by its kind exactly as the metaschema's union states it. */
function suggestionOperation(value: unknown, path: string): Read<AuthoringSuggestionOperation> {
  const source = record(value, `a \`${path}\` that is not an object`);
  const kind = source['kind'];
  switch (kind) {
    case 'value': {
      const expression = expressionSource(source['value'], `${path}.value`);
      if (!expression.ok) return expression;
      return {
        ok: true,
        value: {
          kind,
          ref: suggestedRef(source['ref'], `${path}.ref`),
          value: expression.value,
        },
      };
    }
    case 'null':
    case 'remove':
      return { ok: true, value: { kind, ref: suggestedRef(source['ref'], `${path}.ref`) } };
    case 'append': {
      const row = expressionParams(source['row'], `${path}.row`);
      if (!row.ok) return row;
      return {
        ok: true,
        value: { kind, fieldId: text(source, 'fieldId'), row: row.value },
      };
    }
    case 'removeRow':
      return {
        ok: true,
        value: {
          kind,
          fieldId: text(source, 'fieldId'),
          rowKey: rowKeyValue(source['rowKey']),
        },
      };
    default:
      return impossible(`an operation \`${String(kind)}\` the metaschema does not enumerate`);
  }
}

/** The binding an operation writes, `schema.v1.json` `suggestedRef`. */
function suggestedRef(value: unknown, path: string): AuthoringSuggestedRef {
  const source = record(value, `a \`${path}\` that is not an object`);
  const rowKey = source['rowKey'];
  return {
    fieldId: text(source, 'fieldId'),
    ...(rowKey === undefined ? {} : { rowKey: rowKeyValue(rowKey) }),
  };
}

/** A row address the metaschema admitted: a wire key, or the reserved `current` spelling. */
function rowKeyValue(value: unknown): string | number {
  if (typeof value === 'string' && value !== '') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  return impossible('a row key that is neither text nor a whole number');
}

function optionSource(value: unknown): OptionSource {
  const source = record(value, 'an `optionSource` that is not an object');
  if (source['kind'] === 'field') return { kind: 'field', fieldId: text(source, 'fieldId') };
  const dependsOn = textMembers(source, 'dependsOn');
  return {
    kind: 'host',
    sourceId: text(source, 'sourceId'),
    ...(dependsOn.length === 0 ? {} : { dependsOn }),
  };
}

function rowKey(value: unknown): AuthoringRowKey {
  const source = record(value, 'a `rowKey` that is not an object');
  const mode = source['mode'];
  if (mode !== 'natural' && mode !== 'assigned') return impossible('a `rowKey.mode`');
  const fieldId = optionalText(source, 'fieldId');
  return fieldId === undefined ? { mode } : { mode, fieldId };
}

function annotations(value: unknown): AuthoringAnnotations {
  const source = record(value, 'an `annotations` that is not an object');
  const narrowed: [string, boolean | string][] = [];
  for (const [name, entry] of Object.entries(source)) {
    if (typeof entry !== 'boolean' && typeof entry !== 'string') {
      return impossible(`an annotation \`${name}\` that is neither a boolean nor a code`);
    }
    narrowed.push([name, entry]);
  }
  // Define own properties rather than assigning them, so a `__proto__` annotation stays data.
  return Object.fromEntries(narrowed);
}

/** One embedded case list a field declaration carries, read as the cases an artifact embeds. */
function declarationEvidence(
  source: Record<string, unknown>,
  path: string,
  member: string,
): readonly AuthoringTestCase[] {
  return members(source, member).map((entry, index) => {
    const one = testCase(entry, `${path}.${member}[${String(index)}]`);
    return one.ok ? one.value : impossible(`a \`${member}\` case the reader refuses`);
  });
}

/** One declared field at any nesting level, at the document path its evidence members sit on. */
function authoringField(value: unknown, path: string): Read<AuthoringField> {
  const source = record(value, 'a field that is not an object');
  const control = source['control'];
  const options: AuthoringOption[] = [];
  for (const [index, entry] of members(source, 'options').entries()) {
    const option = fieldOption(entry, `${path}.options[${String(index)}]`);
    if (!option.ok) return option;
    options.push(option.value);
  }
  const fields: AuthoringField[] = [];
  for (const [index, entry] of members(source, 'fields').entries()) {
    const field = authoringField(entry, `${path}.fields[${String(index)}]`);
    if (!field.ok) return field;
    fields.push(field.value);
  }
  const items = source['items'] === undefined ? undefined : fieldItem(source['items']);
  const optionSourceValue = source['optionSource'];
  const rowKeyValue = source['rowKey'];
  const annotationsValue = source['annotations'];
  const covers = textMembers(source, 'covers');
  const labelKey = optionalText(source, 'labelKey');
  const descriptionKey = optionalText(source, 'descriptionKey');
  const placeholderKey = optionalText(source, 'placeholderKey');
  const currency = optionalText(source, 'currency');
  const units = textMembers(source, 'units');
  const unit = optionalDurationUnit(source, 'unit');
  const step = optionalBound(source, 'step');
  const onHide = source['onHide'];
  const required = optionalBoolean(source, 'required');
  const requiredMessageKey = optionalText(source, 'requiredMessageKey');
  const requiredWhen = optionalText(source, 'requiredWhen');
  const visibleWhen = optionalText(source, 'visibleWhen');
  const minLength = optionalWholeNumber(source, 'minLength');
  const maxLength = optionalWholeNumber(source, 'maxLength');
  const minLengthMessageKey = optionalText(source, 'minLengthMessageKey');
  const maxLengthMessageKey = optionalText(source, 'maxLengthMessageKey');
  const minItems = optionalWholeNumber(source, 'minItems');
  const maxItems = optionalWholeNumber(source, 'maxItems');
  const maxScale = optionalWholeNumber(source, 'maxScale');
  const maxScaleMessageKey = optionalText(source, 'maxScaleMessageKey');
  const minimum = optionalBound(source, 'minimum');
  const maximum = optionalBound(source, 'maximum');
  const minimumMessageKey = optionalText(source, 'minimumMessageKey');
  const maximumMessageKey = optionalText(source, 'maximumMessageKey');
  const accept = textMembers(source, 'accept');
  const minBytes = optionalWholeNumber(source, 'minBytes');
  const maxBytes = optionalWholeNumber(source, 'maxBytes');
  // The authored slot is the Expr v1 source; the compiled artifact carries the AST beside
  // `rowsFromSource`, which a draft does not hold.
  const rowsFrom = optionalText(source, 'rowsFrom');
  const requiredTestCases = declarationEvidence(source, path, 'requiredTestCases');
  const visibleWhenTestCases = declarationEvidence(source, path, 'visibleWhenTestCases');
  const minimumTestCases = declarationEvidence(source, path, 'minimumTestCases');
  const maximumTestCases = declarationEvidence(source, path, 'maximumTestCases');
  const minLengthTestCases = declarationEvidence(source, path, 'minLengthTestCases');
  const maxLengthTestCases = declarationEvidence(source, path, 'maxLengthTestCases');
  return {
    ok: true,
    value: {
      fieldId: text(source, 'fieldId'),
      primitive: requiredPrimitive(source),
      ...(control === undefined
        ? {}
        : isControl(control)
          ? { control }
          : impossible('a control the metaschema does not enumerate')),
      ...(labelKey === undefined ? {} : { labelKey }),
      ...(descriptionKey === undefined ? {} : { descriptionKey }),
      ...(placeholderKey === undefined ? {} : { placeholderKey }),
      ...(currency === undefined ? {} : { currency }),
      ...(source['scale'] === undefined ? {} : { scale: wholeNumber(source, 'scale') }),
      ...(units.length === 0 ? {} : { units }),
      ...(unit === undefined ? {} : { unit }),
      ...(step === undefined ? {} : { step }),
      ...(options.length === 0 ? {} : { options }),
      ...(optionSourceValue === undefined ? {} : { optionSource: optionSource(optionSourceValue) }),
      ...(items === undefined ? {} : { items }),
      ...(fields.length === 0 ? {} : { fields }),
      ...(rowKeyValue === undefined ? {} : { rowKey: rowKey(rowKeyValue) }),
      ...(annotationsValue === undefined ? {} : { annotations: annotations(annotationsValue) }),
      ...(onHide === undefined ? {} : { onHide: oneOf(onHide, ON_HIDE, 'an `onHide` policy') }),
      ...(covers.length === 0 ? {} : { covers }),
      ...(required === undefined ? {} : { required }),
      ...(requiredMessageKey === undefined ? {} : { requiredMessageKey }),
      ...(requiredWhen === undefined ? {} : { requiredWhen }),
      ...(visibleWhen === undefined ? {} : { visibleWhen }),
      ...(minLength === undefined ? {} : { minLength }),
      ...(maxLength === undefined ? {} : { maxLength }),
      ...(minLengthMessageKey === undefined ? {} : { minLengthMessageKey }),
      ...(maxLengthMessageKey === undefined ? {} : { maxLengthMessageKey }),
      ...(minItems === undefined ? {} : { minItems }),
      ...(maxItems === undefined ? {} : { maxItems }),
      ...(maxScale === undefined ? {} : { maxScale }),
      ...(maxScaleMessageKey === undefined ? {} : { maxScaleMessageKey }),
      ...(minimum === undefined ? {} : { minimum }),
      ...(maximum === undefined ? {} : { maximum }),
      ...(minimumMessageKey === undefined ? {} : { minimumMessageKey }),
      ...(maximumMessageKey === undefined ? {} : { maximumMessageKey }),
      ...(accept.length === 0 ? {} : { accept }),
      ...(minBytes === undefined ? {} : { minBytes }),
      ...(maxBytes === undefined ? {} : { maxBytes }),
      ...(rowsFrom === undefined ? {} : { rowsFrom }),
      ...(requiredTestCases.length === 0 ? {} : { requiredTestCases }),
      ...(visibleWhenTestCases.length === 0 ? {} : { visibleWhenTestCases }),
      ...(minimumTestCases.length === 0 ? {} : { minimumTestCases }),
      ...(maximumTestCases.length === 0 ? {} : { maximumTestCases }),
      ...(minLengthTestCases.length === 0 ? {} : { minLengthTestCases }),
      ...(maxLengthTestCases.length === 0 ? {} : { maxLengthTestCases }),
    },
  };
}

/**
 * One expression slot, as the source text an author writes.
 *
 * The metaschema admits the compiler's parsed AST here too, because a compiled artifact uses the
 * same member. A draft is authored, so the parsed form is refused: reading it as a document would
 * produce a rule no editor can show and no printer round-trips.
 */
function expressionSource(value: unknown, path: string): Read<string> {
  if (typeof value === 'string') return { ok: true, value };
  return {
    ok: false,
    refusal: authoringRefusal(
      'INVALID_STRUCTURE',
      path,
      "this document holds the compiler's parsed expression tree; an authoring draft stores the Expr v1 source text, so write the source the tree was parsed from",
    ),
  };
}

/** One map of Expr v1 source slots, keyed by message argument or appended-row member. */
function expressionParams(value: unknown, path: string): Read<Record<string, string>> {
  const source = record(value, `a \`${path}\` that is not an object`);
  const narrowed: [string, string][] = [];
  for (const [name, entry] of Object.entries(source)) {
    const read = expressionSource(entry, `${path}.${name}`);
    if (!read.ok) return read;
    narrowed.push([name, read.value]);
  }
  return { ok: true, value: Object.fromEntries(narrowed) };
}

function testCase(value: unknown, path: string): Read<AuthoringTestCase> {
  const source = record(value, `a \`${path}\` that is not an object`);
  const context = source['context'];
  const redacted = members(source, 'redacted').map((entry) => fieldRef(entry, 'redacted'));
  const sessionWrites = members(source, 'sessionWrites').map((entry) =>
    fieldRef(entry, 'sessionWrites'),
  );
  const access = source['accessOverlay'];
  const overlay = access === undefined ? undefined : authoredOverlay(access, path);
  if (overlay !== undefined && !overlay.ok) return overlay;
  const capabilities = textMembers(source, 'capabilities');
  const recordDate = optionalText(source, 'recordDate');
  const tier = source['tier'];
  return {
    ok: true,
    value: {
      caseId: text(source, 'caseId'),
      expected: wireValue(source['expected']),
      // The metaschema requires `values` on every case: a case with no input decides nothing.
      values: wireRecord(source['values'], 'a case without a `values` object'),
      ...(context === undefined
        ? {}
        : { context: wireRecord(context, 'a case `context` that is not a value map') }),
      ...(redacted.length === 0 ? {} : { redacted }),
      ...(sessionWrites.length === 0 ? {} : { sessionWrites }),
      ...(overlay === undefined || !overlay.ok ? {} : { accessOverlay: overlay.value }),
      ...(recordDate === undefined ? {} : { recordDate }),
      ...(capabilities.length === 0 ? {} : { capabilities }),
      ...(tier === undefined ? {} : { tier: oneOf(tier, TIERS, 'a case `tier`') }),
    },
  };
}

/**
 * The access overlay a case evaluates under, read by the runtime's own overlay parser.
 *
 * `toAccessOverlay` is the one parser of that shape, so a case's overlay and a host-supplied one
 * are read by one function rather than two. It refuses by throwing, and its refusal becomes the
 * document's: the metaschema admits a few values the runtime will not decide a read from (a `-0`
 * version, say), and those are a document defect rather than a crash.
 *
 * The parser resolves an omitted `defaultAccess` to `read_only`, and the authored slot keeps the
 * omission: a draft that states no default is the fail-closed one at evaluation time, so stating
 * it here would rewrite a stored document on a load-and-save that changed nothing.
 */
function authoredOverlay(
  value: unknown,
  path: string,
): Read<NonNullable<AuthoringTestCase['accessOverlay']>> {
  try {
    const overlay: AccessOverlay = toAccessOverlay(value, `${path}.accessOverlay`);
    const stated = isRecord(value) && value['defaultAccess'] !== undefined;
    return {
      ok: true,
      value: {
        accessVersion: overlay.accessVersion,
        ...(stated ? { defaultAccess: overlay.defaultAccess } : {}),
        ...(overlay.allowMaskedRead === undefined
          ? {}
          : { allowMaskedRead: overlay.allowMaskedRead }),
        rules: overlay.rules,
      },
    };
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return {
      ok: false,
      refusal: authoringRefusal(
        'INVALID_STRUCTURE',
        cause.path === '' ? `${path}.accessOverlay` : cause.path,
        cause.message,
      ),
    };
  }
}

function gateItem(value: unknown, path: string): Read<AuthoringGateItem> {
  const source = record(value, `a \`${path}\` that is not an object`);
  const expr = expressionSource(source['expr'], `${path}.expr`);
  if (!expr.ok) return expr;
  const params = source['params'];
  const readParams = params === undefined ? undefined : expressionParams(params, `${path}.params`);
  if (readParams !== undefined && !readParams.ok) return readParams;
  return {
    ok: true,
    value: {
      itemId: text(source, 'itemId'),
      expr: expr.value,
      messageKey: text(source, 'messageKey'),
      ...(readParams === undefined ? {} : { params: readParams.value }),
    },
  };
}

function gate(value: unknown, path: string): Read<AuthoringGate> {
  const source = record(value, `a \`${path}\` that is not an object`);
  const items: AuthoringGateItem[] = [];
  for (const [index, entry] of members(source, 'items').entries()) {
    const item = gateItem(entry, `${path}.items[${String(index)}]`);
    if (!item.ok) return item;
    items.push(item.value);
  }
  const activeWhen = source['activeWhen'];
  const readActive =
    activeWhen === undefined ? undefined : expressionSource(activeWhen, `${path}.activeWhen`);
  if (readActive !== undefined && !readActive.ok) return readActive;
  const policy = source['onReadOnlyError'];
  return {
    ok: true,
    value: {
      items,
      hard: booleanMember(source, 'hard'),
      ...(readActive === undefined ? {} : { activeWhen: readActive.value }),
      ...(policy === undefined
        ? {}
        : { onReadOnlyError: oneOf(policy, GATE_POLICIES, 'a read-only gate policy') }),
    },
  };
}

function screenReason(value: unknown, path: string): Read<AuthoringScreenReason> {
  const source = record(value, `a \`${path}\` that is not an object`);
  const when = expressionSource(source['when'], `${path}.when`);
  if (!when.ok) return when;
  const params = source['params'];
  const readParams = params === undefined ? undefined : expressionParams(params, `${path}.params`);
  if (readParams !== undefined && !readParams.ok) return readParams;
  return {
    ok: true,
    value: {
      code: text(source, 'code'),
      messageKey: text(source, 'messageKey'),
      when: when.value,
      ...(readParams === undefined ? {} : { params: readParams.value }),
    },
  };
}

function authoringRule(value: unknown, path: string): Read<AuthoringRule> {
  const source = record(value, `a \`${path}\` that is not an object`);
  const expr = expressionSource(source['expr'], `${path}.expr`);
  if (!expr.ok) return expr;
  const referWhen = source['referWhen'];
  const readRefer =
    referWhen === undefined ? undefined : expressionSource(referWhen, `${path}.referWhen`);
  if (readRefer !== undefined && !readRefer.ok) return readRefer;
  const params = source['params'];
  const readParams = params === undefined ? undefined : expressionParams(params, `${path}.params`);
  if (readParams !== undefined && !readParams.ok) return readParams;
  const gateValue = source['gate'];
  const readGate = gateValue === undefined ? undefined : gate(gateValue, `${path}.gate`);
  if (readGate !== undefined && !readGate.ok) return readGate;
  const reasons: AuthoringScreenReason[] = [];
  for (const [index, entry] of members(source, 'reasons').entries()) {
    const reason = screenReason(entry, `${path}.reasons[${String(index)}]`);
    if (!reason.ok) return reason;
    reasons.push(reason.value);
  }
  const cases: AuthoringTestCase[] = [];
  for (const [index, entry] of members(source, 'testCases').entries()) {
    const one = testCase(entry, `${path}.testCases[${String(index)}]`);
    if (!one.ok) return one;
    cases.push(one.value);
  }
  const fieldIds = textMembers(source, 'fieldIds');
  const severity = source['severity'];
  const note = optionalText(source, 'note');
  const fieldId = optionalText(source, 'fieldId');
  const targetFieldId = optionalText(source, 'targetFieldId');
  const messageKey = optionalText(source, 'messageKey');
  const overrideFieldId = optionalText(source, 'overrideFieldId');
  const suggests: AuthoringSuggestion[] = [];
  for (const [index, entry] of members(source, 'suggests').entries()) {
    const read = suggestion(entry, `${path}.suggests[${String(index)}]`);
    if (!read.ok) return read;
    suggests.push(read.value);
  }
  return {
    ok: true,
    value: {
      ruleId: text(source, 'ruleId'),
      kind: oneOf(source['kind'], RULE_KINDS, 'a rule kind'),
      scope: oneOf(source['scope'], RULE_SCOPES, 'a rule scope'),
      evaluateOn: oneOf(source['evaluateOn'], TIERS, 'a rule tier'),
      expr: expr.value,
      ...(note === undefined ? {} : { note }),
      ...(severity === undefined
        ? {}
        : { severity: oneOf(severity, SEVERITIES, 'a rule severity') }),
      ...(fieldId === undefined ? {} : { fieldId }),
      ...(fieldIds.length === 0 ? {} : { fieldIds }),
      ...(targetFieldId === undefined ? {} : { targetFieldId }),
      ...(messageKey === undefined ? {} : { messageKey }),
      ...(readParams === undefined ? {} : { params: readParams.value }),
      ...(readRefer === undefined ? {} : { referWhen: readRefer.value }),
      ...(reasons.length === 0 ? {} : { reasons }),
      ...(overrideFieldId === undefined ? {} : { overrideFieldId }),
      ...(readGate === undefined ? {} : { gate: readGate.value }),
      ...(suggests.length === 0 ? {} : { suggests }),
      ...(cases.length === 0 ? {} : { testCases: cases }),
    },
  };
}

function contextRoot(value: unknown): ContextRoot {
  const source = record(value, 'a context root that is not an object');
  const nullability = source['nullability'];
  const items = source['items'] === undefined ? undefined : fieldItem(source['items']);
  return {
    path: text(source, 'path'),
    primitive: requiredPrimitive(source),
    ...(nullability === undefined
      ? {}
      : {
          nullability: oneOf(
            nullability,
            { required: true, optional: true },
            'a context root nullability',
          ),
        }),
    ...(items === undefined ? {} : { items }),
  };
}

function datasetReference(value: unknown): AuthoringDatasetReference {
  const source = record(value, 'a dataset reference that is not an object');
  return {
    tableId: text(source, 'tableId'),
    tableVersion: wholeNumber(source, 'tableVersion'),
  };
}

/**
 * The catalogue as authored text.
 *
 * The metaschema admits a compiled message AST in an entry too; a draft states the ICU source an
 * author writes, so a document carrying the compiled form is refused with that repair.
 */
function catalogue(value: unknown): Read<AuthoringCatalogue> {
  const source = record(value, 'a `messages` that is not an object');
  const narrowed: [string, Readonly<Record<string, string>>][] = [];
  for (const [key, entry] of Object.entries(source)) {
    const entryRecord = record(entry, `a message entry \`${key}\` that is not an object`);
    const texts: [string, string][] = [];
    for (const [locale, message] of Object.entries(entryRecord)) {
      if (typeof message !== 'string') {
        return {
          ok: false,
          refusal: authoringRefusal(
            'INVALID_STRUCTURE',
            `$.messages[${JSON.stringify(key)}][${JSON.stringify(locale)}]`,
            `this document holds the compiler's compiled form of message \`${key}\`; an authoring draft stores the ICU MessageFormat source text, so write the source it was compiled from`,
          ),
        };
      }
      texts.push([locale, message]);
    }
    narrowed.push([key, Object.fromEntries(texts)]);
  }
  return { ok: true, value: Object.fromEntries(narrowed) };
}

/** One summary readout, with its value kept in the authored source form. */
function layoutReadout(value: unknown, path: string): Read<AuthoringLayoutNode> {
  const source = record(value, `a \`${path}\` that is not an object`);
  const readValue = expressionSource(source['value'], `${path}.value`);
  if (!readValue.ok) return readValue;
  return { ok: true, value: { ...source, value: readValue.value } };
}

/** One layout node, with every expression slot kept in the authored source form. */
function layoutNode(value: unknown, path: string): Read<AuthoringLayoutNode> {
  const source = record(value, 'a layout node that is not an object');
  const visibleWhen = source['visibleWhen'];
  const readVisible =
    visibleWhen === undefined ? undefined : expressionSource(visibleWhen, `${path}.visibleWhen`);
  if (readVisible !== undefined && !readVisible.ok) return readVisible;
  const params = source['params'];
  const readParams = params === undefined ? undefined : expressionParams(params, `${path}.params`);
  if (readParams !== undefined && !readParams.ok) return readParams;
  const readouts: AuthoringLayoutNode[] = [];
  for (const [index, entry] of members(source, 'readouts').entries()) {
    const readout = layoutReadout(entry, `${path}.readouts[${String(index)}]`);
    if (!readout.ok) return readout;
    readouts.push(readout.value);
  }
  const children: AuthoringLayoutNode[] = [];
  for (const [index, entry] of members(source, 'children').entries()) {
    const child = layoutNode(entry, `${path}.children[${String(index)}]`);
    if (!child.ok) return child;
    children.push(child.value);
  }
  return {
    ok: true,
    value: {
      ...source,
      ...(readVisible === undefined ? {} : { visibleWhen: readVisible.value }),
      ...(readParams === undefined ? {} : { params: readParams.value }),
      ...(source['readouts'] === undefined ? {} : { readouts }),
      ...(source['children'] === undefined ? {} : { children }),
    },
  };
}

/** The layout as the author wrote it; the ten-node grammar is the compiler's walk to judge. */
function layout(source: Record<string, unknown>): Read<readonly AuthoringLayoutNode[]> {
  const nodes: AuthoringLayoutNode[] = [];
  for (const [index, entry] of members(source, 'layout').entries()) {
    const node = layoutNode(entry, `$.layout[${String(index)}]`);
    if (!node.ok) return node;
    nodes.push(node.value);
  }
  return { ok: true, value: nodes };
}

/**
 * Narrows one document the closed metaschema admitted.
 *
 * Members the metaschema makes optional but the store holds unconditionally are stated empty
 * here: an absent `layout` and an absent `messages` are the same document as an empty list and an
 * empty catalogue, and the store's type states them once.
 */
function narrowDocument(source: Record<string, unknown>): DocumentRead {
  const messages = catalogue(source['messages'] ?? {});
  if (!messages.ok) return messages;
  const rules: AuthoringRule[] = [];
  for (const [index, entry] of members(source, 'rules').entries()) {
    const rule = authoringRule(entry, `$.rules[${String(index)}]`);
    if (!rule.ok) return rule;
    rules.push(rule.value);
  }
  const readLayout = layout(source);
  if (!readLayout.ok) return readLayout;
  const context = objectMember(source, 'context');
  const contextValue: AuthoringContext | undefined =
    context === undefined ? undefined : { roots: members(context, 'roots').map(contextRoot) };
  const locales = textMembers(source, 'locales');
  const datasets = members(source, 'datasets').map(datasetReference);
  const titleKey = optionalText(source, 'titleKey');
  const primaryGateId = optionalText(source, 'primaryGateId');
  const primaryScreenId = optionalText(source, 'primaryScreenId');
  const defaultLocale = optionalText(source, 'defaultLocale');
  const onHide = source['onHide'];
  const fields: AuthoringField[] = [];
  for (const [index, entry] of members(source, 'fields').entries()) {
    const field = authoringField(entry, `$.fields[${String(index)}]`);
    if (!field.ok) return field;
    fields.push(field.value);
  }
  return {
    ok: true,
    document: {
      schemaId: text(source, 'schemaId'),
      schemaVersion: wholeNumber(source, 'schemaVersion'),
      exprVersion: 1,
      ...(titleKey === undefined ? {} : { titleKey }),
      ...(contextValue === undefined ? {} : { context: contextValue }),
      fields,
      layout: readLayout.value,
      ...(rules.length === 0 ? {} : { rules }),
      ...(primaryGateId === undefined ? {} : { primaryGateId }),
      ...(primaryScreenId === undefined ? {} : { primaryScreenId }),
      messages: messages.value,
      ...(locales.length === 0 ? {} : { locales }),
      ...(defaultLocale === undefined ? {} : { defaultLocale }),
      ...(datasets.length === 0 ? {} : { datasets }),
      ...(onHide === undefined ? {} : { onHide: oneOf(onHide, ON_HIDE, 'an `onHide` policy') }),
    },
  };
}

/**
 * Reads a host-loaded value as a draft document, or explains why it is not one.
 *
 * The runtime's restricted-profile reader first copies the host value onto a plain tree without
 * invoking its accessors, refusing what canonical JSON cannot carry (negative zero, an accessor, a
 * cycle or excessive nesting). The closed metaschema then answers over that data, so its refusal is
 * the compiler's own — the failing keyword, the document path and the detail an author repairs.
 * Only that plain tree reaches the narrowing, so a caller holds a document of the declared type
 * rather than a checked `unknown`, which is what keeps every later authoring entry free of casts.
 *
 * One closed-shape reason is admitted rather than refused: the document-level `fields` `minItems`.
 * `createEmptySchema` starts a draft with no declarations — that is the state the store opens on,
 * and its first diagnostics already say it is not a compilable schema — so a draft a host saved
 * before adding its first field has to load back as the document it was saved from. Every other
 * reason, including an empty member list on a record, stays the metaschema's.
 */
export function readDocument(value: unknown): DocumentRead {
  let canonical: unknown;
  try {
    canonical = copyRestricted(value);
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return {
      ok: false,
      refusal: authoringRefusal(
        'INVALID_STRUCTURE',
        cause.path === '' ? '$' : cause.path,
        cause.message,
      ),
    };
  }
  const closed = closedShapeErrors(canonical);
  const first = closed.find((diagnostic) => !isEmptyFieldList(diagnostic));
  if (first !== undefined) return { ok: false, refusal: closedShapeRefusal(first) };
  const source = record(canonical, 'a document that is not an object');
  const locale = storedLocaleDefect(source);
  if (locale !== undefined) {
    return {
      ok: false,
      refusal: authoringRefusal('INVALID_STRUCTURE', locale.path, locale.detail),
    };
  }
  return narrowDocument(source);
}

/**
 * Whether a closed-shape reason is the one a draft's starting state earns.
 *
 * The document's own `fields` list is `minItems: 1` in the metaschema because a compilable schema
 * declares a declaration. An authoring draft is not that artifact yet: `createEmptySchema` returns
 * the same empty list and `createAuthoringStore` reports it as `SCHEMA_INVALID` until the first
 * command adds a field. Only a `field` node's own `fields` keeps the metaschema's bound.
 */
function isEmptyFieldList(diagnostic: SchemaDiagnostic): boolean {
  return diagnostic.keyword === 'minItems' && diagnostic.path === '$.fields';
}

/**
 * The locale policy a stored document states and authoring does not, or `undefined` when it does.
 *
 * The metaschema checks the tags' shape and `uniqueItems`, and it requires `locales` and
 * `defaultLocale` as a pair, but it cannot spell "canonical" or "the default is in the set" in
 * JSON Schema. Those clauses are `localePolicyDefect`, the same one `createEmptySchema` starts a
 * document under, so a document the constructor would have refused cannot enter the store.
 */
function storedLocaleDefect(source: Record<string, unknown>): LocalePolicyDefect | undefined {
  const defaultLocale = source['defaultLocale'];
  const locales = source['locales'];
  if (defaultLocale === undefined || locales === undefined) return undefined;
  if (typeof defaultLocale !== 'string') {
    return impossible('a `defaultLocale` that is not text');
  }
  if (!Array.isArray(locales)) return impossible('a `locales` that is not an array');
  const declared: string[] = [];
  for (const entry of locales) {
    if (typeof entry !== 'string') return impossible('a `locales` entry that is not text');
    declared.push(entry);
  }
  return localePolicyDefect(defaultLocale, declared);
}

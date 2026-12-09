import {
  CONTROLS,
  canonicalMediaAcceptEntry,
  isDurationUnit,
  isItemPrimitive,
  isRecord,
  toContextRootKey,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  ContextRoot,
  Control,
  DurationUnit,
  FieldItem,
  FieldOption,
  OnHidePolicy,
  OptionSource,
  Primitive,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { exprNodeOf } from '../expr/boundary.js';
import { CONTROLS_BY_PRIMITIVE } from './controls.js';

/** The members every document walk reads, narrowed from the validated tree. */
export function listAt(record: Record<string, unknown>, key: string): readonly unknown[] {
  const value = record[key];
  if (!Array.isArray(value)) return [];
  const list: readonly unknown[] = value;
  return list;
}

export function textAt(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

/** Whether `value` is a safe integer, so a declared `scale` narrows without a cast. */
function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/**
 * The `(currency, scale)` a money field or money item declares, `MODEL-2.1.15`.
 *
 * The metaschema requires the pair together on a `money` primitive, so a half declaration or a
 * wrong-typed member cannot arrive from a validated document; reaching here with either is the
 * compiler's defect rather than the author's, and throws instead of shipping a partial domain
 * the renderer would then have to guess at.
 */
function documentMoneyDomain(
  record: Record<string, unknown>,
): { readonly currency: string; readonly scale: number } | undefined {
  const currency = record['currency'];
  const scale = record['scale'];
  if (currency === undefined && scale === undefined) return undefined;
  if (typeof currency !== 'string' || !isSafeInteger(scale)) {
    return impossible('a money domain that is not a (currency, scale) pair');
  }
  return { currency, scale };
}

/**
 * The `(units, scale)` a quantity field or item declares, `MODEL-2.1.21`.
 *
 * `units` is mandatory on a quantity declaration, so a missing or malformed list is the
 * compiler's defect. `scale` defaults to `0`: the integer quantity the owner asked for, with
 * `2` the decimal measurement. The metaschema admits `0..6`, the same bound as money.
 */
function documentQuantityDomain(
  record: Record<string, unknown>,
): { readonly units: readonly string[]; readonly scale?: number } | undefined {
  const units = record['units'];
  if (units === undefined) return undefined;
  if (!Array.isArray(units) || units.length === 0) {
    return impossible('a quantity domain with no units');
  }
  const codes = units.map((unit) =>
    typeof unit === 'string' ? unit : impossible('a unit code that is not text'),
  );
  const scale = record['scale'];
  if (scale !== undefined && !isSafeInteger(scale)) {
    return impossible('a quantity scale that is not a safe integer');
  }
  return { units: codes, ...(scale === undefined ? {} : { scale }) };
}

/**
 * The unit a `duration` declaration states, `MODEL-2.1.24`.
 *
 * Absent means `minutes`. The metaschema admits only the three unit names, so any other value is
 * the compiler's defect rather than an author's.
 */
function documentDurationUnit(record: Record<string, unknown>): DurationUnit | undefined {
  const unit = record['unit'];
  if (unit === undefined) return undefined;
  return isDurationUnit(unit) ? unit : impossible('a duration unit the metaschema does not name');
}

/** The primitives whose declared bounds travel to the renderer as presentation hints. */ const PRESENTATION_BOUNDED: ReadonlySet<string> =
  new Set(['integer', 'decimal', 'date', 'instant', 'time']);

/**
 * The bounds and step a field declaration copies onto the compiled field, `MODEL-2.1.16`.
 *
 * They are hints, never the decision: the same authored `minimum` also compiles to
 * `r_<fieldId>_minimum`, and `behaviorHash` excludes these members (`eval/rule/behaviour.ts`).
 * A bound is a safe integer on an integer field and canonical text on every other bounded
 * primitive; `step` belongs to `integer`/`decimal` only. The metaschema has already admitted the
 * values, so one this walk cannot read is the compiler's defect rather than the author's.
 */
function documentPresentationHints(
  field: Record<string, unknown>,
  primitive: string,
): {
  readonly minimum?: number | string;
  readonly maximum?: number | string;
  readonly step?: number | string;
} {
  const hints: { minimum?: number | string; maximum?: number | string; step?: number | string } =
    {};
  if (PRESENTATION_BOUNDED.has(primitive)) {
    for (const member of ['minimum', 'maximum'] as const) {
      const value = field[member];
      if (value === undefined) continue;
      if (typeof value === 'number' && isSafeInteger(value)) hints[member] = value;
      else if (typeof value === 'string') hints[member] = value;
      else impossible(`a \`${member}\` that is neither a safe integer nor text`);
    }
  }
  if (primitive === 'integer' || primitive === 'decimal') {
    const step = field['step'];
    if (step !== undefined) {
      if (typeof step === 'number' && isSafeInteger(step)) hints.step = step;
      else if (typeof step === 'string') hints.step = step;
      else impossible('a `step` that is neither a safe integer nor text');
    }
  }
  return hints;
}

/**
 * Whether a document's spelling names a primitive.
 *
 * The compiler's control matrix is `Record<Primitive, …>`, so its own keys are the primitive
 * vocabulary: a primitive added to the runtime union cannot be missing from the matrix without
 * failing the matrix's typecheck, and this reader cannot admit a name the matrix does not.
 */
export function isPrimitiveName(value: string): value is Primitive {
  return Object.hasOwn(CONTROLS_BY_PRIMITIVE, value);
}

/** Every control hint the wire contract enumerates. */
const CONTROL_NAMES: ReadonlySet<string> = new Set(CONTROLS);

/**
 * A declared entry count, narrowed from a document whose metaschema admits an integer at
 * least zero. A value the contract admitted and this walk cannot read is the compiler's
 * defect, so it throws rather than dropping the declaration.
 */
function countAt(
  record: Record<string, unknown>,
  member: 'minItems' | 'maxItems' | 'maxScale',
): number | undefined {
  const value = record[member];
  if (value === undefined) return undefined;
  return isSafeInteger(value) && value >= 0
    ? value
    : impossible(`a \`${member}\` that is not a non-negative safe integer`);
}

/** One positive byte bound, `MODEL-2.1.20`. */
function byteBoundAt(
  record: Record<string, unknown>,
  member: 'minBytes' | 'maxBytes',
): number | undefined {
  const value = record[member];
  if (value === undefined) return undefined;
  return isSafeInteger(value) && value >= 1
    ? value
    : impossible(`a \`${member}\` that is not a positive safe integer`);
}

/**
 * The canonical `accept` list of a capture field, `MODEL-2.1.20`.
 *
 * The metaschema and the curated member pass refuse an entry the vocabulary does not admit, so
 * an entry this walk cannot canonicalise is the compiler's defect. The compiled artifact stores
 * the lower-case spelling and omits an empty list, because an empty list states no constraint.
 */
function documentAccept(value: unknown): readonly string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return impossible('an accept list that is not a list');
  const entries: readonly unknown[] = value;
  const accept = entries.map((entry) => {
    if (typeof entry !== 'string') return impossible('an accept entry that is not text');
    // A malformed or unknown entry is the curated member pass's refusal; the walk keeps the
    // lower-case spelling so the semantic stage can finish and report that refusal rather than
    // throwing before it is returned.
    return canonicalMediaAcceptEntry(entry) ?? entry.toLowerCase();
  });
  return accept.length === 0 ? undefined : accept;
}

export function isControlName(value: string): value is Control {
  return CONTROL_NAMES.has(value);
}

/**
 * A member the metaschema admitted and this walk cannot read is a compiler defect, never a
 * document problem: the closed contract is the gate that makes the value impossible, so
 * silently omitting it would ship an artifact that lost a declaration an author wrote.
 */
function impossible(detail: string): never {
  throw new Error(`the compiled document carries ${detail}`);
}

/**
 * The hiding policy an authored member spells, or `undefined` when it states none.
 *
 * The metaschema closes the vocabulary, so a value it did not admit is the compiler's defect
 * rather than a document problem, and the walk throws instead of guessing a policy.
 */
function declaredOnHide(value: unknown): OnHidePolicy | undefined {
  if (value === undefined) return undefined;
  if (value === 'preserve' || value === 'exclude') return value;
  return impossible('a hiding policy the metaschema does not enumerate');
}

/**
 * The hiding policy a declaration that states none inherits: the document's, or `preserve`.
 *
 * The runtime resolves every declaration through `member.onHide ?? document`
 * (`eval/rule/prepare.ts`, `eval/submission.ts`), and an absent document policy is `preserve`,
 * so this is the one policy a field member never has to repeat.
 */
function effectiveOnHide(value: unknown): OnHidePolicy {
  return declaredOnHide(value) ?? 'preserve';
}

/**
 * The hiding policy a compiled artifact states for the document, or `undefined` for the default.
 *
 * `preserve` is what the runtime applies when the member is absent, so a compiled artifact never
 * spells it: a document that wrote `onHide: "preserve"` and one that left the member out are one
 * policy with one spelling and one `behaviorHash`. `exclude` differs from the default and travels.
 */
export function compiledDocumentOnHide(value: unknown): 'exclude' | undefined {
  return declaredOnHide(value) === 'exclude' ? 'exclude' : undefined;
}

/** The governed annotations, whose declared members are booleans and upper-case codes. */
function documentAnnotations(value: unknown): Readonly<Record<string, WireValue>> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return impossible('annotations that are not an object');
  const narrowed: Record<string, WireValue> = {};
  for (const [name, member] of Object.entries(value)) {
    if (typeof member !== 'boolean' && typeof member !== 'string') {
      return impossible(`a governed annotation \`${name}\` that is not a boolean or a code`);
    }
    narrowed[name] = member;
  }
  return narrowed;
}

/** One declared option, as the wire contract spells it. */
function documentOption(option: unknown): FieldOption {
  if (!isRecord(option)) return impossible('an option that is not an object');
  const code = option['code'];
  const labelKey = textAt(option, 'labelKey');
  if (typeof code !== 'string' && typeof code !== 'number') {
    return impossible('an option whose code is neither text nor an integer');
  }
  if (labelKey === undefined) return impossible('an option without a label key');
  return {
    code,
    labelKey,
    ...(option['deprecated'] === true ? { deprecated: true } : {}),
  };
}

/** The item domain of a scalar array, narrowed to the six primitives `items` admits. */
export function documentItem(item: unknown): FieldItem | undefined {
  if (item === undefined) return undefined;
  if (!isRecord(item)) return impossible('an item declaration that is not an object');
  const primitive = textAt(item, 'primitive');
  if (primitive === undefined || !isItemPrimitive(primitive)) {
    return impossible('an item declaration of an unknown primitive');
  }
  const domain = primitive === 'money' ? documentMoneyDomain(item) : undefined;
  const quantity = primitive === 'quantity' ? documentQuantityDomain(item) : undefined;
  const unit = primitive === 'duration' ? documentDurationUnit(item) : undefined;
  return {
    primitive,
    ...(domain === undefined ? {} : domain),
    ...(quantity === undefined ? {} : quantity),
    ...(unit === undefined ? {} : { unit }),
  };
}

/** One array's row key, in the shape the identity rules state. */
function documentRowKey(value: unknown): {
  readonly mode: 'natural' | 'assigned';
  readonly fieldId?: string;
} {
  if (!isRecord(value)) return impossible('a row key that is not an object');
  const mode = textAt(value, 'mode');
  if (mode !== 'natural' && mode !== 'assigned') return impossible('a row key of an unknown mode');
  const fieldId = textAt(value, 'fieldId');
  return fieldId === undefined ? { mode } : { mode, fieldId };
}

/** One `optionSource`, in the discriminated shape the runtime contract states. */
function documentOptionSource(source: unknown): OptionSource | undefined {
  if (source === undefined) return undefined;
  if (!isRecord(source)) return impossible('an option source that is not an object');
  if (source['kind'] === 'host') {
    const sourceId = textAt(source, 'sourceId');
    if (sourceId === undefined) return impossible('a host option source without a sourceId');
    const dependsOn = listAt(source, 'dependsOn').map((fieldId) =>
      typeof fieldId === 'string'
        ? fieldId
        : impossible('a host option source with a non-identifier dependency'),
    );
    return dependsOn.length === 0
      ? { kind: 'host', sourceId }
      : { kind: 'host', sourceId, dependsOn };
  }
  if (source['kind'] === 'field') {
    const fieldId = textAt(source, 'fieldId');
    return fieldId === undefined
      ? impossible('a field option source without a fieldId')
      : { kind: 'field', fieldId };
  }
  return impossible('an option source of an unknown kind');
}

/** The identifiers one `covers` list states. */
function documentCovers(value: unknown): readonly string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return impossible('a coverage list that is not a list');
  const targets: readonly unknown[] = value;
  const covers = targets.map((target) =>
    typeof target === 'string' ? target : impossible('a coverage target that is not an identifier'),
  );
  return covers.length === 0 ? undefined : covers;
}

/**
 * The declaration one authored field states, narrowed from the document tree.
 *
 * `inheritedOnHide` is the policy this declaration would follow if it stated none — the
 * document's hiding policy. A member that repeats it is not a second spelling of the policy, so
 * it is left out; a member that differs is an override and travels. In particular a field's
 * `preserve` under a document `exclude` keeps its value while an absent member inherits the
 * document's exclusion, so the two are different behaviour rather than one policy spelled twice.
 *
 * The metaschema closes the shape first, so every member reached here is present in the form
 * the contract states, and a member that cannot be read is the compiler's defect rather than a
 * document problem — the walk throws instead of omitting it, because an omitted declaration
 * would ship an artifact that silently loses what the author wrote. It is the one place the
 * document's JSON becomes the artifact's `CompiledField`, which is what keeps the type checker,
 * the wire reader and the compiled artifact describing the same declaration.
 */
export function documentField(
  field: Record<string, unknown>,
  inheritedOnHide: OnHidePolicy,
): CompiledField {
  const fieldId = textAt(field, 'fieldId');
  const primitive = textAt(field, 'primitive');
  if (fieldId === undefined || primitive === undefined || !isPrimitiveName(primitive)) {
    return impossible('a field without a fieldId and primitive');
  }
  const members = listAt(field, 'fields').map((member) =>
    isRecord(member)
      ? documentField(member, inheritedOnHide)
      : impossible('a field member that is not an object'),
  );
  const control = textAt(field, 'control');
  const domain = primitive === 'money' ? documentMoneyDomain(field) : undefined;
  const quantity = primitive === 'quantity' ? documentQuantityDomain(field) : undefined;
  const unit = primitive === 'duration' ? documentDurationUnit(field) : undefined;
  const labelKey = textAt(field, 'labelKey');
  const descriptionKey = textAt(field, 'descriptionKey');
  const placeholderKey = textAt(field, 'placeholderKey');
  const onHide = declaredOnHide(field['onHide']);
  const items = documentItem(field['items']);
  const options = listAt(field, 'options').map(documentOption);
  const optionSource = documentOptionSource(field['optionSource']);
  const rowKey = field['rowKey'] === undefined ? undefined : documentRowKey(field['rowKey']);
  const minItems = countAt(field, 'minItems');
  const maxItems = countAt(field, 'maxItems');
  const maxScale = countAt(field, 'maxScale');
  const maxScaleMessageKey = textAt(field, 'maxScaleMessageKey');
  const accept = documentAccept(field['accept']);
  const minBytes = byteBoundAt(field, 'minBytes');
  const maxBytes = byteBoundAt(field, 'maxBytes');
  const hints = documentPresentationHints(field, primitive);
  const covers = documentCovers(field['covers']);
  const annotations = documentAnnotations(field['annotations']);
  const rowsFromValue = field['rowsFrom'];
  const rowsFrom =
    rowsFromValue === undefined || !isRecord(rowsFromValue)
      ? undefined
      : exprNodeOf(rowsFromValue, 'rowsFrom');
  const rowsFromSource =
    textAt(field, 'rowsFromSource') ??
    (typeof rowsFromValue === 'string' ? rowsFromValue : undefined);
  return {
    fieldId,
    primitive,
    ...(domain === undefined ? {} : domain),
    ...(quantity === undefined ? {} : quantity),
    ...(unit === undefined ? {} : { unit }),
    ...(control === undefined
      ? {}
      : isControlName(control)
        ? { control }
        : impossible('a control the metaschema does not enumerate')),
    ...(labelKey === undefined ? {} : { labelKey }),
    ...(descriptionKey === undefined ? {} : { descriptionKey }),
    ...(placeholderKey === undefined ? {} : { placeholderKey }),
    ...(options.length === 0 ? {} : { options }),
    ...(optionSource === undefined ? {} : { optionSource }),
    ...(items === undefined ? {} : { items }),
    ...(members.length === 0 ? {} : { fields: members }),
    ...(rowKey === undefined ? {} : { rowKey }),
    ...(minItems === undefined ? {} : { minItems }),
    ...(maxItems === undefined ? {} : { maxItems }),
    ...(maxScale === undefined ? {} : { maxScale }),
    ...(maxScaleMessageKey === undefined ? {} : { maxScaleMessageKey }),
    ...(accept === undefined ? {} : { accept }),
    ...(minBytes === undefined ? {} : { minBytes }),
    ...(maxBytes === undefined ? {} : { maxBytes }),
    ...hints,
    ...(annotations === undefined ? {} : { annotations }),
    ...(onHide === undefined || onHide === inheritedOnHide ? {} : { onHide }),
    ...(covers === undefined ? {} : { covers }),
    ...(rowsFrom === undefined ? {} : { rowsFrom }),
    ...(rowsFromSource === undefined ? {} : { rowsFromSource }),
  };
}

/**
 * Every top-level declared field by `fieldId`, each carrying its own member declarations.
 *
 * Top-level is the whole list by construction: nested members travel inside their container.
 * A vector's `values` is keyed the way the engine reads it — by top-level `fieldId`, with a
 * record member supplied inside its container and an array supplied whole — so a member or an
 * item field is not a key a vector can supply: no read ever resolves it, and the value would
 * be dropped without a diagnostic. Naming one is refused rather than left to fail silently, or
 * not at all, when the vector is eventually executed. Each member is parsed against the
 * document's effective hiding policy, so a compiled declaration states a policy only where it
 * overrides the one it inherits.
 */
export function declaredFields(
  document: Record<string, unknown>,
): ReadonlyMap<string, CompiledField> {
  return declaredFieldList(document['fields'], document['onHide']);
}

/**
 * The top-level declarations of one field list, narrowed the way the artifact carries them.
 *
 * The list is taken apart from the document it came from because the compiled form of a slot
 * (`rowsFrom`, a declared option's availability) is attached to the tree between the document and
 * the artifact, and that composed tree is narrowed under the document's own hiding policy. The
 * same narrowing feeds dataset reachability and the emitted artifact, so both consumers read the
 * compiled slots the compiler attached.
 */
export function declaredFieldList(
  fields: unknown,
  onHide: unknown,
): ReadonlyMap<string, CompiledField> {
  const declared = new Map<string, CompiledField>();
  const inheritedOnHide = effectiveOnHide(onHide);
  const list: readonly unknown[] = Array.isArray(fields) ? fields : [];
  for (const record of list) {
    const field = isRecord(record)
      ? documentField(record, inheritedOnHide)
      : impossible('a field that is not an object');
    declared.set(field.fieldId, field);
  }
  return declared;
}

/**
 * One declared context root, narrowed from the document tree.
 *
 * A root whose primitive is `array` declares the same `items` shape a field does, so the
 * value a vector supplies is read against the domain the document actually pins.
 */
export function documentContextRoot(root: Record<string, unknown>): ContextRoot {
  const path = textAt(root, 'path');
  const primitive = textAt(root, 'primitive');
  if (path === undefined || primitive === undefined || !isPrimitiveName(primitive)) {
    return impossible('a context root without a path and primitive');
  }
  const nullability = textAt(root, 'nullability');
  const items = documentItem(root['items']);
  const money = primitive === 'money' ? documentMoneyDomain(root) : undefined;
  const quantity = primitive === 'quantity' ? documentQuantityDomain(root) : undefined;
  const unit = primitive === 'duration' ? documentDurationUnit(root) : undefined;
  return {
    path,
    primitive,
    ...(nullability === undefined
      ? {}
      : nullability === 'required' || nullability === 'optional'
        ? { nullability }
        : impossible('a nullability the metaschema does not enumerate')),
    ...(money === undefined ? {} : money),
    ...(quantity === undefined ? {} : quantity),
    ...(unit === undefined ? {} : { unit }),
    ...(items === undefined ? {} : { items }),
  };
}

/**
 * Every declared context root, keyed the way a test vector supplies it: the declared path
 * with its leading `context.` segment omitted, so a nested root keeps its dotted key.
 */
export function declaredContextRoots(
  document: Record<string, unknown>,
): ReadonlyMap<string, ContextRoot> {
  const declared = new Map<string, ContextRoot>();
  const context = document['context'];
  if (!isRecord(context)) return declared;
  for (const root of listAt(context, 'roots')) {
    if (!isRecord(root)) continue;
    const declaration = documentContextRoot(root);
    if (declaration !== undefined) declared.set(toContextRootKey(declaration.path), declaration);
  }
  return declared;
}

/**
 * One declared field, with where it sits in the document and what encloses it, so a check
 * that relates two declarations can resolve a `fieldId` to its own declaration and its row.
 */
export interface FieldDeclaration {
  readonly field: Record<string, unknown>;
  /** The declaration path, `$.fields[0].fields[1]`. */
  readonly path: string;
  /** Every array enclosing this declaration, outermost first. */
  readonly arrays: readonly string[];
  /** The innermost enclosing array, whose row holds this field, or `undefined` at top level. */
  readonly rowArray: string | undefined;
  /** Every declaration enclosing this one, outermost first, whether array or record. */
  readonly ancestors: readonly string[];
}

/** Every field declaration by `fieldId`, with the path and the containers it sits inside. */
export function fieldDeclarations(
  document: Record<string, unknown>,
): ReadonlyMap<string, FieldDeclaration> {
  const declared = new Map<string, FieldDeclaration>();
  const visit = (
    fields: readonly unknown[],
    path: string,
    arrays: readonly string[],
    ancestors: readonly string[],
  ): void => {
    fields.forEach((field, index) => {
      if (!isRecord(field)) return;
      const at = `${path}[${String(index)}]`;
      const fieldId = textAt(field, 'fieldId');
      const containers = fieldId === undefined ? ancestors : [...ancestors, fieldId];
      const enclosingArrays =
        fieldId === undefined || textAt(field, 'primitive') !== 'array'
          ? arrays
          : [...arrays, fieldId];
      if (fieldId !== undefined) {
        declared.set(fieldId, {
          field,
          path: at,
          arrays,
          rowArray: arrays[arrays.length - 1],
          ancestors,
        });
      }
      visit(listAt(field, 'fields'), `${at}.fields`, enclosingArrays, containers);
    });
  };
  visit(listAt(document, 'fields'), '$.fields', [], []);
  return declared;
}

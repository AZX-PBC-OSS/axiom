import type {
  ArtifactShape,
  CompiledField,
  FieldIdsOf,
  FieldShapeOf,
  FormBlocker,
  RecordOf,
  RowKeyRequirement,
  SubmissionProjectionOptions,
  TypedArtifact,
  ValueState,
  WireValueOf,
} from '@azx-pbc/axiom-runtime';
import type { FieldProps } from './field-props.js';
import type { FieldError } from './field-error.js';
import type { FormSummary } from './store/form-channel.js';
import type { FormHandle, SubmitOptions } from './form-store.js';

/**
 * The React bindings' typed surface, derived from a `defineDocument` definition.
 *
 * Nothing here adds a runtime fact. A typed binding is the same binding the untyped hook returns,
 * narrowed by the declaration the definition compiled: the field id, the row-key requirement the
 * declaration's position and primitive state, and the wire value the primitive makes knowable.
 * The untyped doors keep their existing signatures, so a host that holds a runtime artifact string
 * and names no types is unaffected.
 */

/** The arguments one binding states after the field id, decided by the field's declaration. */
type RowKeyArgs<Requirement extends RowKeyRequirement> = [Requirement] extends ['required']
  ? [rowKey: string | number]
  : [Requirement] extends ['forbidden']
    ? [rowKey?: undefined]
    : [rowKey?: string | number];

/**
 * The rest arguments a typed binding accepts.
 *
 * A row key is mandatory for a member of an array, accepted for an array container, and absent
 * for every field that holds no rows. The tuple wrapping keeps a widened requirement (a shape
 * whose field map is a string index) permissive rather than silently refusing every row key.
 */
export type FieldBindingArgs<
  Shape extends ArtifactShape,
  Id extends FieldIdsOf<Shape>,
> = RowKeyArgs<FieldShapeOf<Shape, Id>['rowKey']>;

/**
 * The declared ids that name an array container, for the hooks that read structure.
 *
 * A member of an array has no list to publish and a scalar holds no rows, so the array door
 * refuses both at compile time while the engine still judges the call. A host that holds a
 * runtime artifact and names no types reaches the same binding through the untyped door, which
 * is unchanged.
 */
export type ArrayFieldIdsOf<Shape extends ArtifactShape> = {
  [Id in FieldIdsOf<Shape>]: FieldShapeOf<Shape, Id>['primitive'] extends 'array' ? Id : never;
}[FieldIdsOf<Shape>];

/**
 * One binding's value state, narrowed to the declared field.
 *
 * The `absent` and `withheld` arms carry no value, so they are the union's own arms; only the
 * `value` arm is narrowed, to the declared wire value. A withheld value stays withheld
 * whatever the declaration states: the narrowing states a fact about the declaration, never a
 * claim on what access delivered.
 */
export type TypedValueState<Shape extends ArtifactShape, Id extends FieldIdsOf<Shape>> =
  | { readonly kind: 'value'; readonly value: WireValueOf<Shape, Id> }
  | Extract<ValueState, { readonly kind: 'absent' }>
  | Extract<ValueState, { readonly kind: 'withheld' }>;

/**
 * One binding's props, narrowed to the declared field.
 *
 * `value` and `initialValue` are the declared wire value, the authored empty `null`, or `undefined`
 * for an absent or access-withheld value. The store validates every value it accepts against the
 * declaration, so the narrowing states a fact rather than a hope; it does not claim a range, a
 * precision or a currency the primitive cannot express.
 */
export type TypedFieldProps<Shape extends ArtifactShape, Id extends FieldIdsOf<Shape>> = Omit<
  FieldProps,
  'fieldId' | 'value' | 'initialValue'
> & {
  readonly fieldId: Id;
  readonly value: WireValueOf<Shape, Id> | null | undefined;
  readonly initialValue: WireValueOf<Shape, Id> | null | undefined;
};

/**
 * A binding key of a shape's declaration: a field id, or a field id and a row key.
 *
 * The row half is a template rather than a literal union of row keys because rows are data: a
 * natural key is a value of the key member and an assigned key is host-minted, so no artifact
 * states the set at compile time.
 */
export type BindingKeyOf<Shape extends ArtifactShape> =
  | FieldIdsOf<Shape>
  | `${FieldIdsOf<Shape>}@${string}`;

/**
 * One binding a summary key names, parsed into the field and the row it addresses.
 *
 * A `field` arm names a field binding; a `row` arm names one row of an array binding, with
 * the wire-typed row key the binding was registered under. The row half stays
 * `string | number` for the same reason `BindingKeyOf` states a template: rows are data, so
 * no artifact states the set at compile time. Switch on `kind` and end with `assertNever`,
 * so a new arm fails typecheck instead of falling through.
 */
export type BindingRefOf<Shape extends ArtifactShape> =
  | { readonly kind: 'field'; readonly fieldId: FieldIdsOf<Shape> }
  | {
      readonly kind: 'row';
      readonly fieldId: FieldIdsOf<Shape>;
      readonly rowKey: string | number;
    };

/**
 * Reads a binding key back into the field and row it names, so a host can bind what a summary reports.
 *
 * `useFormState` reports keys (`firstErrorBindingKey`, `dirtyFields`) while a hook binds a
 * field id and a row key, and splitting the string by hand leaves the pieces untyped. The
 * returned reference carries the declared id, so it binds with no cast. A key that names no
 * declared field of the definition, or a row half that states no wire-typed key
 * (`string:<text>` or `number:<digits>`), is a host programming error and is refused with an
 * `Error` naming the key and the schema, because a summary the engine produced always parses.
 *
 * The row pairing is the key's own structure, not a second declaration check: whether the
 * named field holds rows is the type's job (`BindingKeyOf`, `FieldBindingArgs`) and the
 * engine's job at bind time.
 */
export function parseBindingKey<Shape extends ArtifactShape>(
  definition: TypedArtifact<Shape>,
  key: string,
): BindingRefOf<Shape> {
  const separator = key.indexOf('@');
  const fieldId = separator === -1 ? key : key.slice(0, separator);
  if (!isDeclaredFieldId(definition, fieldId)) {
    throw new Error(
      `@azx-pbc/axiom-react: binding key ${JSON.stringify(key)} names no field of schema ${definition.schemaId}`,
    );
  }
  if (separator === -1) {
    return { kind: 'field', fieldId };
  }
  const rowKey = rowKeyOfToken(key.slice(separator + 1));
  if (rowKey === undefined) {
    throw new Error(
      `@azx-pbc/axiom-react: binding key ${JSON.stringify(key)} states no wire-typed row key of schema ${definition.schemaId}`,
    );
  }
  return { kind: 'row', fieldId, rowKey };
}

/** Whether the definition declares the id, so a summary key resolves without a cast. */
function isDeclaredFieldId<Shape extends ArtifactShape>(
  definition: TypedArtifact<Shape>,
  fieldId: string,
): fieldId is FieldIdsOf<Shape> {
  return hasDeclaredFieldId(definition.fields, fieldId);
}

/** Whether the declaration list, at any nesting level, declares the id. */
function hasDeclaredFieldId(fields: readonly CompiledField[], fieldId: string): boolean {
  for (const field of fields) {
    if (field.fieldId === fieldId) {
      return true;
    }
    if (field.fields !== undefined && hasDeclaredFieldId(field.fields, fieldId)) {
      return true;
    }
  }
  return false;
}

/**
 * The row key a binding key's `@` half states, or `undefined` when it states none.
 *
 * The half carries the wire type (`string:<text>`, `number:<digits>`), which keeps the
 * integer `7` and the text `"7"` two rows. The split is at the first colon, so a text key
 * that itself carries a colon or an `@` still parses. A numeric half parses only when it is
 * the canonical spelling of a safe integer, so `007`, `-0` and out-of-range digits are
 * refused rather than coerced.
 */
function rowKeyOfToken(token: string): string | number | undefined {
  const separator = token.indexOf(':');
  if (separator === -1) {
    return undefined;
  }
  const tag = token.slice(0, separator);
  const text = token.slice(separator + 1);
  if (tag === 'string') {
    return text === '' ? undefined : text;
  }
  if (tag === 'number') {
    const value = Number(text);
    if (!Number.isSafeInteger(value) || String(value) !== text) {
      return undefined;
    }
    return value;
  }
  return undefined;
}

/**
 * The form summary, with every binding key restricted to the definition's declarations.
 *
 * The summary deliberately carries no record value: it subscribes only to facts that change its
 * verdict and counters, so a keystroke that changes a value alone does not re-render a host that
 * reads it. The record type is carried by `useForm(def).handleSubmit` and `exportSubmission`,
 * which read committed state when they are called.
 */
export interface TypedFormSummary<Shape extends ArtifactShape>
  extends Omit<
    FormSummary,
    'dirtyFields' | 'touchedFields' | 'missingRequiredFields' | 'visibleMissingRequiredFields'
  > {
  readonly dirtyFields: readonly BindingKeyOf<Shape>[];
  readonly touchedFields: readonly BindingKeyOf<Shape>[];
  readonly missingRequiredFields: readonly BindingKeyOf<Shape>[];
  readonly visibleMissingRequiredFields: readonly BindingKeyOf<Shape>[];
}

/**
 * The imperative handle, with the submit door typed by the definition.
 *
 * `handleSubmit` hands `onValid` the submission projection the runtime already builds — the
 * record the artifact declares, keyed by its top-level field ids, with a member optional where
 * the projection omits a field no input supplied. `getState` is the typed summary; every other
 * method keeps the handle's existing signature, because its ids address imperative operations
 * rather than a render binding and the runtime judges them at the call.
 */
export interface TypedFormHandle<Shape extends ArtifactShape>
  extends Omit<FormHandle, 'handleSubmit' | 'exportSubmission' | 'getState'> {
  handleSubmit(
    onValid: (values: RecordOf<Shape>) => void | Promise<void>,
    onInvalid?:
      | ((errors: readonly FieldError[], blockers: readonly FormBlocker[]) => void)
      | ((errors: readonly FieldError[], blockers: readonly FormBlocker[]) => Promise<void>),
    options?: SubmitOptions,
  ): Promise<void>;
  exportSubmission(options?: SubmissionProjectionOptions): RecordOf<Shape>;
  getState(): TypedFormSummary<Shape>;
}

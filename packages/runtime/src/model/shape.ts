import type {
  AddressValue,
  CoordinateValue,
  DecimalString,
  DurationValue,
  ItemPrimitive,
  MoneyValue,
  Primitive,
  QuantityValue,
  TimeslotValue,
  WireRecord,
  WireValue,
} from './types.js';
import type { CompiledSchema } from './schema.js';

/**
 * A document's declared shape, carried in a type rather than read from an artifact.
 *
 * `@azx-pbc/axiom-builder`'s `defineDocument` compiles an authored literal and returns the
 * artifact a host already knows how to use; these types are how that return value also remembers
 * the literal it came from. Nothing here has a runtime member: a `TypedArtifact` *is* the
 * `CompiledSchema` the compiler emitted, and the shape exists only in the type system, so the
 * untyped doors — `useField(fieldId)`, `FormProvider compiled={artifact}` — see exactly the value
 * they saw before.
 *
 * The derivation reads the document literal's own types (`fieldId`, `primitive`, `fields`,
 * `items`), which are the metaschema's vocabulary, so a second field table cannot drift from the
 * contract the compiler validates.
 */

/**
 * How a binding addresses one declared field.
 *
 * - `required`: the field is a member of an array, so its value lives once per row and a
 *   row-less binding would report an absent value forever.
 * - `optional`: the field is an array container, which binds as a container and can also bind
 *   one of its rows.
 * - `forbidden`: the field holds no rows, so a row key names nothing.
 */
export type RowKeyRequirement = 'required' | 'optional' | 'forbidden';

/**
 * The structural subset of a declared field the shape derivation reads.
 *
 * Both the authored `AuthoringField` and a compiled `CompiledField` satisfy it, and neither is
 * restated here: the derivation only needs the metaschema's own `primitive` and container
 * vocabulary plus the id.
 */
export interface DeclaredFieldLike {
  readonly fieldId: string;
  readonly primitive: Primitive;
  readonly fields?: readonly DeclaredFieldLike[] | undefined;
  readonly items?: { readonly primitive: ItemPrimitive } | undefined;
}

/** One entry of an artifact's declared field map. */
export interface DeclaredFieldShape {
  readonly primitive: Primitive;
  readonly rowKey: RowKeyRequirement;
  /**
   * The wire value one binding of this field states, before `null` and absence.
   *
   * `unknown` in the constraint rather than `WireValue`, because a record's derived members are
   * optional and an optional member is not assignable to `WireRecord`'s index signature. A
   * concrete shape supplies a concrete type here.
   */
  readonly value: unknown;
}

/** The shape a typed artifact carries: its record, its declared fields and its declared rules. */
export interface ArtifactShape {
  /** The submission record, typed from the top-level declarations. */
  readonly record: unknown;
  /** Every declared field id at every nesting level, with its binding requirement. */
  readonly fields: Readonly<Record<string, DeclaredFieldShape>>;
  /** The declared rule ids. */
  readonly rules: string;
}

declare const artifactShape: unique symbol;

/**
 * A compiled artifact that remembers the document literal it was compiled from.
 *
 * The brand is optional and has no runtime representation: `defineDocument` returns the
 * compiler's own artifact unchanged, and a host that never names a type still receives a value
 * whose only difference from `CompiledSchema` is invisible outside the type system.
 */
export interface TypedArtifact<Shape extends ArtifactShape = ArtifactShape> extends CompiledSchema {
  readonly [artifactShape]?: Shape;
}

/**
 * The shape a typed artifact carries.
 *
 * The brand is optional, so the compiler's own `CompiledSchema` — which states no brand and no
 * literal — resolves to the open `ArtifactShape`: an untyped artifact really does declare fields
 * and rules, only not their literal ids. `never` is for a type that is no artifact at all, such
 * as a primitive or a host's unrelated interface.
 */
export type ShapeOfArtifact<Artifact> = Artifact extends TypedArtifact<infer Shape> ? Shape : never;

/** The declared field ids of a shape. */
export type FieldIdsOf<Shape extends ArtifactShape> = Extract<keyof Shape['fields'], string>;

/** The declared rule ids of a shape. */
export type RuleIdsOf<Shape extends ArtifactShape> = Extract<Shape['rules'], string>;

/** The submission record of a shape, keyed by its top-level field ids. */
export type RecordOf<Shape extends ArtifactShape> = Shape['record'];

/** One field's entry in a shape. */
export type FieldShapeOf<
  Shape extends ArtifactShape,
  Id extends FieldIdsOf<Shape>,
> = Shape['fields'][Id];

/** One field's row-key requirement. */
export type RowKeyRequirementOf<
  Shape extends ArtifactShape,
  Id extends FieldIdsOf<Shape>,
> = Shape['fields'][Id]['rowKey'];

/** One field's wire value, before `null` and absence. */
export type WireValueOf<
  Shape extends ArtifactShape,
  Id extends FieldIdsOf<Shape>,
> = Shape['fields'][Id]['value'];

/** The member declarations a field holds, or none. */
type MembersOf<Field extends DeclaredFieldLike> = Field extends {
  readonly fields: infer Members extends readonly DeclaredFieldLike[];
}
  ? Members
  : readonly [];

/** Whether a field's value lives once per row of an array above it. */
type InArrayAfter<Parent extends boolean, Field extends DeclaredFieldLike> = Parent extends true
  ? true
  : Field['primitive'] extends 'array'
    ? true
    : false;

/**
 * The row-key requirement of one field.
 *
 * An array declared inside another array is `forbidden` rather than `optional`: v1 addresses no
 * row of a nested array (`FormFieldState.addressableRows` is `unsupported` for it), so a row key
 * on that container would be a runtime refusal rather than a container binding.
 */
type RowKeyOf<
  Field extends DeclaredFieldLike,
  InArray extends boolean,
> = Field['primitive'] extends 'array'
  ? InArray extends true
    ? 'forbidden'
    : 'optional'
  : InArray extends true
    ? 'required'
    : 'forbidden';

/** One field's entry, with its declared members flattened beside it. */
type EntryOf<Field extends DeclaredFieldLike, InArray extends boolean> = {
  readonly [Id in Field['fieldId']]: {
    readonly primitive: Field['primitive'];
    readonly rowKey: RowKeyOf<Field, InArray>;
    readonly value: WireValueFor<Field>;
  };
};

/**
 * Every declared field in one tree, flattened into one id-keyed map.
 *
 * A tuple is walked entry by entry so the result stays an object type. A document that reaches
 * the compiler as a non-tuple (`readonly AuthoringField[]`) falls back to a string index: the
 * field ids are not knowable then, and claiming a literal union would be a false guarantee.
 */
type FieldMapOf<
  Fields extends readonly DeclaredFieldLike[],
  InArray extends boolean,
> = number extends Fields['length']
  ? Readonly<Record<string, DeclaredFieldShape>>
  : Fields extends readonly [
        infer Head extends DeclaredFieldLike,
        ...infer Rest extends readonly DeclaredFieldLike[],
      ]
    ? EntryOf<Head, InArray> &
        FieldMapOf<MembersOf<Head>, InArrayAfter<InArray, Head>> &
        FieldMapOf<Rest, InArray>
    : {};

/** A scalar-array item's wire value, where the item declaration makes it knowable. */
type ItemWireValue<Primitive extends ItemPrimitive> = Primitive extends
  | 'string'
  | 'date'
  | 'instant'
  | 'time'
  ? string
  : Primitive extends 'boolean'
    ? boolean
    : Primitive extends 'integer'
      ? number
      : Primitive extends 'decimal'
        ? DecimalString
        : Primitive extends 'money'
          ? MoneyValue
          : Primitive extends 'quantity'
            ? QuantityValue
            : Primitive extends 'media_ref'
              ? WireRecord
              : Primitive extends 'duration'
                ? DurationValue
                : // An item primitive added to the union before this table learns it degrades to the
                  // wire union rather than to `never`, so a record member cannot become unassignable.
                  WireValue;

/**
 * An array field's wire value.
 *
 * A scalar array's element may be `null`, which the wire reader admits for every implemented
 * primitive; a record array's rows must be objects, so no `null` element is stated.
 */
type ArrayWireValue<Field extends DeclaredFieldLike> = Field extends {
  readonly items: { readonly primitive: infer ItemKind extends ItemPrimitive };
}
  ? readonly (ItemWireValue<ItemKind> | null)[]
  : Field extends { readonly fields: infer Members extends readonly DeclaredFieldLike[] }
    ? readonly RecordOfMembers<Members>[]
    : readonly WireValue[];

/**
 * One declared field's wire value.
 *
 * What each primitive states, and what it cannot:
 *
 * - `string`, `date`, `instant` and `time` are `string`: the runtime's values are canonical text,
 *   not a `Date`, and no branded type exists for a civil date, an instant or a clock time.
 * - `boolean`, `integer` are the JavaScript primitive the wire admits.
 * - `decimal` is `DecimalString`, the runtime's own brand for canonical decimal text.
 * - `money` is `MoneyValue`, whose shape is exact; the declared `currency` and `scale` are
 *   runtime members, not type literals.
 * - `quantity` is `QuantityValue`; the declared `units` and `scale` are runtime members, not type
 *   literals.
 * - `timeslot` is `TimeslotValue`; `media_ref` and `signature_ref` are `WireRecord`, because the
 *   closed member sets live in the generated metaschema registry and no interface states them.
 * - `record` and `array` recurse into the declarations the literal states.
 */
type WireValueFor<Field extends DeclaredFieldLike> = Field['primitive'] extends infer Kind extends
  Primitive
  ? Kind extends 'string' | 'date' | 'instant' | 'time'
    ? string
    : Kind extends 'boolean'
      ? boolean
      : Kind extends 'integer'
        ? number
        : Kind extends 'decimal'
          ? DecimalString
          : Kind extends 'money'
            ? MoneyValue
            : Kind extends 'quantity'
              ? QuantityValue
              : Kind extends 'duration'
                ? DurationValue
                : Kind extends 'address'
                  ? AddressValue
                  : Kind extends 'coordinate'
                    ? CoordinateValue
                    : Kind extends 'timeslot'
                      ? TimeslotValue
                      : Kind extends 'media_ref' | 'signature_ref'
                        ? WireRecord
                        : Kind extends 'record'
                          ? RecordOfMembers<MembersOf<Field>>
                          : Kind extends 'array'
                            ? ArrayWireValue<Field>
                            : // A primitive added to the union before this table learns it degrades to the
                              // wire union rather than to `never`; the contract is the floor, not a guess.
                              WireValue
  : never;

/** One top-level member of a submission record: the declared value, or the empty `null`. */
type MemberOf<Field extends DeclaredFieldLike> = WireValueFor<Field> | null;

/**
 * The record a submission carries.
 *
 * Members are optional because the projection omits a field no input supplies, and the compiler
 * emits only fields the document declares. A non-tuple field list falls back to a string index
 * over the same member type rather than inventing ids it cannot know.
 */
type RecordOfMembers<Fields extends readonly DeclaredFieldLike[]> = number extends Fields['length']
  ? Readonly<Record<string, MemberOf<Fields[number]> | undefined>>
  : Fields extends readonly [
        infer Head extends DeclaredFieldLike,
        ...infer Rest extends readonly DeclaredFieldLike[],
      ]
    ? { readonly [Id in Head['fieldId']]?: MemberOf<Head> } & RecordOfMembers<Rest>
    : {};

/**
 * The shape an authored document literal states.
 *
 * This is the one derivation: `defineDocument` reads `Doc` from its argument and returns a
 * `TypedArtifact<ShapeOfDocument<Doc>>`, so a host never writes the field ids twice.
 */
export type ShapeOfDocument<Document> = Document extends {
  readonly fields: infer Fields extends readonly DeclaredFieldLike[];
}
  ? {
      readonly record: RecordOfMembers<Fields>;
      readonly fields: FieldMapOf<Fields, false>;
      readonly rules: Document extends { readonly rules: readonly (infer Rule)[] }
        ? Rule extends { readonly ruleId: infer Id extends string }
          ? Id
          : never
        : never;
    }
  : never;

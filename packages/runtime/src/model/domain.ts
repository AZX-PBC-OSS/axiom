import type { CompiledField, FieldItem, ItemPrimitive, Primitive } from './types.js';

/**
 * The four domain members every declaration may state, with the reader's defaults applied.
 *
 * A field, an item, a context root and a record member all state the same domain: `currency`
 * and `scale` for money, `units` and `scale` for quantity, `unit` for duration. The defaults are
 * the reader's, not a caller's: a quantity's absent `scale` is `0` and a duration's absent `unit`
 * is `minutes` (`MODEL-2.1.21`, `MODEL-2.1.24`), so the static type and the wire reader cannot
 * disagree about what an omission means.
 */
export interface ValueDomainFields {
  /** The money domain, present only on a `money` declaration. */
  readonly currency?: string;
  readonly scale?: number;
  /** The quantity unit domain, present only on a `quantity` declaration. */
  readonly units?: readonly string[];
  /** The duration unit, present only on a `duration` declaration. */
  readonly unit?: string;
}

/** One element of a scalar or attachment array: an `ItemPrimitive` and its domain. */
export interface ItemValueDomain extends ValueDomainFields {
  readonly primitive: ItemPrimitive;
}

/** One declaration's value domain. */
export interface ValueDomain extends ValueDomainFields {
  readonly primitive: Primitive;
  /** The item domain of a scalar or attachment array. */
  readonly items?: ItemValueDomain;
  /** The declared members of a record, or of an array's record items. */
  readonly fields?: readonly CompiledField[];
}

/** The members any declaration states its value domain with. */
export interface ValueDomainDeclaration {
  readonly primitive: Primitive;
  readonly currency?: string | undefined;
  readonly scale?: number | undefined;
  readonly units?: readonly string[] | undefined;
  readonly unit?: string | undefined;
  readonly items?: FieldItem | undefined;
  readonly fields?: readonly CompiledField[] | undefined;
}

/**
 * The one derivation of what value a declaration admits.
 *
 * `wireDeclarationOf` builds the reader's `WireDeclaration` from this, the compiler's
 * `staticTypeOf` builds its `StaticType` from this, and a context root is read and typed through
 * the same function. One authority is what keeps a declaration the compiler types from being a
 * declaration the boundary refuses.
 */
export function valueDomainOf(declaration: ValueDomainDeclaration): ValueDomain {
  const { primitive } = declaration;
  switch (primitive) {
    case 'money':
      return {
        primitive,
        ...(declaration.currency === undefined ? {} : { currency: declaration.currency }),
        ...(declaration.scale === undefined ? {} : { scale: declaration.scale }),
      };
    case 'quantity':
      return {
        primitive,
        ...(declaration.units === undefined ? {} : { units: declaration.units }),
        scale: declaration.scale ?? 0,
      };
    case 'duration':
      return { primitive, unit: declaration.unit ?? 'minutes' };
    case 'array':
      return {
        primitive,
        ...(declaration.items === undefined ? {} : { items: itemValueDomainOf(declaration.items) }),
        ...(declaration.fields === undefined ? {} : { fields: declaration.fields }),
      };
    case 'record':
      return {
        primitive,
        ...(declaration.fields === undefined ? {} : { fields: declaration.fields }),
      };
    case 'string':
    case 'boolean':
    case 'integer':
    case 'decimal':
    case 'date':
    case 'instant':
    case 'time':
    case 'media_ref':
    case 'signature_ref':
    case 'timeslot':
    case 'address':
    case 'coordinate':
      // These primitives state nothing but their own name, so there is no domain member to
      // apply. Naming them is what makes the switch exhaustive.
      return { primitive };
    default: {
      // Every member of `Primitive` has an arm above, so a primitive added to the union narrows
      // this arm to that variant and fails typecheck here until it is handled. At run time the
      // arm is reached only by a primitive read from an artifact this build did not compile: it
      // writes no member a value could disagree with, and the refusal belongs to
      // `checkDeclaration` (`model/wire.ts`), which holds the value's path — the fact a refusal
      // has to name and this derivation does not have.
      const unsupported: never = primitive;
      return { primitive: unsupported };
    }
  }
}

/** One array element's domain. The item's own primitive is preserved, so a reader sees one. */
function itemValueDomainOf(item: FieldItem): ItemValueDomain {
  const domain: ValueDomain = valueDomainOf(item);
  return {
    primitive: item.primitive,
    ...(domain.currency === undefined ? {} : { currency: domain.currency }),
    ...(domain.scale === undefined ? {} : { scale: domain.scale }),
    ...(domain.units === undefined ? {} : { units: domain.units }),
    ...(domain.unit === undefined ? {} : { unit: domain.unit }),
  };
}

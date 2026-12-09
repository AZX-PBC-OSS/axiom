import type { CompiledField, FieldItem, Primitive, WireValue } from '@azx-pbc/axiom-runtime';
import { toMoneyValue, valueDomainOf } from '@azx-pbc/axiom-runtime';
import type { ValueDomain } from '@azx-pbc/axiom-runtime';

/**
 * Static typing of Expr v1, `spec/semantics/expr-v1.md` section 6 and the per-built-in
 * table.
 *
 * Every expression has exactly one type, resolved against the declarations it is compiled
 * for. A refusal names the offending segment with the expected and actual types, and a
 * misspelled identifier or path segment carries a bounded suggestion drawn from the
 * declarations in scope.
 */

/**
 * The money type's two parameters: `money<currency, scale>`, each slot a literal or
 * `undefined` for `unknown`.
 *
 * Money carries its currency and scale in the value, so `money` alone cannot say whether two
 * amounts may be added. A declaration (`field.currency`, `field.scale`), a money literal and
 * `money_from_minor` with literal arguments each pin one; a declaration that states neither
 * is `money<unknown, unknown>`, and the runtime decides then (`EXPR-12.1.3`).
 */
export interface MoneyDomain {
  readonly currency: string | undefined;
  readonly scale: number | undefined;
}

/** The money type of a declaration that pins nothing: `money<unknown, unknown>`. */
const UNKNOWN_MONEY: MoneyDomain = { currency: undefined, scale: undefined };

/**
 * The quantity type's parameters: `quantity<units, scale>`, `MODEL-2.1.21`.
 *
 * The unit set is the field's declared domain, so two quantity types with disjoint sets cannot
 * be added or compared: the compiler refuses the static mismatch and the runtime refuses a
 * value-stated one. `scale` is the largest number of fractional digits the declaration admits;
 * arithmetic keeps exact decimal text rather than rounding to it.
 */
export interface QuantityDomain {
  readonly units: readonly string[] | undefined;
  readonly scale: number | undefined;
  /** The declaration the domain came from, so a mixed-unit refusal can name the field. */
  readonly fieldId?: string;
}

const UNKNOWN_QUANTITY: QuantityDomain = { units: undefined, scale: undefined };

/**
 * The duration type's parameter: `duration<unit>`, `MODEL-2.1.24`.
 *
 * The unit is the field's declared unit (default `minutes`), so two durations with different
 * units cannot be added, compared or folded: the compiler refuses the static mismatch and the
 * runtime refuses a value-stated one. `undefined` is the unpinned unit, where the runtime decides.
 */
export interface DurationDomain {
  readonly unit: string | undefined;
  /** The declaration the domain came from, so a mixed-unit refusal can name the field. */
  readonly fieldId?: string;
}

const UNKNOWN_DURATION: DurationDomain = { unit: undefined };

export type StaticType =
  | {
      readonly kind: 'primitive';
      readonly primitive: Primitive | 'null';
      /** The parameters a `money` type carries; absent for every other primitive. */
      readonly money?: MoneyDomain;
      /** The parameters a `quantity` type carries; absent for every other primitive. */
      readonly quantity?: QuantityDomain;
      /** The parameter a `duration` type carries; absent for every other primitive. */
      readonly duration?: DurationDomain;
      /**
       * Whether the value may also be the empty value `null`, `EXPR-6.1.12`.
       *
       * `parse_integer` and `parse_decimal` answer `null` when the text spells nothing, so
       * their declared type is `integer | null` and `decimal | null`. `null` is not a type
       * that refuses an operation — a construct that consumes it lifts to `UNKNOWN`
       * (`EXPR-5.1.12`) — so this flag exists to state the signature, and to let `??` and
       * `if` report the type they actually produce, not to narrow what the operators accept.
       */
      readonly nullable?: true;
    }
  | { readonly kind: 'list'; readonly element: StaticType | undefined; readonly open: boolean }
  | { readonly kind: 'record'; readonly fields: readonly CompiledField[]; readonly open: boolean };

const NUMERIC: ReadonlySet<string> = new Set(['integer', 'decimal']);

export const ORDERABLE: ReadonlySet<string> = new Set([
  'integer',
  'decimal',
  'string',
  'date',
  'instant',
  'time',
  'money',
  'quantity',
  'duration',
]);

export function primitiveType(
  primitive: Primitive | 'null',
  money?: MoneyDomain,
  nullable = false,
  quantity?: QuantityDomain,
  duration?: DurationDomain,
): StaticType {
  // A money type always states both parameters; `money<unknown, unknown>` is the unpinned
  // one. A quantity type states its units and scale the same way. No other primitive carries
  // a parameter, so the members are absent there.
  if (primitive === 'money') {
    return {
      kind: 'primitive',
      primitive,
      money: money ?? UNKNOWN_MONEY,
      ...(nullable ? { nullable: true } : {}),
    };
  }
  if (primitive === 'quantity') {
    return {
      kind: 'primitive',
      primitive,
      quantity: quantity ?? UNKNOWN_QUANTITY,
      ...(nullable ? { nullable: true } : {}),
    };
  }
  if (primitive === 'duration') {
    return {
      kind: 'primitive',
      primitive,
      duration: duration ?? UNKNOWN_DURATION,
      ...(nullable ? { nullable: true } : {}),
    };
  }
  return { kind: 'primitive', primitive, ...(nullable ? { nullable: true } : {}) };
}

/** Whether the type may also be the empty value `null`. */
export function isNullable(type: StaticType): boolean {
  return type.kind === 'primitive' && type.nullable === true;
}

/**
 * The same type with its `null` arm stated or removed.
 *
 * `??` replaces `null` with its right operand (`EXPR-9.1.3`), so a coalesce is nullable
 * exactly when its last operand can itself be `null`; the helper states that without
 * rebuilding a list or record type.
 */
export function withNullability(type: StaticType, nullable: boolean): StaticType {
  if (type.kind !== 'primitive') return type;
  const { money, quantity, duration } = type;
  return primitiveType(type.primitive, money, nullable, quantity, duration);
}

/** The parameters of a money type, or `undefined` when `type` is not money. */
export function moneyDomainOf(type: StaticType): MoneyDomain | undefined {
  return type.kind === 'primitive' && type.primitive === 'money'
    ? (type.money ?? UNKNOWN_MONEY)
    : undefined;
}

/** The parameters of a quantity type, or `undefined` when `type` is not quantity. */
export function quantityDomainOf(type: StaticType): QuantityDomain | undefined {
  return type.kind === 'primitive' && type.primitive === 'quantity'
    ? (type.quantity ?? UNKNOWN_QUANTITY)
    : undefined;
}

/** The parameter of a duration type, or `undefined` when `type` is not duration. */
export function durationDomainOf(type: StaticType): DurationDomain | undefined {
  return type.kind === 'primitive' && type.primitive === 'duration'
    ? (type.duration ?? UNKNOWN_DURATION)
    : undefined;
}

/** A duration declaration's unit, from the field or item that states it. */
export function durationUnitName(domain: DurationDomain): string {
  return domain.unit ?? 'unknown';
}

/**
 * The two duration units as one type, or `undefined` when the declarations name different
 * units. An `unknown` unit unifies with anything and stays `unknown`; a proven difference means
 * no value satisfies both, so the operation is a compile error rather than a deferred one.
 */
export function unifyDuration(
  left: DurationDomain,
  right: DurationDomain,
): DurationDomain | undefined {
  const unit =
    left.unit === undefined || right.unit === undefined
      ? undefined
      : left.unit === right.unit
        ? left.unit
        : MISMATCH;
  return unit === MISMATCH ? undefined : { unit };
}

/** How a quantity spelling reads in a refusal: `sqm|lm@2`, with `unknown` for an unpinned slot. */
export function quantityName(domain: QuantityDomain): string {
  const units = domain.units === undefined ? 'unknown' : domain.units.join('|');
  return `${units}@${domain.scale === undefined ? 'unknown' : String(domain.scale)}`;
}

/**
 * The two quantity parameters as one type, or `undefined` when the two declarations share no
 * unit. An `unknown` slot unifies with anything and yields `unknown`; two disjoint unit sets
 * prove no value can satisfy both, so the operation is refused rather than deferred.
 */
export function unifyQuantity(
  left: QuantityDomain,
  right: QuantityDomain,
): QuantityDomain | undefined {
  const units =
    left.units === undefined || right.units === undefined
      ? undefined
      : left.units.filter((unit) => right.units?.includes(unit));
  if (units !== undefined && units.length === 0) return undefined;
  const scale = left.scale === right.scale ? left.scale : undefined;
  return { units, scale };
}

/** How a money spelling reads in a refusal: `AUD/2`, with `unknown` for an unpinned slot. */
export function moneySpellingName(domain: MoneyDomain): string {
  return `${domain.currency ?? 'unknown'}/${domain.scale === undefined ? 'unknown' : String(domain.scale)}`;
}

/**
 * The two money parameters as one type, or `undefined` when the two spellings cannot be one
 * value. An `unknown` slot unifies with anything and yields `unknown`: the runtime decides
 * from the value, and a real mismatch there is refused then (`EXPR-12.1.3`).
 */
/** A slot that proved two different literals; never a value a money type may hold. */
const MISMATCH = Symbol('money-mismatch');

export function unifyMoney(left: MoneyDomain, right: MoneyDomain): MoneyDomain | undefined {
  // `undefined` is the `unknown` slot and unifies with anything, yielding `unknown`.
  const currency =
    left.currency === undefined || right.currency === undefined
      ? undefined
      : left.currency === right.currency
        ? left.currency
        : MISMATCH;
  if (currency === MISMATCH) return undefined;
  const scale =
    left.scale === undefined || right.scale === undefined
      ? undefined
      : left.scale === right.scale
        ? left.scale
        : MISMATCH;
  if (scale === MISMATCH) return undefined;
  return { currency, scale };
}

/** The money spelling a money literal states, or none when the value is not one. */
export function literalMoneyDomain(value: WireValue): MoneyDomain {
  try {
    const money = toMoneyValue(value);
    return { currency: money.currency, scale: money.scale };
  } catch {
    // A malformed literal is refused by its own diagnostic before this reads it; a type
    // with no pinned spelling is the honest answer here rather than a second refusal.
    return UNKNOWN_MONEY;
  }
}

/** The units and scale a quantity literal states, or none when the value is not one. */
export function literalQuantityDomain(value: WireValue): QuantityDomain {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return UNKNOWN_QUANTITY;
  const unit = Reflect.get(value, 'unit');
  const amount = Reflect.get(value, 'value');
  if (typeof unit !== 'string' || typeof amount !== 'string') return UNKNOWN_QUANTITY;
  return { units: [unit], scale: undefined };
}

export function typeName(type: StaticType): string {
  switch (type.kind) {
    case 'primitive': {
      const money = moneyDomainOf(type);
      const quantity = quantityDomainOf(type);
      const duration = durationDomainOf(type);
      const name =
        money !== undefined
          ? `money<${money.currency ?? 'unknown'}, ${money.scale === undefined ? 'unknown' : String(money.scale)}>`
          : quantity !== undefined
            ? `quantity<${quantity.units === undefined ? 'unknown' : quantity.units.join('|')}, ${quantity.scale === undefined ? 'unknown' : String(quantity.scale)}>${quantity.fieldId === undefined ? '' : ` on field \`${quantity.fieldId}\``}`
            : duration !== undefined
              ? `duration<${duration.unit ?? 'unknown'}>${duration.fieldId === undefined ? '' : ` on field \`${duration.fieldId}\``}`
              : type.primitive;
      return type.nullable === true ? `${name} | null` : name;
    }
    case 'record':
      return 'record';
    case 'list':
      return type.element === undefined ? 'list' : `list<${typeName(type.element)}>`;
  }
}

export function isPrimitive(type: StaticType, ...primitives: readonly string[]): boolean {
  return type.kind === 'primitive' && primitives.includes(type.primitive);
}

export function isBoolean(type: StaticType): boolean {
  return isPrimitive(type, 'boolean');
}

export function isNumeric(type: StaticType): boolean {
  return type.kind === 'primitive' && NUMERIC.has(type.primitive);
}

/**
 * The common type two operands unify to, or `undefined`. `integer` and `decimal` widen to
 * `decimal`; `null` unifies with any type because it is the empty value of every domain
 * lists unify element-wise.
 */
export function unify(left: StaticType, right: StaticType): StaticType | undefined {
  if (isPrimitive(left, 'null')) return right;
  if (isPrimitive(right, 'null')) return left;
  if (left.kind === 'primitive' && right.kind === 'primitive') {
    // `null` is one value of every domain, so either operand's `null` arm is inherited by
    // the unified type rather than erased: `if(c, parse_integer(s), null)` is `integer | null`.
    const nullable = isNullable(left) || isNullable(right);
    if (left.primitive === right.primitive) {
      if (left.primitive === 'money') {
        const money = unifyMoney(
          moneyDomainOf(left) ?? UNKNOWN_MONEY,
          moneyDomainOf(right) ?? UNKNOWN_MONEY,
        );
        return money === undefined ? undefined : primitiveType('money', money, nullable);
      }
      if (left.primitive === 'quantity') {
        const quantity = unifyQuantity(
          quantityDomainOf(left) ?? UNKNOWN_QUANTITY,
          quantityDomainOf(right) ?? UNKNOWN_QUANTITY,
        );
        return quantity === undefined
          ? undefined
          : primitiveType('quantity', undefined, nullable, quantity);
      }
      if (left.primitive === 'duration') {
        const duration = unifyDuration(
          durationDomainOf(left) ?? UNKNOWN_DURATION,
          durationDomainOf(right) ?? UNKNOWN_DURATION,
        );
        return duration === undefined
          ? undefined
          : primitiveType('duration', undefined, nullable, undefined, duration);
      }
      return primitiveType(left.primitive, undefined, nullable);
    }
    if (NUMERIC.has(left.primitive) && NUMERIC.has(right.primitive)) {
      return primitiveType('decimal', undefined, nullable);
    }
    return undefined;
  }
  if (left.kind === 'list' && right.kind === 'list') {
    // An empty literal is neutral in a unification; an open context array is not. Preserve
    // openness even when the other branch has a known element type, so a later write cannot
    // mistake the open branch for a closed value of that type.
    if (left.element === undefined) {
      return left.open ? { kind: 'list', element: right.element, open: true } : right;
    }
    if (right.element === undefined) {
      return right.open ? { kind: 'list', element: left.element, open: true } : left;
    }
    const element = unify(left.element, right.element);
    return element === undefined
      ? undefined
      : { kind: 'list', element, open: left.open || right.open };
  }
  if (left.kind === 'record' && right.kind === 'record') {
    if (left.open || right.open) return { kind: 'record', fields: [], open: true };
    // Two closed records unify only when they state the same members. Returning the left
    // branch's fields made `if(c, {p}, {q}).p` typecheck while the right branch never had a
    // `p`; there is no type that guarantees both members, so `EXPR-6.1.6`'s common type does
    // not exist and the refusal is `undefined`.
    return sameFieldSets(left.fields, right.fields)
      ? { kind: 'record', fields: left.fields, open: false }
      : undefined;
  }
  return undefined;
}

/** Whether two declared member lists state the same members, in any order. */
function sameFieldSets(left: readonly CompiledField[], right: readonly CompiledField[]): boolean {
  if (left.length !== right.length) return false;
  const byId = new Map(right.map((field) => [field.fieldId, field]));
  return left.every((field) => {
    const other = byId.get(field.fieldId);
    return other !== undefined && sameFieldDeclaration(field, other);
  });
}

/** The ordered unit list one quantity declaration states, with an absent list as empty. */
function sameUnits(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  const mine = left ?? [];
  const theirs = right ?? [];
  return mine.length === theirs.length && mine.every((unit, index) => unit === theirs[index]);
}

/**
 * Whether two members of the same identifier state the same value type.
 *
 * The parameters travel with the primitive: `money<AUD,2>` and `money<NZD,2>` are different
 * types, as are two quantity unit sets and two duration units. A record or array member
 * recurses, so a nested difference cannot hide behind an equal `fieldId`.
 */
function sameFieldDeclaration(left: CompiledField, right: CompiledField): boolean {
  if (left.primitive !== right.primitive) return false;
  switch (left.primitive) {
    case 'money':
      return left.currency === right.currency && left.scale === right.scale;
    case 'quantity':
      return left.scale === right.scale && sameUnits(left.units, right.units);
    case 'duration':
      return left.unit === right.unit;
    case 'array':
      return (
        sameItemDeclaration(left.items, right.items) && sameFieldOption(left.fields, right.fields)
      );
    case 'record':
      return sameFieldOption(left.fields, right.fields);
    default:
      return true;
  }
}

/** Two optional nested member lists: both absent, or the same members. */
function sameFieldOption(
  left: readonly CompiledField[] | undefined,
  right: readonly CompiledField[] | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return sameFieldSets(left, right);
}

/** Whether two array item declarations state the same element type. */
function sameItemDeclaration(left: FieldItem | undefined, right: FieldItem | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  if (left.primitive !== right.primitive) return false;
  switch (left.primitive) {
    case 'money':
      return left.currency === right.currency && left.scale === right.scale;
    case 'quantity':
      return left.scale === right.scale && sameUnits(left.units, right.units);
    case 'duration':
      return left.unit === right.unit;
    default:
      return true;
  }
}

/**
 * The type one element of a declared array has, or `undefined` when the declaration states
 * no element type.
 *
 * A scalar or attachment array declares `items`, so its elements are that primitive; a record
 * array declares `fields`, so its elements are that record. An intrinsic array member such as
 * `media_ref.tags` declares neither, and the published contract describes no element for it,
 * so it is an open list. One derivation serves the array's own type and an item-scoped rule's
 * `$it`, so a rule that reads a scalar element and the read of the list cannot disagree about
 * what an element is.
 */
/**
 * The static type one value domain has, as an expression reading it would see it.
 *
 * The domain is the runtime's `valueDomainOf`, so the type a declaration is checked under and
 * the declaration the wire reader validates are one derivation. `sourceFieldId` only names the
 * declaration in a refusal (`on field \`f_q\``); it changes no part of the type.
 */
export function staticTypeOfDomain(domain: ValueDomain, sourceFieldId?: string): StaticType {
  switch (domain.primitive) {
    case 'array': {
      const recordElement: StaticType = {
        kind: 'record',
        fields: domain.fields ?? [],
        open: false,
      };
      const element =
        domain.items !== undefined
          ? staticTypeOfDomain(domain.items)
          : domain.fields !== undefined
            ? recordElement
            : undefined;
      // An array that declares neither `items` nor `fields` states no element type. It is an
      // open list, not an empty record list: inventing `record{}` made a valid member read
      // (`contains(f_photo.tags, "x")`) look like a record comparison.
      return { kind: 'list', element, open: element === undefined };
    }
    case 'record':
      return { kind: 'record', fields: domain.fields ?? [], open: false };
    case 'money':
      return primitiveType('money', { currency: domain.currency, scale: domain.scale });
    case 'quantity':
      return primitiveType('quantity', undefined, false, {
        units: domain.units,
        scale: domain.scale,
        ...(sourceFieldId === undefined ? {} : { fieldId: sourceFieldId }),
      });
    case 'duration':
      return primitiveType('duration', undefined, false, undefined, {
        unit: domain.unit,
        ...(sourceFieldId === undefined ? {} : { fieldId: sourceFieldId }),
      });
    default:
      return primitiveType(domain.primitive);
  }
}

/**
 * The type one element of a declared array has, or `undefined` when the declaration states
 * no element type.
 *
 * A scalar or attachment array declares `items`, so its elements are that primitive; a record
 * array declares `fields`, so its elements are that record. An intrinsic array member such as
 * `media_ref.tags` declares neither, and the published contract describes no element for it,
 * so it is an open list. One derivation serves the array's own type and an item-scoped rule's
 * `$it`, so a rule that reads a scalar element and the read of the list cannot disagree about
 * what an element is.
 */
export function arrayElementType(field: CompiledField): StaticType | undefined {
  const type = staticTypeOfDomain(valueDomainOf(field));
  return type.kind === 'list' ? type.element : undefined;
}

/**
 * Whether a static type produces a boolean outcome.
 *
 * `null` is admitted beside `boolean`: it is the empty value of every domain (`EXPR-5.1.12`)
 * and evaluates to `UNKNOWN`. Every other type decides nothing and is refused at condition
 * slots (`requireBooleanCondition`) and at `compileExpr(..., { expectedType: 'boolean' })`.
 */
export function isBooleanOutcome(type: StaticType): boolean {
  return type.kind === 'primitive' && (type.primitive === 'boolean' || type.primitive === 'null');
}

/** The single structured type-mismatch detail shared by `requireBooleanCondition` and `compileExpr`. */
export function booleanOutcomeMismatchDetail(label: string, type: StaticType): string {
  return `${label} must produce a boolean outcome; this expression produces ${typeName(type)}, which decides nothing — an outcome slot with no outcome answers UNKNOWN on every record. Compare the value first, such as \`f_a == 0\`, or ask \`present(f_a)\`.`;
}

/** The static type one declared field's own value has, as an expression reading it would see it. */
export function staticTypeOf(field: CompiledField): StaticType {
  return staticTypeOfDomain(valueDomainOf(field), field.fieldId);
}

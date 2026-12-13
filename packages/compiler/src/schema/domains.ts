import { assertNever } from '@azx-pbc/axiom-runtime';
import type { ItemPrimitive, Primitive } from '@azx-pbc/axiom-runtime';

/**
 * Compiler-owned primitive domain registries, derived from `spec/metaschema/schema.v1.json`
 * (`MODEL-2.1.16` and `MODEL-3.1.5`).
 *
 * Centralising which primitives admit `minimum`/`maximum` bounds (and in what spelling) and which
 * primitives admit closed `options` codes (and of what code kind) stops schema validation, curated
 * refusal wording, and authoring hosts from keeping separate copies that drift apart.
 */

/**
 * The value-bound spelling a primitive admits for `minimum` and `maximum`, `MODEL-2.1.16`.
 *
 * - `'integer'`: safe integer (`integer`, and `money` minor units).
 * - `'decimal'`: canonical decimal text or whole number (`decimal`, and `quantity` amount).
 * - `'date'`: canonical civil date (`YYYY-MM-DD`).
 * - `'instant'`: canonical fixed-millisecond UTC instant.
 * - `'time'`: canonical wall-clock time (`HH:MM:SS`).
 * - `'none'`: the primitive admits no `minimum`/`maximum` bound.
 */
export type ValueBoundKind = 'integer' | 'decimal' | 'date' | 'instant' | 'time' | 'none';

/**
 * Single compiler-owned authority for `minimum`/`maximum` admissibility and bound spelling across
 * every wire primitive, matching `spec/metaschema/schema.v1.json` `$defs.field`.
 */
export const VALUE_BOUND_KIND_BY_PRIMITIVE: Readonly<Record<Primitive, ValueBoundKind>> = {
  string: 'none',
  boolean: 'none',
  integer: 'integer',
  decimal: 'decimal',
  money: 'integer',
  date: 'date',
  instant: 'instant',
  time: 'time',
  media_ref: 'none',
  signature_ref: 'none',
  timeslot: 'none',
  quantity: 'decimal',
  duration: 'none',
  address: 'none',
  coordinate: 'none',
  record: 'none',
  array: 'none',
};

/** Whether untrusted text names a key of `VALUE_BOUND_KIND_BY_PRIMITIVE`. */
function isPrimitiveKey(value: string): value is Primitive {
  return Object.hasOwn(VALUE_BOUND_KIND_BY_PRIMITIVE, value);
}

/**
 * The value-bound kind for an untrusted or declared primitive string, returning `'none'` when the
 * primitive is absent, unknown, or admits no value bound.
 */
export function valueBoundKindOf(primitive: string | undefined): ValueBoundKind {
  if (primitive === undefined || !isPrimitiveKey(primitive)) return 'none';
  return VALUE_BOUND_KIND_BY_PRIMITIVE[primitive];
}

/**
 * The kind of `options[].code` a primitive admits, `MODEL-3.1.5`.
 *
 * - `'text'`: string code (`string`, or an `array` of `string`).
 * - `'ordinal'`: safe integer code (`integer`, or an `array` of `integer`).
 * - `'boolean'`: `"true"` or `"false"` (`boolean`).
 * - `'amount'`: positive whole amount in the declaration's unit (`duration`, or an `array` of
 *   `duration`).
 */
export type OptionCodeKind = 'text' | 'ordinal' | 'boolean' | 'amount';

/**
 * The option code kind one primitive admits, or `undefined` when it admits no closed `options`
 * domain (`MODEL-3.1.5`).
 *
 * For an `array` field, pass `items.primitive` as the second argument: a scalar array whose items
 * are `string`, `integer` or `duration` shares that item primitive's code kind. `boolean` states a
 * code kind for a scalar field only; an array of booleans, and every other array item outside that
 * set, admits no closed `options` domain.
 */
export function optionCodeKindFor(
  primitive: Primitive,
  itemPrimitive?: ItemPrimitive,
): OptionCodeKind | undefined {
  const effective: Primitive | undefined = primitive === 'array' ? itemPrimitive : primitive;
  if (effective === undefined) return undefined;
  switch (effective) {
    case 'string':
      return 'text';
    case 'integer':
      return 'ordinal';
    case 'boolean':
      // A scalar boolean states its codes as `"true"` and `"false"` (`MODEL-3.1.5`); an array of
      // booleans has no codes, so it declares a row key rather than an option domain.
      return primitive === 'array' ? undefined : 'boolean';
    case 'duration':
      return 'amount';
    case 'decimal':
    case 'money':
    case 'date':
    case 'instant':
    case 'time':
    case 'media_ref':
    case 'signature_ref':
    case 'timeslot':
    case 'quantity':
    case 'address':
    case 'coordinate':
    case 'record':
      return undefined;
    default:
      return assertNever(effective);
  }
}

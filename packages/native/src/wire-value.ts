import type { WireValue } from '@azx-pbc/axiom-runtime';

/**
 * A wire value's elements, when it holds a list.
 *
 * `Array.isArray` narrows the union to `any[]`, which lets an unchecked element stand in for a
 * wire value downstream. Every arm of `WireValue` other than the list is not an array, so the
 * parameter is already a wire value and the list arm is exactly its elements. Deciding whether
 * an untrusted `unknown` is a list of wire values is a different question, because that predicate
 * has to walk the elements; this one states the type a device renderer already holds.
 */
export function isWireArray(value: WireValue | undefined): value is readonly WireValue[] {
  return Array.isArray(value);
}

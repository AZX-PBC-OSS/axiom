/**
 * Small predicates over untrusted or runtime values. They are shared so the wire reader,
 * the record reader and the evaluator agree on what an object and a canonical integer are
 * instead of each growing a slightly different copy.
 */

import {
  MAX_NESTING_DEPTH,
  hasUnpairedSurrogate,
  objectShapeViolation,
  prototypeOf,
} from '../canonical/restricted.js';
import { toMoneyValue } from '../expr/money.js';
import { toQuantityValue } from '../expr/quantity.js';
import { AxiomError } from './errors.js';
import { isSafeInteger } from './integer.js';
import type { ScalarWireValue, WireValue } from './types.js';

export { isRecord } from './guards.js';

/**
 * A wire value's members, when it is an object rather than a list, `null` or a primitive.
 * The union's object members are the money, timeslot and open-record shapes, and each is exactly
 * a string-keyed map of wire values, so one assertion states that instead of a cast at every
 * member read.
 */
export function wireMembers(value: WireValue): Readonly<Record<string, WireValue>> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value as Readonly<Record<string, WireValue>>;
}

/**
 * A wire value's elements, when it is a list.
 *
 * `Array.isArray` alone narrows to `any[]`, and asserting `WireValue[]` over `unknown` would
 * claim an element walk this does not perform. The parameter is therefore already a wire value:
 * every arm of the union other than the list is not an array, so the array branch is exactly the
 * element list. A caller holding untrusted JSON uses `isWireValueArray`, which walks the
 * elements and so tells the truth about `unknown`.
 */
export function isWireArray(value: WireValue): value is readonly WireValue[] {
  return Array.isArray(value);
}

/**
 * Whether an untrusted value is a list of wire values, at any depth.
 *
 * This is the honest `unknown` guard beside `isWireValue`: it admits an array only when the wire
 * profile admits the whole value, so a list holding a date, a class instance, a sparse hole or a
 * nested invalid member is refused rather than passed into a path that assumes canonical data.
 * It reuses `isWireValue` so there is one element and object rule, not a second weaker one.
 */
export function isWireValueArray(value: unknown): value is readonly WireValue[] {
  return isWireValue(value) && Array.isArray(value);
}

/**
 * Whether an untrusted value is one the wire contract admits, read structurally.
 *
 * The union's object members are string-keyed maps of wire values, so one predicate decides the
 * whole profile at any depth.
 * A declared shape (a money domain, a record's members) is still the wire reader's business;
 * this answers only whether a tree is canonical wire data at all, which is what a caller
 * holding untrusted JSON needs before treating it as one. An open record's member names are the
 * reader's business for the same reason: only the reader knows which arm of the union it is
 * reading a value under, and the generic record arm admits fewer names than a shape's own arm.
 *
 * The profile's own object rule decides the object and array arms: a class instance, a boxed
 * primitive, a `Decimal`, an accessor, a symbol key, a non-enumerable member or an own
 * callable `toJSON` is refused by `objectShapeViolation`, the same function `copyRestricted`
 * refuses with, so a pre-flight pass here is the answer canonicalisation would give rather
 * than a weaker one. The rule reads own members only, so a host's mutation of
 * `Object.prototype` cannot change the verdict.
 *
 * The text rule decides the string arm and a record's member names: a lone surrogate has no
 * UTF-8 encoding, so hashing it would hash replacement characters and two distinct values would
 * collide. The copier refuses one in a value and in a name, so this walk refuses it in both —
 * a pre-flight that admitted it would only move the refusal to a canonicalisation the caller
 * has already stopped expecting.
 */
export function isWireValue(value: unknown): value is WireValue {
  return isWireValueAt(value, new Set(), 0);
}

/** One recursive walk, with backtracking so a shared subtree is data but a cycle is refused. */
function isWireValueAt(value: unknown, seen: Set<object>, depth: number): value is WireValue {
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') return !hasUnpairedSurrogate(value);
  if (typeof value === 'number') return isSafeInteger(value);
  if (typeof value !== 'object') return false;
  if (objectShapeViolation(value) !== undefined) return false;
  if (depth + 1 > MAX_NESTING_DEPTH || seen.has(value)) return false;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      // An `Array` subclass carries a prototype whose behaviour the canonical form would not
      // preserve, exactly as `copyRestricted` refuses it.
      if (prototypeOf(value) !== Array.prototype) return false;
      // `every` skips holes and never visits a named member, but both change what the canonical
      // copier refuses. Check the index set explicitly so this pre-flight is the same boundary.
      if (Object.getOwnPropertyNames(value).length !== value.length + 1) return false;
      for (let index = 0; index < value.length; index += 1) {
        if (!Object.hasOwn(value, index) || !isWireValueAt(value[index], seen, depth + 1)) {
          return false;
        }
      }
      return true;
    }
    const prototype = prototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    return Object.entries(value).every(
      ([key, member]) => !hasUnpairedSurrogate(key) && isWireValueAt(member, seen, depth + 1),
    );
  } finally {
    seen.delete(value);
  }
}

/**
 * A canonical integer: safe and never the negative zero JSON cannot spell.
 *
 * The definition lives in `model/integer.ts`, which imports nothing, so a leaf reader such as
 * `expr/decimal.ts` can ask the same function without reaching this module's imports.
 */
export { isSafeInteger } from './integer.js';

/**
 * Whether two canonical wire values are the same value; `undefined` is absent, not a value.
 *
 * This is structural equality over the canonical form: list order is part of a value, and a
 * record's member set is compared as a set of names, so two records written in different
 * member orders are one value while a missing or an extra member is not. Both sides are
 * canonical, so equality is exact: `1` and `"1"` are different values, and a money amount
 * differs whenever its currency or scale differs.
 *
 * One copy lives here because the wire boundary, the reactive store and a host's option
 * matching all need the same answer; a private copy per package is how two of them come to
 * disagree about `7` and `"7"`.
 */
export function sameWireValue(left: WireValue | undefined, right: WireValue | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  if (isWireArray(left) || isWireArray(right)) {
    if (!isWireArray(left) || !isWireArray(right) || left.length !== right.length) return false;
    return left.every((item, index) => {
      const other = right[index];
      return other !== undefined && sameWireValue(item, other);
    });
  }
  if (typeof left === 'number' || typeof right === 'number') {
    return (
      typeof left === 'number' &&
      typeof right === 'number' &&
      isSafeInteger(left) &&
      isSafeInteger(right) &&
      left === right
    );
  }
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    return left === right;
  }
  const leftMembers = wireMembers(left);
  const rightMembers = wireMembers(right);
  if (leftMembers === undefined || rightMembers === undefined) return false;
  const keys = Object.keys(leftMembers);
  if (keys.length !== Object.keys(rightMembers).length) return false;
  return keys.every(
    (key) => Object.hasOwn(rightMembers, key) && sameWireValue(leftMembers[key], rightMembers[key]),
  );
}

/**
 * Whether a value belongs to the dataset scalar union, `spec/metaschema/dataset.v1.json`
 * `$defs/scalar`.
 *
 * The money and quantity arms are decided by the one reader each primitive owns rather than by
 * a fourth copy of their rules, so a value the wire boundary would refuse as money or as a
 * quantity is not accepted here either. The refusal is the answer: this predicate reports
 * membership, so it lets the reader's `AxiomError` say no. Anything that is not an `AxiomError`
 * is a programmer error in the reader and is rethrown rather than reported as "not a scalar".
 */
export function isScalarWireValue(value: WireValue): value is ScalarWireValue {
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return isSafeInteger(value);
  if (value === null || Array.isArray(value)) return false;
  return readsAs(value, toMoneyValue) || readsAs(value, toQuantityValue);
}

/** Whether one scalar reader admits `value`; a reader's `AxiomError` is its "no". */
function readsAs(value: WireValue, read: (value: unknown) => unknown): boolean {
  try {
    read(value);
    return true;
  } catch (error) {
    if (error instanceof AxiomError) return false;
    throw error;
  }
}

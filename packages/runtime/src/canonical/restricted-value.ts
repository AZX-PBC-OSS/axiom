import type { JsonIngestReason } from '../model/errors.js';
import { isSafeInteger } from '../model/integer.js';
import { INTEGER_TEXT_PATTERN } from '../model/types.js';
import {
  MAX_NESTING_DEPTH,
  describePrototype,
  hasUnpairedSurrogate,
  memberPath,
  objectShapeViolation,
  tooDeep,
} from './restricted.js';

/**
 * The value-level half of the restricted JSON profile.
 *
 * The text reader in `restricted-json.ts` refuses a document while it is still bytes; this walk
 * refuses a document that arrived as a value — a YAML front door resolves its anchors, aliases
 * and tags into a plain tree before asking here. The two share these predicates, so a rule that
 * is added to one cannot be missing from the other: what the text reader can only state from a
 * spelling (a float written `1.0`) is classified from the spelling by
 * `restrictedNumberTextRefusal`, and everything a plain JavaScript value can answer — `-0`, an
 * unsafe integer, a cycle, a string with no UTF-8 encoding — is answered here.
 */

/** The reasons a number falls outside the profile's integer-only number domain. */
export type RestrictedNumberReason = Extract<
  JsonIngestReason,
  'negative_zero' | 'integer' | 'unsafe_integer'
>;

/** One number's refusal, stated without a path: the caller knows where it found the value. */
export interface RestrictedNumberRefusal {
  readonly reason: RestrictedNumberReason;
  readonly detail: string;
}

/**
 * Why a number handed over as a value is outside the profile, or `undefined` when it is inside.
 *
 * The spelling is not available here, so a float is named by its shortest JavaScript spelling.
 * The text reader uses `restrictedNumberTextRefusal` instead, which names the spelling the
 * document actually wrote; the reason and the message shape are the same.
 */
export function restrictedNumberViolation(value: number): RestrictedNumberRefusal | undefined {
  if (Object.is(value, -0)) return { reason: 'negative_zero', detail: 'negative zero' };
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    return {
      reason: 'integer',
      detail: `not a canonical JSON integer: ${JSON.stringify(String(value))}`,
    };
  }
  if (!isSafeInteger(value)) return { reason: 'unsafe_integer', detail: 'unsafe integer' };
  return undefined;
}

/**
 * Why a numeric spelling is outside the profile, or `undefined` when it is inside.
 *
 * This is the one implementation of the profile's number rule: the JSON reader hands it the
 * token it scanned, and the YAML front door hands it the source text of a plain numeric scalar,
 * so a document cannot be refused for `1e3` on one path and admitted on the other.
 */
export function restrictedNumberTextRefusal(text: string): RestrictedNumberRefusal | undefined {
  if (text === '-0') return { reason: 'negative_zero', detail: 'negative zero' };
  if (!INTEGER_TEXT_PATTERN.test(text)) {
    return { reason: 'integer', detail: `not a canonical JSON integer: ${JSON.stringify(text)}` };
  }
  // The spelling is a canonical integer, so anything outside the safe range is an unsafe
  // integer — including a token long enough to overflow to `Infinity`. Routing that through
  // `restrictedNumberViolation` would report it as a non-integer, because a double cannot tell
  // an overflowed integer from a document that wrote `1e400`: the spelling is the fact, so it
  // decides which refusal the document earned.
  const value = Number(text);
  if (!isSafeInteger(value)) return { reason: 'unsafe_integer', detail: 'unsafe integer' };
  return undefined;
}

/**
 * Why a value cannot be ingested, by the class of value found.
 *
 * `cycle` and `non_json_value` belong to the value walk: a text reader cannot construct either,
 * while a YAML document can reach both through an alias and a tag.
 */
export type RestrictedValueReason =
  | RestrictedNumberReason
  | 'unpaired_surrogate'
  | 'nesting'
  | 'cycle'
  | 'non_json_value';

/** One reason a plain value is outside the profile, with the path the walk reached it by. */
export interface RestrictedValueRefusal {
  /** The path in the same `$.a.b[0]` notation every compiler diagnostic states. */
  readonly path: string;
  readonly reason: RestrictedValueReason;
  readonly detail: string;
}

function refuse(
  path: string,
  reason: RestrictedValueReason,
  detail: string,
): RestrictedValueRefusal {
  return { path, reason, detail };
}

/** Whether a value is an array whose prototype is the ordinary one. */
function isPlainArray(value: object): value is readonly unknown[] {
  return Array.isArray(value) && Reflect.getPrototypeOf(value) === Array.prototype;
}

function walkArray(
  value: readonly unknown[],
  path: string,
  ancestors: Set<object>,
  depth: number,
): RestrictedValueRefusal | undefined {
  if (!isPlainArray(value)) return refuse(path, 'non_json_value', 'an Array subclass');
  // A symbol key, an accessor, a non-enumerable member other than `length`, or an own callable
  // `toJSON` has no canonical JSON spelling, so arrays share the same shape check as records and
  // `copyRestricted` before any element is read.
  const shape = objectShapeViolation(value);
  if (shape !== undefined) return refuse(path, 'non_json_value', shape);
  for (let index = 0; index < value.length; index += 1) {
    const childPath = `${path}[${String(index)}]`;
    if (!Object.hasOwn(value, index)) return refuse(childPath, 'non_json_value', 'a sparse array');
    const refusal = walkValue(value[index], childPath, ancestors, depth + 1);
    if (refusal !== undefined) return refusal;
  }
  // The one non-enumerable member an array may carry is its own `length`; any other name is a
  // member a JSON list cannot express.
  if (Object.getOwnPropertyNames(value).length !== value.length + 1) {
    return refuse(path, 'non_json_value', 'a non-index array property');
  }
  return undefined;
}

function walkRecord(
  value: object,
  path: string,
  ancestors: Set<object>,
  depth: number,
): RestrictedValueRefusal | undefined {
  const prototype = Reflect.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return refuse(path, 'non_json_value', describePrototype(value));
  }
  // A symbol key, an accessor, a non-enumerable member or an own callable `toJSON` has no
  // canonical JSON spelling, so the object is refused before any of its behaviour is read.
  const shape = objectShapeViolation(value);
  if (shape !== undefined) return refuse(path, 'non_json_value', shape);
  for (const key of Object.keys(value)) {
    const childPath = memberPath(path, key);
    if (hasUnpairedSurrogate(key)) {
      return refuse(childPath, 'unpaired_surrogate', 'string carries an unpaired surrogate');
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) {
      return refuse(childPath, 'non_json_value', 'an accessor property');
    }
    const refusal = walkValue(descriptor.value, childPath, ancestors, depth + 1);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

function walkValue(
  value: unknown,
  path: string,
  ancestors: Set<object>,
  depth: number,
): RestrictedValueRefusal | undefined {
  switch (typeof value) {
    case 'string':
      return hasUnpairedSurrogate(value)
        ? refuse(path, 'unpaired_surrogate', 'string carries an unpaired surrogate')
        : undefined;
    case 'boolean':
      return undefined;
    case 'number': {
      const numberRefusal = restrictedNumberViolation(value);
      return numberRefusal === undefined
        ? undefined
        : refuse(path, numberRefusal.reason, numberRefusal.detail);
    }
    case 'bigint':
      return refuse(path, 'non_json_value', 'a BigInt value');
    case 'undefined':
      return refuse(path, 'non_json_value', 'undefined');
    case 'function':
      return refuse(path, 'non_json_value', 'a function');
    case 'symbol':
      return refuse(path, 'non_json_value', 'a symbol');
    case 'object': {
      if (value === null) return undefined;
      if (ancestors.has(value)) {
        return refuse(path, 'cycle', 'an alias that constructs a cycle');
      }
      // The bound counts containers, so it is checked where one is opened, exactly as the text
      // reader and the canonical copier check it.
      if (tooDeep(depth + 1)) {
        return refuse(path, 'nesting', `nesting deeper than ${String(MAX_NESTING_DEPTH)} levels`);
      }
      ancestors.add(value);
      const refusal = Array.isArray(value)
        ? walkArray(value, path, ancestors, depth)
        : walkRecord(value, path, ancestors, depth);
      ancestors.delete(value);
      return refusal;
    }
  }
}

/**
 * The first reason a plain JavaScript value is outside the restricted profile, or `undefined`
 * when the profile admits it.
 *
 * The walk is total over `unknown` and never throws for a value it refuses. It keeps an ancestor
 * set rather than a visited set, so one value reached twice through two aliases is an ordinary
 * shared subtree while a value reached from itself is the cycle it is.
 */
export function restrictedValueRefusal(value: unknown): RestrictedValueRefusal | undefined {
  return walkValue(value, '$', new Set(), 0);
}

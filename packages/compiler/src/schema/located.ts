/**
 * A validator reason paired with the instance location it names, and the location algebra the
 * cascade collapse asks of it.
 *
 * The validator returns pointers as text; every collapse question is about ancestry, equality
 * or membership, so each reason is located once and the questions become array comparisons.
 */
import type { OutputUnit } from '@cfworker/json-schema';
import { pointerSegments } from './pointer.js';

/** A validator error whose instance location is available as pointer segments. */
export interface LocatedError {
  readonly unit: OutputUnit;
  readonly at: readonly string[];
}

/**
 * The wrappers whose own message names the member they refused, rather than a subschema.
 *
 * `properties` belongs here because a closed definition refuses a member it does not admit by
 * putting `false` at that member (`"properties": { "minItems": false }`), and the validator's
 * own `false` leaf names no member: it reports the member's instance location as its keyword
 * location too. The wrapper's message — `Property "minItems" does not match schema.` — is the
 * only place the refused member is named, so carrying it to the member is what lets the
 * formatter say which member and which declaration it is.
 */
const MEMBER_KEYWORDS: ReadonlySet<string> = new Set([
  'additionalProperties',
  'properties',
  'unevaluatedProperties',
  'propertyNames',
]);

export function locate(errors: readonly OutputUnit[]): readonly LocatedError[] {
  return errors.map((unit) => ({ unit, at: pointerSegments(unit.instanceLocation) }));
}

/** One instance location as a map key, so a prefix question is a lookup and not a scan. */
export function locationKey(at: readonly string[]): string {
  return JSON.stringify(at);
}

/**
 * Serialises the parent instance location `at[0 .. at.length - 2]` in the exact `JSON.stringify`
 * format `locationKey` emits, without allocating an intermediate `at.slice(0, -1)` array.
 */
export function parentLocationKey(at: readonly string[]): string {
  const parentLength = at.length - 1;
  if (parentLength <= 0) return '[]';
  const first = at[0];
  if (first === undefined) return '[]';
  if (parentLength === 1) return `[${JSON.stringify(first)}]`;
  let key = `[${JSON.stringify(first)}`;
  for (let i = 1; i < parentLength; i += 1) {
    const segment = at[i];
    if (segment !== undefined) key += `,${JSON.stringify(segment)}`;
  }
  return `${key}]`;
}

/** Whether `prefix` names the same location as, or an ancestor of, `at`. */
function isPrefix(prefix: readonly string[], at: readonly string[]): boolean {
  if (prefix.length > at.length) return false;
  return prefix.every((segment, index) => segment === at[index]);
}

export function sameLocation(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && isPrefix(left, right);
}

/**
 * Every instance location from the root down to `at`, serialised, so a question about which
 * locations enclose `at` is a set of lookups rather than a walk over the located reasons.
 */
export function locationPrefixKeys(at: readonly string[]): readonly string[] {
  const keys: string[] = [];
  for (let length = 0; length <= at.length; length += 1) {
    keys.push(locationKey(at.slice(0, length)));
  }
  return keys;
}

/**
 * The member-refusing wrappers by the object they refused, so a `false` leaf can carry the
 * message of the wrapper that names its member.
 */
export function memberIndex(
  located: readonly LocatedError[],
): ReadonlyMap<string, readonly OutputUnit[]> {
  const members = new Map<string, OutputUnit[]>();
  for (const { unit, at } of located) {
    if (!MEMBER_KEYWORDS.has(unit.keyword)) continue;
    const key = locationKey(at);
    const atLocation = members.get(key);
    if (atLocation === undefined) members.set(key, [unit]);
    else atLocation.push(unit);
  }
  return members;
}

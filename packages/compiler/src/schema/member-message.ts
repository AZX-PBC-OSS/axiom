/**
 * Reading the member a validator's member-naming message refuses.
 *
 * A closed object reports a refused member in prose, as in `Property "extra" does not match
 * schema.`, and the collapse matches reasons by that spelling. Reading the message belongs to one
 * place rather than to each index that needs it.
 */

import type { OutputUnit } from '@cfworker/json-schema';

export const PROPERTY_NAME_PREFIX = 'Property name "';
export const PROPERTY_NAME_SUFFIX = '" does not match schema.';

const MEMBER_MESSAGE_SUFFIXES: ReadonlyMap<string, string> = new Map([
  ['additionalProperties', '" does not match additional properties schema.'],
  ['properties', PROPERTY_NAME_SUFFIX],
  ['propertyNames', PROPERTY_NAME_SUFFIX],
  ['unevaluatedProperties', '" does not match unevaluated properties schema.'],
]);

/** Whether a wrapper has the complete message shape the spelling index understands. */
export function hasRecognizedMemberMessage(wrapper: OutputUnit): boolean {
  const suffix = MEMBER_MESSAGE_SUFFIXES.get(wrapper.keyword);
  if (suffix === undefined) return false;
  const prefix = wrapper.keyword === 'propertyNames' ? PROPERTY_NAME_PREFIX : 'Property "';
  return wrapper.error.startsWith(prefix) && wrapper.error.endsWith(suffix);
}

/**
 * The member spelling a validator's single-member message matches.
 *
 * The validator writes the member's own spelling between the message's first and last quote, so
 * embedded quotes stay part of the name. Reading only the outer pair is important: treating each
 * neighbouring pair as another member would also associate `Property "we"ird" ...` with `we`,
 * which could steal that member's own refusal. The outer read is linear in the message length,
 * and a caller that must read other affixes keeps its own exact substring scan.
 */
export function quotedMemberSpellings(error: string): readonly string[] {
  const first = error.indexOf('"');
  const last = error.lastIndexOf('"');
  return first === -1 || last === first ? [] : [error.slice(first + 1, last)];
}

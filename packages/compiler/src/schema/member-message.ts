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
 * Every member spelling a message matches.
 *
 * A member is named by writing its own spelling between two quotes, so a message that names one
 * member has that member between its first and last quote whatever its spelling contains, and a
 * message that names several puts one name between each non-overlapping neighbouring pair. Reading only those
 * keeps the index linear in the names a message writes rather than in the length of a spelling an
 * author chose, so a member named with a hundred quotes cannot inflate it. A caller that must
 * also read messages with other affixes keeps its own exact substring scan.
 */
export function quotedMemberSpellings(error: string): readonly string[] {
  const quotes: number[] = [];
  for (let at = error.indexOf('"'); at !== -1; at = error.indexOf('"', at + 1)) {
    quotes.push(at);
  }
  const first = quotes[0];
  const last = quotes[quotes.length - 1];
  if (first === undefined || last === undefined || last === first) return [];
  const spellings: string[] = [error.slice(first + 1, last)];
  const whole = spellings[0];
  for (let index = 0; index + 1 < quotes.length; index += 2) {
    const open = quotes[index];
    const close = quotes[index + 1];
    if (open === undefined || close === undefined) continue;
    const spelling = error.slice(open + 1, close);
    if (spelling !== whole) spellings.push(spelling);
  }
  return spellings;
}

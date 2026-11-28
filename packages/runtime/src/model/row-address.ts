/**
 * The composite address of a row inside a nested array.
 *
 * A v1 array was one level deep, so a row's identity was its own key. A row inside a row has no
 * single key: `(measure 2, photo 3)` and `(measure 23, photo 1)` must not become one address, and
 * a host-assigned key may itself contain `:` or `|`. The address therefore states each key with
 * its wire type and its own length, outermost first:
 *
 * ```text
 * s<length>:<key>|n<length>:<key>
 * ```
 *
 * The type tag is what keeps `rowKeyToken`'s promise: the integer `7` and the text `"7"` are two
 * rows (`[IDENT-2.1.4]`), so their addresses differ (`n1:7` and `s1:7`) even though both keys
 * stringify alike. The length makes the separator inside a key data rather than syntax: a reader
 * consumes exactly `length` characters after the colon, so no key can shift the boundary. The
 * encoding is deterministic and total for every non-empty, well-formed string and every safe
 * integer, and `decodeRowAddress` refuses a token that does not parse rather than guessing a row.
 */
import { hasUnpairedSurrogate } from '../canonical/restricted.js';
import { AxiomError } from './errors.js';
import { isSafeInteger } from './integer.js';
import { INTEGER_TEXT_PATTERN } from './types.js';

/** One segment's key: a natural key value or a host-assigned id. */
export type RowAddressKey = string | number;

/** The separator between two length-prefixed segments. */
const SEGMENT_SEPARATOR = '|';
const LENGTH_SEPARATOR = ':';
/** The wire type each segment states, the same two a `rowKeyToken` prefixes. */
const STRING_TAG = 's';
const NUMBER_TAG = 'n';

/** One key as the typed, length-prefixed segment the address carries. */
function segmentOf(key: RowAddressKey): string {
  if (typeof key === 'string') {
    if (key === '') {
      throw new AxiomError('ENGINE_ERROR', 'a row key must not be empty');
    }
    if (hasUnpairedSurrogate(key)) {
      throw new AxiomError('ENGINE_ERROR', 'a row key must not carry an unpaired surrogate');
    }
    return `${STRING_TAG}${String(key.length)}${LENGTH_SEPARATOR}${key}`;
  }
  if (!isSafeInteger(key)) {
    throw new AxiomError('ENGINE_ERROR', 'a numeric row key must be a safe integer, never -0');
  }
  const text = String(key);
  return `${NUMBER_TAG}${String(text.length)}${LENGTH_SEPARATOR}${text}`;
}

/**
 * The composite address of one row, outermost first.
 *
 * The length is the JavaScript string length of the key, the unit `slice` consumes, so encoding
 * and decoding agree for every string a host-assigned id can carry.
 */
export function encodeRowAddress(keys: readonly RowAddressKey[]): string {
  if (keys.length === 0) {
    throw new AxiomError('ENGINE_ERROR', 'a row address needs at least one key');
  }
  return keys.map(segmentOf).join(SEGMENT_SEPARATOR);
}

/** The keys a composite address states, or a refusal naming why it is not one. */
export type RowAddressDecode =
  | { readonly ok: true; readonly keys: readonly RowAddressKey[] }
  | { readonly ok: false; readonly detail: string };

/**
 * Reads a composite address back into its keys, restoring the wire type each segment states.
 *
 * A token is refused unless every character is consumed by a segment: a missing or unknown type,
 * a missing length, a non-numeric length, a numeric segment that is not canonical integer text, a
 * truncated key, a length that disagrees with the characters present and a trailing separator are
 * all named, because a partially-read address would name a row no writer produced.
 */
export function decodeRowAddress(token: string): RowAddressDecode {
  if (token === '') {
    return { ok: false, detail: 'a row address needs at least one key' };
  }
  const keys: RowAddressKey[] = [];
  let cursor = 0;
  while (cursor < token.length) {
    const tag = token[cursor];
    if (tag !== STRING_TAG && tag !== NUMBER_TAG) {
      return {
        ok: false,
        detail: `row address ${JSON.stringify(token)} has no wire type at ${String(cursor)}`,
      };
    }
    const colon = token.indexOf(LENGTH_SEPARATOR, cursor + 1);
    if (colon < 0) {
      return {
        ok: false,
        detail: `row address ${JSON.stringify(token)} has no length at ${String(cursor)}`,
      };
    }
    const lengthText = token.slice(cursor + 1, colon);
    if (!/^(?:0|[1-9][0-9]*)$/.test(lengthText)) {
      return {
        ok: false,
        detail: `row address ${JSON.stringify(token)} has the invalid length ${JSON.stringify(lengthText)}`,
      };
    }
    const length = Number(lengthText);
    if (length === 0) {
      return { ok: false, detail: `row address ${JSON.stringify(token)} states an empty key` };
    }
    const keyStart = colon + 1;
    const keyEnd = keyStart + length;
    if (keyEnd > token.length) {
      return {
        ok: false,
        detail: `row address ${JSON.stringify(token)} states ${String(length)} characters where fewer remain`,
      };
    }
    const text = token.slice(keyStart, keyEnd);
    if (tag === STRING_TAG) {
      keys.push(text);
    } else {
      if (!INTEGER_TEXT_PATTERN.test(text)) {
        return {
          ok: false,
          detail: `row address ${JSON.stringify(token)} states the non-integer key ${JSON.stringify(text)}`,
        };
      }
      const numeric = Number(text);
      if (!isSafeInteger(numeric)) {
        return {
          ok: false,
          detail: `row address ${JSON.stringify(token)} states a key outside the safe integer range`,
        };
      }
      keys.push(numeric);
    }
    cursor = keyEnd;
    if (cursor === token.length) break;
    if (token[cursor] !== SEGMENT_SEPARATOR) {
      return {
        ok: false,
        detail: `row address ${JSON.stringify(token)} has no separator at ${String(cursor)}`,
      };
    }
    cursor += 1;
    if (cursor === token.length) {
      return {
        ok: false,
        detail: `row address ${JSON.stringify(token)} ends with a separator`,
      };
    }
  }
  return { ok: true, keys };
}

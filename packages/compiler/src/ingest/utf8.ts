/**
 * Exact UTF-8 byte-length checks over JavaScript strings without materialising a byte array.
 *
 * Shared by the scenario CSV front-end and the dataset JSON/CSV front-ends so every input-byte
 * and cell-byte bound measures UTF-8 identically, stops at the first crossing, and avoids
 * allocating a full encoded copy of an oversized document.
 *
 * Co-owned mirror of `packages/runtime/src/lookup/utf8.ts`: keep byte tiers, surrogate handling,
 * and 1-based crossing offsets identical across both files so the compiler and runtime enforce the
 * same UTF-8 bounds.
 */

/** Where a text first passes a byte limit. */
export interface Utf8Crossing {
  /** The limit that was passed. */
  readonly limit: number;
  /**
   * The 1-based byte offset of the character whose bytes crossed the limit.
   *
   * A surrogate pair's first code unit names the pair, so an emoji that straddles the limit is
   * reported at the byte its four-byte sequence starts, which is the offset an editor jumps to.
   */
  readonly offset: number;
}

/**
 * Where `text` first passes `limit` UTF-8 bytes, or `undefined` when it does not.
 *
 * Counted rather than measured with `TextEncoder` so an over-long document is refused before a
 * byte array is materialised, and so the scan stops at the crossing instead of walking a file
 * that is already known to be too large.
 */
export function utf8Crossing(text: string, limit: number): Utf8Crossing | undefined {
  // Every UTF-16 code unit encodes to at most 3 UTF-8 bytes (a surrogate pair is 2 units -> 4
  // bytes = 2 bytes per unit), so strings with `length * 3 <= limit` cannot cross the limit.
  if (limit >= 0 && text.length * 3 <= limit) return undefined;
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const start = bytes + 1;
    const code = text.charCodeAt(index);
    const paired =
      code >= 0xd800 &&
      code <= 0xdbff &&
      index + 1 < text.length &&
      (text.charCodeAt(index + 1) & 0xfc00) === 0xdc00;
    // Completing a pair consumes its second unit; leaving it to the next turn would count the
    // low surrogate on its own and overstate the size of a well-formed string.
    if (paired) index += 1;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : paired ? 4 : 3;
    if (bytes > limit) return { limit, offset: start };
  }
  return undefined;
}

/** Whether `text` is longer than `limit` UTF-8 bytes. */
export function exceedsUtf8Bytes(text: string, limit: number): boolean {
  if (limit >= 0) {
    if (text.length * 3 <= limit) return false;
    // Every UTF-16 code unit contributes at least 1 UTF-8 byte (surrogate pairs contribute 4 bytes
    // across 2 units), so `length > limit` always exceeds the byte bound.
    if (text.length > limit) return true;
  }
  return utf8Crossing(text, limit) !== undefined;
}

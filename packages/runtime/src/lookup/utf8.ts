/**
 * UTF-8 byte ceilings measured over a JavaScript string, without materialising a byte array.
 *
 * The lookup reader bounds one input document and every scalar cell it carries, so both scans stop
 * at the first string that passes the ceiling instead of encoding an oversized value to measure
 * it. They live beside the reader rather than on the `./lookup` door: a higher layer cannot lend
 * the runtime its scanner, and 28 lines of UTF-16 arithmetic are not worth widening a published
 * semver surface for.
 *
 * Co-owned mirror of the compiler's `ingest/utf8.ts` scanner: keep byte tiers, surrogate handling,
 * and 1-based crossing offsets identical across both modules so the compiler and runtime enforce
 * the same UTF-8 bounds.
 */

/**
 * The 1-based byte offset at which `text` first passes `limit` UTF-8 bytes, or `undefined` when it
 * does not.
 *
 * A surrogate pair's first code unit names the pair, so an emoji that straddles the limit is
 * reported at the byte its four-byte sequence starts, which is the offset an editor jumps to.
 */
export function utf8CrossingOffset(text: string, limit: number): number | undefined {
  // Every UTF-16 code unit encodes to at most 3 UTF-8 bytes (a surrogate pair is 2 units -> 4
  // bytes = 2 bytes per unit), so strings with `length * 3 <= limit` cannot cross the limit.
  if (text.length * 3 <= limit) return undefined;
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
    if (bytes > limit) return start;
  }
  return undefined;
}

/** Whether `text` is longer than `limit` UTF-8 bytes. */
export function exceedsUtf8Bytes(text: string, limit: number): boolean {
  // Every UTF-16 code unit contributes at least 1 UTF-8 byte (surrogate pairs contribute 4 bytes
  // across 2 units), so `length > limit` always exceeds the byte bound, and a string whose units
  // cannot encode to more than the bound never does.
  if (text.length * 3 <= limit) return false;
  if (text.length > limit) return true;
  return utf8CrossingOffset(text, limit) !== undefined;
}

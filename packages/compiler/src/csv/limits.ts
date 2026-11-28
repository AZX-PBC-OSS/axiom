/**
 * The declared bounds of a CSV front-end, stated once.
 *
 * Two front-ends read CSV text — the scenario matrix and a dataset file — and both are fed a
 * document a caller holds whole. The matrix's bounds exist so a spreadsheet pasted into a studio
 * cannot exhaust the tab, and a dataset carries the same shape of risk in CI: one file is one
 * allocation, so the same four bounds are applied to it rather than a second policy an operator
 * would have to learn.
 *
 * The numbers are a contract, not a tuning knob: they are pinned by both front-ends' tests, and a
 * caller that needs more must state a different, documented limit rather than raise one silently.
 */

/** The 8 MiB bound on the input text, in UTF-8 bytes. */
export const MAX_INPUT_BYTES: number = 8 * 1024 * 1024;
/** The bound on data rows. */
export const MAX_DATA_ROWS: number = 1_000;
/** The bound on columns, header included. */
export const MAX_COLUMNS: number = 256;
/** The bound on one decoded cell, in UTF-8 bytes. */
export const MAX_CELL_BYTES: number = 64 * 1024;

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
  return utf8Crossing(text, limit) !== undefined;
}

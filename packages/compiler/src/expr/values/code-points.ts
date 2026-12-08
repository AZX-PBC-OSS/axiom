/**
 * String distances the language defines in Unicode code points.
 *
 * Expr v1 `len` counts code points, and `index_of`, `substring` and `slice` address the same
 * unit. A UTF-16 `length` would count an astral character twice, and a grapheme segmenter would
 * count a combining sequence once, so both disagree with the evaluator this analysis predicts.
 * `Array.from` is the deliberate spelling: it iterates code points, and the named helper keeps
 * that fact visible at every caller instead of hiding it behind an operator.
 */
export function codePointLength(text: string): number {
  return Array.from(text).length;
}

/**
 * Maximum Unicode code points preserved when echoing an untrusted identifier, column, or
 * member label in diagnostics. Derived from `spec/metaschema/{dataset,schema}.v1.json`
 * `$defs.identifier` (`^[a-z][a-z0-9_]{0,63}$`) so legal identifiers are never truncated.
 */
export const MAX_DIAGNOSTIC_LABEL_CODE_POINTS: number = 64;

/**
 * Maximum Unicode code points preserved when displaying an untrusted document path in CLI
 * diagnostic output.
 */
export const MAX_DIAGNOSTIC_PATH_CODE_POINTS: number = 256;

/**
 * Maximum Unicode code points preserved when displaying a diagnostic detail in CLI output.
 * Leaves full headroom for every legitimate compiler diagnostic (including full enum and control
 * lists) while strictly capping untrusted echoed values.
 */
export const MAX_DIAGNOSTIC_DETAIL_CODE_POINTS: number = 1024;

/**
 * Truncates the slice `[start, end)` of `text` to at most `maxCodePoints` Unicode code points,
 * appending `'...'` when truncated, without splitting UTF-16 surrogate pairs or materialising
 * an intermediate full-slice copy.
 */
export function truncateCodePointsRange(
  text: string,
  start: number,
  end: number,
  maxCodePoints: number,
): string {
  if (end - start <= maxCodePoints) {
    return start === 0 && end === text.length ? text : text.slice(start, end);
  }
  // Streaming with `codePointAt` avoids materialising an `Array.from` buffer over megabyte-scale untrusted strings.
  let offset = start;
  let count = 0;
  while (offset < end && count < maxCodePoints) {
    const cp = text.codePointAt(offset);
    offset += cp !== undefined && cp > 0xffff ? 2 : 1;
    count += 1;
  }
  if (offset >= end) {
    return start === 0 && end === text.length ? text : text.slice(start, end);
  }
  return `${text.slice(start, offset)}...`;
}

/**
 * Truncates `text` to at most `maxCodePoints` Unicode code points, appending `'...'` when
 * truncated, without splitting UTF-16 surrogate pairs.
 */
export function truncateCodePoints(text: string, maxCodePoints: number): string {
  return truncateCodePointsRange(text, 0, text.length, maxCodePoints);
}

/** The code-point index of `find` in `text`, or `-1` when it does not occur. */
export function codePointIndexOf(text: string, find: string): number {
  const subject = Array.from(text);
  const needle = Array.from(find);
  if (needle.length === 0) return 0;
  for (let index = 0; index + needle.length <= subject.length; index += 1) {
    if (needle.every((point, offset) => subject[index + offset] === point)) return index;
  }
  return -1;
}

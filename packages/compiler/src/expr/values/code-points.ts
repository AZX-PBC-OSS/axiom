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
 * Maximum Unicode code points preserved when echoing an untrusted identifier, column,
 * member label, or value in diagnostics. Derived from `spec/metaschema/{dataset,schema}.v1.json`
 * `$defs.identifier` (`^[a-z][a-z0-9_]{0,63}$`, 64 code points) and metaschema enum vocabularies
 * (longest admitted value is 22 code points) so legal identifiers and admitted enum choices are
 * never truncated.
 */
export const MAX_DIAGNOSTIC_LABEL_CODE_POINTS: number = 64;

/**
 * Maximum Unicode code points preserved when displaying an untrusted document path in CLI
 * diagnostic output.
 */
export const MAX_DIAGNOSTIC_PATH_CODE_POINTS: number = 256;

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

/**
 * Bounds an untrusted diagnostic label, identifier, or value to at most
 * `MAX_DIAGNOSTIC_LABEL_CODE_POINTS` (64) Unicode code points without splitting UTF-16
 * surrogate pairs.
 *
 * Legal identifiers (`^[a-z][a-z0-9_]{0,63}$`) and admitted metaschema enum values fit within
 * the 64-code-point ceiling and pass through unchanged. Longer values keep their first 64 code
 * points followed by `...` (up to 67 code points).
 */
export function boundedDiagnosticLabel(text: string): string {
  return truncateCodePoints(text, MAX_DIAGNOSTIC_LABEL_CODE_POINTS);
}

/**
 * Maximum entries printed inline in a diagnostic's enumerated value list before summarizing the
 * remainder.
 */
export const MAX_DIAGNOSTIC_LIST_ITEMS: number = 12;

/**
 * Formats an untrusted list of diagnostic values as backtick-quoted labels, capping each label
 * with `boundedDiagnosticLabel` and capping the inline count to `limit`.
 *
 * When `items.length <= limit`, every entry is emitted as `` `<label>` `` joined by `, `. When
 * `items.length > limit`, the first `limit` entries are followed by `, and <N> more`.
 */
export function boundedDiagnosticList(
  items: readonly string[],
  limit: number = MAX_DIAGNOSTIC_LIST_ITEMS,
): string {
  const shown = items
    .slice(0, limit)
    .map((entry) => `\`${boundedDiagnosticLabel(entry)}\``)
    .join(', ');
  if (items.length <= limit) return shown;
  return `${shown}, and ${String(items.length - limit)} more`;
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

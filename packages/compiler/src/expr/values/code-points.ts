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

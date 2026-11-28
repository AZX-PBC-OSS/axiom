import { AxiomError } from '../model/errors.js';

/**
 * String primitives, `spec/semantics/expr-v1.md` section 14.
 *
 * The runtime ships to Node, browsers and React Native's Hermes and reads no locale database,
 * so case mapping is ASCII-only and ordering is by Unicode code point. A host locale can never
 * change the answer, and `len` counts what a reader calls a character (a code point), not the
 * UTF-16 code units a JavaScript string is stored in.
 */

/** Code points in `text`: a surrogate pair is one character. */
export function codePointLength(text: string): number {
  let count = 0;
  let index = 0;
  while (index < text.length) {
    const code = text.codePointAt(index) ?? 0;
    index += code > 0xffff ? 2 : 1;
    count += 1;
  }
  return count;
}

/** Code point order: UTF-16 code-unit order disagrees for astral text. */
export function compareCodePoints(a: string, b: string): number {
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < a.length && rightIndex < b.length) {
    const x = a.codePointAt(leftIndex) ?? 0;
    const y = b.codePointAt(rightIndex) ?? 0;
    if (x !== y) return x < y ? -1 : 1;
    leftIndex += x > 0xffff ? 2 : 1;
    rightIndex += y > 0xffff ? 2 : 1;
  }
  if (leftIndex >= a.length && rightIndex >= b.length) return 0;
  return leftIndex >= a.length ? -1 : 1;
}

/** ASCII `A-Z` mapping only: every other code point is returned unchanged. */
export function asciiLower(text: string): string {
  let result = '';
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    result += code >= 0x41 && code <= 0x5a ? String.fromCharCode(code + 0x20) : character;
  }
  return result;
}

/** ASCII `a-z` mapping only: every other code point is returned unchanged. */
export function asciiUpper(text: string): string {
  let result = '';
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    result += code >= 0x61 && code <= 0x7a ? String.fromCharCode(code - 0x20) : character;
  }
  return result;
}

/**
 * Whether `code` is ASCII whitespace: space, tab, line feed, carriage
 * return, vertical tab and form feed. A no-break space, an em space and every other
 * Unicode space are data, not padding, because the result must not depend on a locale or
 * on a Unicode table this runtime does not carry.
 */
function isAsciiWhitespace(code: number): boolean {
  return code === 0x20 || (code >= 0x09 && code <= 0x0d);
}

/** `trim`: strips leading and trailing ASCII whitespace in one linear scan. */
export function trimAsciiWhitespace(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isAsciiWhitespace(text.charCodeAt(start))) start += 1;
  while (end > start && isAsciiWhitespace(text.charCodeAt(end - 1))) end -= 1;
  return text.slice(start, end);
}

/**
 * The code points of `text`, each one element of the result. A JavaScript string is a
 * sequence of UTF-16 code units, so `Array.from` is the conversion that keeps a surrogate
 * pair — one reader-visible character — as one element rather than two.
 *
 * Every string operator below indexes this array, which is what makes `substring`, `split`
 * and `index_of` count characters rather than code units (`EXPR-14.1.1`, `EXPR-14.1.7`).
 */
function codePoints(text: string): string[] {
  return Array.from(text);
}

/**
 * `replace(s, find, with)`: every non-overlapping occurrence of `find`, left to right, as
 * literal text. The needle is never a pattern, so no character in it is special
 * (`EXPR-14.1.7`).
 *
 * The scan is over code points, so a needle that is astral text matches at a character
 * boundary and the replacement is inserted whole. An empty `find` has no occurrence rule
 * that is not degenerate, so the caller refuses it before this runs.
 */
export function replaceAllLiteral(text: string, find: string, replacement: string): string {
  const subject = codePoints(text);
  const needle = codePoints(find);
  if (needle.length === 0) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'replaceAllLiteral requires a non-empty needle; the caller refuses it first',
    );
  }
  let result = '';
  let index = 0;
  while (index < subject.length) {
    let matches = index + needle.length <= subject.length;
    for (let offset = 0; matches && offset < needle.length; offset += 1) {
      matches = subject[index + offset] === needle[offset];
    }
    if (matches) {
      result += replacement;
      index += needle.length;
      continue;
    }
    result += subject[index] ?? '';
    index += 1;
  }
  return result;
}

/**
 * `split(s, separator)`: the text between literal occurrences of `separator`, left to right.
 * An empty `separator` is refused by the caller, because splitting on it has no segment rule
 * the language states. An empty subject is one empty segment, not zero segments
 * (`EXPR-14.1.8`).
 */
export function splitLiteral(text: string, separator: string): string[] {
  const subject = codePoints(text);
  const needle = codePoints(separator);
  if (needle.length === 0) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'splitLiteral requires a non-empty separator; the caller refuses it first',
    );
  }
  const segments: string[] = [];
  let start = 0;
  let index = 0;
  while (index < subject.length) {
    let matches = index + needle.length <= subject.length;
    for (let offset = 0; matches && offset < needle.length; offset += 1) {
      matches = subject[index + offset] === needle[offset];
    }
    if (matches) {
      segments.push(subject.slice(start, index).join(''));
      index += needle.length;
      start = index;
      continue;
    }
    index += 1;
  }
  segments.push(subject.slice(start).join(''));
  return segments;
}

/**
 * `substring(s, start, length)`: `length` code points from `start`, clamped to the text.
 *
 * The caller refuses a negative `start` or `length`; here they are non-negative, so the only
 * boundary left is the end of the text: a `start` at or past the end is the empty string, and
 * a window that runs past the end stops at the end (`EXPR-14.1.9`).
 */
export function substringCodePoints(text: string, start: number, length: number): string {
  const subject = codePoints(text);
  if (start >= subject.length || length === 0) return '';
  // The window is clamped before the addition, so a `start + length` pair near the
  // canonical integer ceiling cannot overflow into an imprecise sum.
  const end = length >= subject.length - start ? subject.length : start + length;
  return subject.slice(start, end).join('');
}

/**
 * `index_of(s, find)`: the code-point index of the first literal occurrence of `find`, or
 * `-1` when the text does not contain it. An empty `find` occurs at index `0`, which is the
 * only index it can be said to start at (`EXPR-14.1.10`).
 */
export function indexOfCodePoints(text: string, find: string): number {
  const subject = codePoints(text);
  const needle = codePoints(find);
  if (needle.length === 0) return 0;
  for (let index = 0; index + needle.length <= subject.length; index += 1) {
    let matches = true;
    for (let offset = 0; matches && offset < needle.length; offset += 1) {
      matches = subject[index + offset] === needle[offset];
    }
    if (matches) return index;
  }
  return -1;
}

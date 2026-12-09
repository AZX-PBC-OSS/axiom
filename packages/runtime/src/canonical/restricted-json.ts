import { JsonIngestError } from '../model/errors.js';
import type { JsonIngestReason } from '../model/errors.js';
import { restrictedNumberTextRefusal } from './restricted-value.js';
import {
  MAX_NESTING_DEPTH,
  closeList,
  emptyList,
  hasUnpairedSurrogate,
  memberPath,
  setOwn,
  tooDeep,
} from './restricted.js';

/**
 * The restricted-JSON text reader.
 *
 * The profile is a reader, not a post-hoc validator: duplicate member names, non-integer
 * numbers, lone surrogates and excessive nesting are refused before a value exists. The number
 * spelling rule is `restricted-value.ts`'s, shared with the value walk a YAML front door uses,
 * so one text cannot be refused by one spelling path and admitted by another. The canonical
 * copier in `jcs.ts` shares the same primitives, so text that this reader accepts is in the
 * shape the copier will admit.
 */

const NUMBER_CHARS = new Set([
  '-',
  '+',
  '.',
  'e',
  'E',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
]);

/**
 * A number spelling: the characters a JSON number may carry, containing a digit. Wider than
 * the profile (it admits `+1`, `01`, `.5`), because those are refused for being non-canonical
 * integers, not for being something other than a number.
 */
const NUMBER_SPELLING_PATTERN = /^[-+]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][-+]?[0-9]+)?$/;

const MAX_MEMBER_LABEL_CODE_POINTS = 64;

/**
 * Bounds a duplicate member name for diagnostic prose without splitting UTF-16 surrogate pairs
 * or materialising a full-string array over megabyte-scale untrusted keys.
 */
function boundedMemberLabel(key: string): string {
  if (key.length <= MAX_MEMBER_LABEL_CODE_POINTS) return key;
  let offset = 0;
  let count = 0;
  while (offset < key.length && count < MAX_MEMBER_LABEL_CODE_POINTS) {
    const cp = key.codePointAt(offset);
    offset += cp !== undefined && cp > 0xffff ? 2 : 1;
    count += 1;
  }
  return offset >= key.length ? key : `${key.slice(0, offset)}...`;
}

/**
 * The first code unit a JSON string's plain run cannot carry: an escape introducer, a control
 * character the grammar requires to be escaped, or an unpaired surrogate that has no UTF-8
 * encoding.
 *
 * One walk answers all three, because the run is already in hand and a second scan over a 50 MB
 * value would be work for nothing. The scan is bounded by the run: searching the whole remaining
 * document for a backslash once per string is quadratic in a document made of many short
 * strings, which is exactly the shape a hostile body takes. A run that carries an escape falls
 * through to the character loop, which owns that production and reports the same path and
 * reason.
 */
function stringViolation(
  text: string,
): { readonly reason: 'escape' | 'control' | 'surrogate'; readonly index: number } | undefined {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit === 0x5c) return { reason: 'escape', index };
    if (unit < 0x20) return { reason: 'control', index };
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        index += 1;
        continue;
      }
      // A high surrogate immediately before an escape may be completed by the `\uXXXX` that
      // escape decodes, so the plain run cannot decide the pair: the character loop assembles
      // the value and judges the finished string. Refusing here would reject a well-formed pair
      // spelled with one unit raw and one escaped, which the grammar still produces one string
      // from. A high surrogate before anything else is unpaired and refused.
      if (next === 0x5c) return { reason: 'escape', index };
      return { reason: 'surrogate', index };
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return { reason: 'surrogate', index };
    }
  }
  return undefined;
}

class JsonReader {
  private index = 0;
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  parseDocument(): unknown {
    const value = this.parseValue('$', 0);
    this.skipWhitespace();
    if (this.index !== this.text.length)
      this.fail(
        'unexpected trailing content; a document carries one value and ends there',
        '$',
        'trailing_content',
      );
    return value;
  }

  private fail(message: string, path: string, reason: JsonIngestReason = 'syntax'): never {
    throw new JsonIngestError(message, this.index, path, reason);
  }

  /**
   * Refuses a container that would be the `depth`th level of nesting.
   *
   * The bound counts containers, so it is checked where one is opened rather than where a
   * value is read: `'['.repeat(129) + ']'.repeat(129)` is 129 levels deep whether or not the
   * innermost list is empty, and a check reached only from a child value would admit it.
   */
  private enterContainer(path: string, depth: number): void {
    if (tooDeep(depth + 1)) {
      this.fail(
        `nesting deeper than ${String(MAX_NESTING_DEPTH)} levels; flatten the value so nesting stays within ${String(MAX_NESTING_DEPTH)} levels`,
        path,
        'nesting',
      );
    }
  }

  private skipWhitespace(): void {
    while (this.index < this.text.length) {
      const char = this.text[this.index];
      if (char !== ' ' && char !== '\t' && char !== '\n' && char !== '\r') return;
      this.index += 1;
    }
  }

  private expect(char: string, path: string): void {
    if (this.text[this.index] !== char) this.fail(`expected ${JSON.stringify(char)}`, path);
    this.index += 1;
  }

  private parseValue(path: string, depth: number): unknown {
    this.skipWhitespace();
    const char = this.text[this.index];
    if (char === undefined) {
      this.fail(
        this.text.trim() === ''
          ? 'the document is empty; state one JSON value'
          : 'expected a value, found the end of the document',
        path,
      );
    }
    switch (char) {
      case '{':
        return this.parseObject(path, depth);
      case '[':
        return this.parseArray(path, depth);
      case '"':
        return this.parseString(path);
      case 't':
        return this.parseLiteral('true', true, path);
      case 'f':
        return this.parseLiteral('false', false, path);
      case 'n':
        return this.parseLiteral('null', null, path);
      default:
        return this.parseNumber(path);
    }
  }

  private parseLiteral(text: string, value: boolean | null, path: string): unknown {
    if (this.text.slice(this.index, this.index + text.length) !== text) {
      this.fail(`expected ${text}`, path);
    }
    this.index += text.length;
    return value;
  }

  private parseNumber(path: string): number {
    const start = this.index;
    while (this.index < this.text.length) {
      const char = this.text[this.index];
      if (char === undefined || !NUMBER_CHARS.has(char)) break;
      this.index += 1;
    }
    const text = this.text.slice(start, this.index);
    // The scan stops at the first character that cannot be part of a number, so a document
    // whose value starts with a byte order mark, a letter or a bare sign leaves a token that
    // is not a number at all. That is a syntax refusal, not a claim about an integer spelling
    // the document never had; `NaN` and `Infinity` land here too. The refusal names the
    // admitted shape rather than quoting the text, so no submitted value reaches the message.
    if (!NUMBER_SPELLING_PATTERN.test(text)) {
      this.fail('expected a value; the text at this offset starts no JSON value', path);
    }
    // The profile's number rule lives in `restricted-value`, so a YAML scalar and a JSON token
    // cannot be judged by two different readings of it. The token is still classified before it
    // is converted, so `1.0` can never silently become the integer `1`.
    const refusal = restrictedNumberTextRefusal(text);
    if (refusal !== undefined) this.fail(refusal.detail, path, refusal.reason);
    return Number(text);
  }

  private parseString(path: string): string {
    this.expect('"', path);
    // A string is one value however long it is — a 50 MB body is one member — and appending one
    // code unit at a time made the reader a per-character loop over it. The closing quote is
    // found natively and the run is sliced once; the slice is then walked once for the three
    // things it cannot carry (an escape, a control character, an unpaired surrogate). Searching
    // the remaining document for a backslash instead would be quadratic on a body of many short
    // strings, so the scan never leaves the run.
    const quote = this.text.indexOf('"', this.index);
    if (quote < 0)
      this.fail(
        'unterminated string; close the string with a quote to end it',
        path,
        'unterminated_string',
      );
    const value = this.text.slice(this.index, quote);
    const violation = stringViolation(value);
    if (violation?.reason === 'escape') return this.parseEscapedString(path);
    if (violation !== undefined) {
      this.index += violation.index;
      if (violation.reason === 'control') {
        this.fail(
          'unescaped control character in string; escape the control or remove it, since strings admit only escaped controls',
          path,
          'control_character',
        );
      }
      this.fail(
        'string carries an unpaired surrogate; pair the surrogate or escape the unit, since strings admit only paired surrogates',
        path,
        'unpaired_surrogate',
      );
    }
    this.index = quote + 1;
    return value;
  }

  /**
   * The same string production, one code unit at a time, for a run an escape or a control
   * character interrupts.
   */
  private parseEscapedString(path: string): string {
    let result = '';
    while (true) {
      const char = this.text[this.index];
      if (char === undefined)
        this.fail(
          'unterminated string; close the string with a quote to end it',
          path,
          'unterminated_string',
        );
      this.index += 1;
      if (char === '"') {
        // A lone surrogate has no UTF-8 encoding, and
        // letting it past ingestion lets downstream URI/UTF-8 encoders throw a raw `URIError`.
        if (hasUnpairedSurrogate(result)) {
          this.fail(
            'string carries an unpaired surrogate; pair the surrogate or escape the unit, since strings admit only paired surrogates',
            path,
            'unpaired_surrogate',
          );
        }
        return result;
      }
      if (char === '\\') {
        result += this.parseEscape(path);
        continue;
      }
      if (char < ' ')
        this.fail(
          'unescaped control character in string; escape the control or remove it, since strings admit only escaped controls',
          path,
          'control_character',
        );
      result += char;
    }
  }

  private parseEscape(path: string): string {
    const char = this.text[this.index];
    this.index += 1;
    switch (char) {
      case '"':
        return '"';
      case '\\':
        return '\\';
      case '/':
        return '/';
      case 'b':
        return '\b';
      case 'f':
        return '\f';
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'u': {
        const hex = this.text.slice(this.index, this.index + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex))
          this.fail(
            'invalid unicode escape; write \\u followed by four hex digits',
            path,
            'unicode_escape',
          );
        this.index += 4;
        return String.fromCharCode(Number.parseInt(hex, 16));
      }
      default:
        return this.fail(
          'invalid escape; escape only the characters JSON names',
          path,
          'invalid_escape',
        );
    }
  }

  private parseArray(path: string, depth: number): unknown[] {
    this.enterContainer(path, depth);
    this.expect('[', path);
    const items = emptyList();
    this.skipWhitespace();
    if (this.text[this.index] === ']') {
      this.index += 1;
      closeList(items, 'plain');
      return items;
    }
    while (true) {
      items[items.length] = this.parseValue(`${path}[${String(items.length)}]`, depth + 1);
      this.skipWhitespace();
      if (this.text[this.index] === ',') {
        this.index += 1;
        continue;
      }
      this.expect(']', path);
      closeList(items, 'plain');
      return items;
    }
  }

  private parseObject(path: string, depth: number): Record<string, unknown> {
    this.enterContainer(path, depth);
    this.expect('{', path);
    const result: Record<string, unknown> = {};
    this.skipWhitespace();
    if (this.text[this.index] === '}') {
      this.index += 1;
      return result;
    }
    while (true) {
      this.skipWhitespace();
      const key = this.parseString(path);
      const childPath = memberPath(path, key);
      if (Object.hasOwn(result, key)) {
        this.fail(
          `duplicate object member ${JSON.stringify(boundedMemberLabel(key))}; state each member name once`,
          path,
          'duplicate_member',
        );
      }
      this.skipWhitespace();
      this.expect(':', childPath);
      setOwn(result, key, this.parseValue(childPath, depth + 1));
      this.skipWhitespace();
      if (this.text[this.index] === ',') {
        this.index += 1;
        continue;
      }
      this.expect('}', path);
      return result;
    }
  }
}

/**
 * Ingests JSON text, refusing duplicate object member names before anything validates
 * or hashes it. Numbers are read as canonical JSON integers only, so
 * a float cannot hide behind a spelling like `1.0`.
 */
export function parseRestrictedJson(text: string): unknown {
  return new JsonReader(text).parseDocument();
}

/** Structured refusal returned by {@link tryParseRestrictedJson}. */
export interface RestrictedJsonRefusal {
  readonly code: 'ENGINE_ERROR';
  readonly path: string;
  readonly detail: string;
  readonly offset: number;
  readonly reason: JsonIngestReason;
}

/** Result of parsing restricted-JSON text without throwing. */
export type ParseRestrictedJsonResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly refusal: RestrictedJsonRefusal };

/**
 * Non-throwing restricted-JSON reader. Preserves `JsonIngestError.detail`, `offset`, `path`, and
 * `reason` on refusal instead of throwing.
 */
export function tryParseRestrictedJson(text: string): ParseRestrictedJsonResult {
  try {
    return { ok: true, value: parseRestrictedJson(text) };
  } catch (error) {
    if (error instanceof JsonIngestError) {
      return {
        ok: false,
        refusal: {
          code: 'ENGINE_ERROR',
          path: error.path,
          detail: error.detail,
          offset: error.offset,
          reason: error.reason,
        },
      };
    }
    throw error;
  }
}

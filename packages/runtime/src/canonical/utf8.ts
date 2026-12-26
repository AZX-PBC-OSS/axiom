/**
 * Strict RFC 3629 UTF-8 decoding, the reader beside `utf8BytesOf`.
 *
 * The pair exists for hosts without a platform `TextDecoder` (Hermes is not required to
 * provide one, and the decoders hosts do provide differ in what they accept), so this
 * decoder reads no host global: it walks the bytes itself and refuses every ill-formed or
 * truncated sequence with the offset the caller needs to point at. It is deliberately
 * stricter than a permissive decoder: an artifact whose bytes are not valid UTF-8 is a
 * corrupt input, and decoding it with replacement characters would hash, store, and display
 * a value nobody wrote.
 */

/** The result of decoding UTF-8 bytes: the text, or the first byte of the first bad sequence. */
export type Utf8DecodeOutcome =
  | { readonly ok: true; readonly text: string }
  | {
      readonly ok: false;
      readonly offset: number;
    };
/**
 * Decodes UTF-8 bytes into text, refusing anything RFC 3629 does not define.
 *
 * Lone continuation bytes, overlong two/three/four-byte forms, UTF-16 surrogate code
 * points, values above U+10FFFF, and `FE`/`FF` leads are all refused, as is every truncated
 * sequence. On refusal, `offset` is the zero-based index of the first byte of the first
 * ill-formed or truncated sequence, so a caller can point at where the bytes went wrong.
 * At most one leading BOM is stripped; a later BOM decodes to U+FEFF like any other code
 * point. Any `Uint8Array` is accepted, including a subarray view whose `byteOffset` is not
 * zero.
 */
export function decodeUtf8Strict(bytes: Uint8Array): Utf8DecodeOutcome {
  const length = bytes.length;
  let index = 0;
  // One leading BOM labels the stream as UTF-8 and is not text, so it is dropped; a second
  // one is content and survives as U+FEFF.
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    index = 3;
  }
  const parts: string[] = [];
  let units: number[] = [];
  while (index < length) {
    if (units.length >= CHUNK_CODE_UNITS) {
      parts.push(fromCodeUnits(units));
      units = [];
    }
    const lead = byteAt(bytes, index);
    if (lead < 0x80) {
      units.push(lead);
      index += 1;
      continue;
    }
    let sequenceLength: number;
    let secondLower = 0x80;
    let secondUpper = 0xbf;
    if (lead < 0xc2) {
      // 0x80..0xBF is a lone continuation byte; 0xC0 and 0xC1 only encode overlong forms.
      return refuse(index);
    } else if (lead < 0xe0) {
      sequenceLength = 2;
    } else if (lead < 0xf0) {
      sequenceLength = 3;
      if (lead === 0xe0) secondLower = 0xa0;
      else if (lead === 0xed) secondUpper = 0x9f;
    } else if (lead < 0xf5) {
      sequenceLength = 4;
      if (lead === 0xf0) secondLower = 0x90;
      else if (lead === 0xf4) secondUpper = 0x8f;
    } else {
      // 0xF5..0xFF cannot start a sequence: past U+10FFFF or never defined.
      return refuse(index);
    }
    if (length - index < sequenceLength) return refuse(index);
    const second = byteAt(bytes, index + 1);
    if (second < secondLower || second > secondUpper) return refuse(index);
    let codePoint: number;
    if (sequenceLength === 2) {
      codePoint = ((lead & 0x1f) << 6) | (second & 0x3f);
    } else {
      const third = byteAt(bytes, index + 2);
      if (third < 0x80 || third > 0xbf) return refuse(index);
      if (sequenceLength === 3) {
        codePoint = ((lead & 0x0f) << 12) | ((second & 0x3f) << 6) | (third & 0x3f);
      } else {
        const fourth = byteAt(bytes, index + 3);
        if (fourth < 0x80 || fourth > 0xbf) return refuse(index);
        codePoint =
          ((lead & 0x07) << 18) | ((second & 0x3f) << 12) | ((third & 0x3f) << 6) | (fourth & 0x3f);
      }
    }
    if (codePoint < 0x10000) {
      units.push(codePoint);
    } else {
      const adjusted = codePoint - 0x10000;
      units.push(0xd800 + (adjusted >> 10), 0xdc00 + (adjusted & 0x3ff));
    }
    index += sequenceLength;
  }
  if (units.length > 0) parts.push(fromCodeUnits(units));
  return { ok: true, text: parts.join('') };
}

/**
 * Code units per `fromCharCode` call. Engines cap the argument list a spread call may
 * build, and the cap is not part of the language spec, so the chunk stays well below the
 * smallest cap a mainstream engine is known to impose.
 */
const CHUNK_CODE_UNITS = 0x2000;

function refuse(offset: number): Utf8DecodeOutcome {
  return { ok: false, offset };
}

function byteAt(bytes: Uint8Array, index: number): number {
  const byte = bytes[index];
  // Every read is bounded by `bytes.length` in the decode loop, so an undefined read here
  // is unreachable by construction.
  if (byte === undefined) throw new RangeError(`byte index ${String(index)} out of bounds`);
  return byte;
}

function fromCodeUnits(units: number[]): string {
  return String.fromCharCode(...units);
}

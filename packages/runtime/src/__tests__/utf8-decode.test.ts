import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeUtf8Strict, utf8BytesOf } from '@azx-pbc/axiom-runtime';
import { restoreProperty } from '../../../../test/support/properties.js';

/**
 * The strict UTF-8 reader beside `utf8BytesOf`, on the platform the bindings target.
 *
 * `decodeUtf8Strict` walks the bytes itself rather than reading a platform `TextDecoder`,
 * so a Hermes or bare-JavaScript host gets the same strictness and the same refusal
 * offsets everywhere. The oracle comparisons below borrow Node's `TextDecoder` to check
 * that strictness against the platform's, not to provide it.
 */

/** UTF-8 bytes of a text literal, encoded by the sibling `utf8BytesOf`. */
function bytesOf(text: string): Uint8Array {
  return utf8BytesOf(text);
}

/** A refusal at `offset`, for an exact whole-outcome comparison. */
function refusedAt(offset: number): { ok: false; offset: number } {
  return { ok: false, offset };
}

/** Concatenates byte lists into one buffer, so refusal offsets read as byte positions. */
function bytesOfAll(...byteLists: readonly number[][]): Uint8Array {
  return new Uint8Array(byteLists.flat());
}

describe('the strict UTF-8 decoder', () => {
  it('decodes the empty input to the empty string', () => {
    expect(decodeUtf8Strict(new Uint8Array(0))).toEqual({ ok: true, text: '' });
  });

  it('decodes every encoding boundary code point', () => {
    const samples = [
      'ascii-0123456789',
      '\u0000\u007f',
      '\u0080',
      '\u07ff',
      '\u0800',
      '\uffff',
      '\u{10000}',
      '\u{10ffff}',
      'caf\u00e9 \ud83d\ude00 \u4e2d\u6587',
      '\ud800\udc00\udbff\udfff',
    ];
    for (const sample of samples) {
      expect(decodeUtf8Strict(bytesOf(sample))).toEqual({ ok: true, text: sample });
    }
  });

  it('round-trips a fast-check corpus of arbitrary text through utf8BytesOf', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 64 }), (text) => {
        expect(decodeUtf8Strict(bytesOf(text))).toEqual({ ok: true, text });
      }),
    );
  });

  it('re-encodes decoded bytes back to the same bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 96 }), (bytes) => {
        const outcome = decodeUtf8Strict(bytes);
        if (!outcome.ok) return;
        // A stripped leading BOM is gone by construction, so the round trip is only
        // claimed for input that does not begin with one.
        if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return;
        expect(Array.from(utf8BytesOf(outcome.text))).toEqual(Array.from(bytes));
      }),
    );
  });

  it('agrees with a fatal TextDecoder on a corpus of valid and invalid bytes', () => {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const corpus: readonly number[][] = [
      [0x41, 0x62],
      [0xc3, 0xa9, 0x20, 0xf0, 0x9f, 0x98, 0x80],
      [0xef, 0xbb, 0xbf, 0x41],
      [0x80],
      [0x41, 0x80],
      [0xc0, 0xaf],
      [0xe0, 0x9f, 0xbf],
      [0xed, 0xa0, 0x80],
      [0xf0, 0x8f, 0xbf, 0xbf],
      [0xf4, 0x90, 0x80, 0x80],
      [0xfe],
      [0xff],
      [0xc2],
      [0xe1, 0x80],
      [0xe1, 0x80, 0x41],
      [0xf1, 0x80, 0x80],
    ];
    for (const sample of corpus) {
      const bytes = new Uint8Array(sample);
      const outcome = decodeUtf8Strict(bytes);
      let reference: string | undefined;
      try {
        reference = decoder.decode(bytes);
      } catch {
        reference = undefined;
      }
      expect(outcome.ok === (reference !== undefined), describeBytes(sample)).toBe(true);
      if (outcome.ok && reference !== undefined) expect(outcome.text).toBe(reference);
    }
  });

  it('agrees with a fatal TextDecoder on random bytes it accepts or refuses', () => {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 64 }), (bytes) => {
        const outcome = decodeUtf8Strict(bytes);
        let accepted = true;
        let expected = '';
        try {
          expected = decoder.decode(bytes);
        } catch {
          accepted = false;
        }
        expect(outcome.ok, `bytes ${describeBytes(Array.from(bytes))}`).toBe(accepted);
        if (outcome.ok && accepted) expect(outcome.text).toBe(expected);
      }),
    );
  });

  it('strips at most one leading BOM and preserves a later one', () => {
    expect(decodeUtf8Strict(bytesOf('\ufeffok'))).toEqual({ ok: true, text: 'ok' });
    expect(decodeUtf8Strict(new Uint8Array([0xef, 0xbb, 0xbf]))).toEqual({ ok: true, text: '' });
    expect(decodeUtf8Strict(bytesOf('\ufeff\ufeffok'))).toEqual({
      ok: true,
      text: '\ufeffok',
    });
    // A BOM after any other byte is content.
    expect(decodeUtf8Strict(bytesOf('a\ufeffb'))).toEqual({ ok: true, text: 'a\ufeffb' });
  });

  it('decodes a subarray view with a non-zero byteOffset', () => {
    const payload = bytesOf('h\u00e9llo \ud83d\ude00');
    const buffer = new Uint8Array(3 + payload.length);
    buffer.set([0xff, 0x80, 0xff], 0);
    buffer.set(payload, 3);
    const view = buffer.subarray(3);
    expect(view.byteOffset).toBe(3);
    expect(decodeUtf8Strict(view)).toEqual({ ok: true, text: 'h\u00e9llo \ud83d\ude00' });
    // The result reads only the view's own bytes, not the buffer behind it.
    buffer[0] = 0x41;
    expect(decodeUtf8Strict(view)).toEqual({ ok: true, text: 'h\u00e9llo \ud83d\ude00' });
  });

  it('decodes inputs that span many emission chunks', () => {
    const ascii = 'a'.repeat(100_000);
    expect(decodeUtf8Strict(bytesOf(ascii))).toEqual({ ok: true, text: ascii });
    const astral = '\ud83d\ude00'.repeat(20_000);
    expect(decodeUtf8Strict(bytesOf(astral))).toEqual({ ok: true, text: astral });
    // One chunk exactly at the emission boundary, plus a partial chunk behind it.
    const edge = '\u00e9'.repeat(8_192) + 'b';
    expect(decodeUtf8Strict(bytesOf(edge))).toEqual({ ok: true, text: edge });
  });

  it('decodes ASCII input larger than an engine argument list', () => {
    const ascii = 'a'.repeat(1_000_000);
    expect(decodeUtf8Strict(bytesOf(ascii))).toEqual({ ok: true, text: ascii });
  });

  it('refuses every ill-formed byte class at the first byte of the offending sequence', () => {
    const refusals: readonly (readonly number[])[] = [
      [0x80],
      [0xbf],
      [0xc0, 0xaf],
      [0xc1, 0xbf],
      [0xc2, 0x41],
      [0xe0, 0x9f, 0xbf],
      [0xe0, 0x41],
      [0xed, 0xa0, 0x80],
      [0xf0, 0x8f, 0xbf, 0xbf],
      [0xf4, 0x90, 0x80, 0x80],
      [0xf5],
      [0xfe],
      [0xff],
    ];
    for (const sample of refusals) {
      expect(decodeUtf8Strict(new Uint8Array(sample)), describeBytes(sample)).toEqual(refusedAt(0));
    }
  });

  it('refuses every truncated sequence at the first byte of the incomplete sequence', () => {
    expect(decodeUtf8Strict(new Uint8Array([0xc2]))).toEqual(refusedAt(0));
    expect(decodeUtf8Strict(new Uint8Array([0xe1, 0x80]))).toEqual(refusedAt(0));
    expect(decodeUtf8Strict(new Uint8Array([0xe1, 0x80, 0x41]))).toEqual(refusedAt(0));
    expect(decodeUtf8Strict(new Uint8Array([0xf1, 0x80, 0x80]))).toEqual(refusedAt(0));
    expect(decodeUtf8Strict(new Uint8Array([0xf1, 0x80, 0x80, 0x41]))).toEqual(refusedAt(0));
    // U+D7FF is the code point just below the surrogates, so it survives the ED guard.
    expect(decodeUtf8Strict(new Uint8Array([0xed, 0x9f, 0xbf]))).toEqual({
      ok: true,
      text: '\ud7ff',
    });
  });

  it('reports the first ill-formed sequence, not a later one', () => {
    expect(decodeUtf8Strict(new Uint8Array([0x41, 0x42, 0xf4, 0x90, 0x80, 0xff]))).toEqual(
      refusedAt(2),
    );
    expect(decodeUtf8Strict(new Uint8Array([0x41, 0xe0, 0x9f, 0x80, 0x80]))).toEqual(refusedAt(1));
    expect(decodeUtf8Strict(new Uint8Array([0xff, 0x41, 0x80]))).toEqual(refusedAt(0));
    // A lone continuation byte after valid text is its own offending sequence.
    expect(decodeUtf8Strict(new Uint8Array([0x41, 0x80, 0x41]))).toEqual(refusedAt(1));
  });

  it('refuses a truncated sequence inside a subarray view at the view-relative offset', () => {
    const view = bytesOfAll([0x41], [0xe1, 0x80]).subarray(1);
    expect(view.byteOffset).toBe(1);
    expect(decodeUtf8Strict(view)).toEqual(refusedAt(0));
  });

  it('decodes without a platform TextDecoder', () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'TextDecoder');
    Reflect.deleteProperty(globalThis, 'TextDecoder');
    try {
      expect(globalThis).not.toHaveProperty('TextDecoder');
      const payload = bytesOf('caf\u00e9 \ud83d\ude00');
      expect(decodeUtf8Strict(payload)).toEqual({ ok: true, text: 'caf\u00e9 \ud83d\ude00' });
      expect(decodeUtf8Strict(new Uint8Array([0xed, 0xa0, 0x80]))).toEqual(refusedAt(0));
    } finally {
      restoreProperty(globalThis, 'TextDecoder', saved);
    }
  });
});

function describeBytes(sample: readonly number[]): string {
  return Array.from(sample, (byte) => byte.toString(16).padStart(2, '0')).join(' ');
}

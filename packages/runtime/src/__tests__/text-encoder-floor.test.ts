import { describe, expect, it } from 'vitest';
import { canonicalHash, canonicalHashOwned, sha256Hex, utf8BytesOf } from '@azx-pbc/axiom-runtime';
import { restoreProperty } from '../../../../test/support/properties.js';

/**
 * The hash path is a function of the value alone, on the platform the bindings target.
 *
 * `utf8BytesOf` encodes UTF-8 directly rather than reading a platform `TextEncoder`, so
 * `canonicalHash`, `canonicalHashOwned`, `sha256Hex` and every report seal execute cleanly
 * even when `globalThis.TextEncoder` is unavailable.
 */
describe('the UTF-8 encoder the hash path uses', () => {
  it('hashes without a platform TextEncoder', () => {
    const samples = [
      '',
      'ascii-0123456789',
      '\u0000\u007f',
      '\u0080café\u07ff',
      '\u0800\u05d0\u4e2d\ud7ff\ue000\uffff',
      '\ud800\udc00😀\udbff\udfff',
    ];
    const reference = new TextEncoder();
    const expectedBytes = samples.map((sample) => reference.encode(sample));
    const expectedDigest = canonicalHash({ a: 1, text: 'café 😀' });

    const saved = Object.getOwnPropertyDescriptor(globalThis, 'TextEncoder');
    Reflect.deleteProperty(globalThis, 'TextEncoder');
    try {
      expect(globalThis).not.toHaveProperty('TextEncoder');
      expect(utf8BytesOf('café')).toHaveLength(5);
      expect(sha256Hex('café')).toHaveLength(64);
      expect(canonicalHash({ a: 1 })).toHaveLength(64);
      expect(canonicalHash({ a: 1, text: 'café 😀' })).toBe(expectedDigest);
      expect(canonicalHashOwned({ a: 1, text: 'café 😀' })).toBe(expectedDigest);
      for (let index = 0; index < samples.length; index += 1) {
        const sample = samples[index];
        const expected = expectedBytes[index];
        if (sample === undefined || expected === undefined) continue;
        expect(Array.from(utf8BytesOf(sample))).toEqual(Array.from(expected));
      }
    } finally {
      restoreProperty(globalThis, 'TextEncoder', saved);
    }
  });
});

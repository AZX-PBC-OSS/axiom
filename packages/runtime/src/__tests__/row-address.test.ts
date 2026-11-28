import { describe, expect, it } from 'vitest';
import { decodeRowAddress, encodeRowAddress } from '@azx-pbc/axiom-runtime';

/**
 * A nested row's address, `IDENT-2.1.11`.
 *
 * The composite token is `<type><len>:<key>|<type><len>:<key>`, outermost first. The type tag
 * keeps the integer `7` and the text `"7"` apart, and each key's length makes the separator and
 * the colon inside a host-assigned key data, so two different rows never share an address. The
 * collision table below is the whole point of the type tag and the length prefix.
 */

describe('the composite row address', () => {
  it('encodes each key with its wire type and its own length, outermost first', () => {
    expect(encodeRowAddress(['measure_1', 'photo_2'])).toBe('s9:measure_1|s7:photo_2');
    expect(encodeRowAddress([2, 3])).toBe('n1:2|n1:3');
    expect(encodeRowAddress(['ab', 'c'])).toBe('s2:ab|s1:c');
    expect(encodeRowAddress(['a', 'bc'])).toBe('s1:a|s2:bc');
  });

  it('round-trips every key with its wire type', () => {
    for (const keys of [
      ['outer', 'inner'],
      ['a:b', 'c|d'],
      ['|', ':'],
      ['0', '00'],
      [7, '8'],
      ['7', 8],
      [-12, 0],
    ] as const) {
      const encoded = encodeRowAddress(keys);
      expect(decodeRowAddress(encoded)).toEqual({ ok: true, keys });
    }
  });

  it('does not collide two rows whose keys contain the separators', () => {
    const rows = [
      ['measure_1', 'photo_2'],
      ['measure_1|9:photo_2'],
      ['9:measure_1', 'photo_2'],
      ['measure', '1|9:photo_2'],
      ['a|b', 'c'],
      ['a', 'b|c'],
    ] as const;
    const addresses = rows.map((keys) => encodeRowAddress(keys));
    expect(new Set(addresses).size).toBe(rows.length);
    for (const [index, token] of addresses.entries()) {
      expect(decodeRowAddress(token)).toEqual({ ok: true, keys: rows[index] });
    }
  });

  it('does not collide the integer 7 with the text "7"', () => {
    // The engine keys rows by `rowKeyToken`, where `number:7` and `string:7` are two rows
    // (`IDENT-2.1.4`); an address that stringified both would name one row twice.
    expect(encodeRowAddress([7, '8'])).not.toBe(encodeRowAddress(['7', 8]));
    expect(encodeRowAddress([7])).not.toBe(encodeRowAddress(['7']));
  });

  it('refuses to encode an address with no key or an empty key', () => {
    expect(() => encodeRowAddress([])).toThrow(/needs at least one key/);
    expect(() => encodeRowAddress([''])).toThrow(/must not be empty/);
    // A lone surrogate has no UTF-8 form, so it cannot be a row key a report states.
    expect(() => encodeRowAddress(['\ud800'])).toThrow(/unpaired surrogate/);
  });

  it.each([
    ['', /needs at least one key/],
    ['x:a', /no wire type/],
    ['s0:', /empty key/],
    ['s5:ab', /characters where fewer remain/],
    ['s1:a|', /ends with a separator/],
    ['s1:as2:b', /no separator/],
    ['s1:a|s1', /no length/],
    ['n3:007', /non-integer key/],
    ['n16:9007199254740992', /safe integer range/],
  ] as const)('refuses to decode %j', (token, message) => {
    const decoded = decodeRowAddress(token);
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.detail).toMatch(message);
  });
});

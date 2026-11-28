import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  decodeRowAddress,
  encodeRowAddress,
  rowKeyToken,
} from '@azx-pbc/axiom-runtime';
import type { RowAddressKey } from '@azx-pbc/axiom-runtime';
import { propertyOptions } from '../support/property.js';

/**
 * The composite row address is an injective, reversible encoding.
 *
 * A nested row is named `<type><length>:<key>|<type><length>:<key>`, outermost first. The type
 * keeps the integer `7` and the text `"7"` apart, and the length makes a separator inside a
 * host-assigned key data rather than syntax, so two distinct `(outer, inner)` pairs must never
 * share a token. The example suite pins the collision table; the property below generates keys
 * drawn from the separators, digits and the empty string, and states the invariant for the whole
 * set: encodable addresses are distinct and decode back to the same typed keys, and an empty key
 * is a typed refusal rather than a token that could collide with another row.
 */

const addressKey: fc.Arbitrary<RowAddressKey> = fc.oneof(
  fc.string({ maxLength: 8 }),
  fc.integer({ min: -1_000, max: 1_000 }),
  fc.constantFrom('', '|', ':', '0', '00', 'a|b', '1:2', '9:measure_1', '|9:photo_2'),
);

const address = fc.array(addressKey, { minLength: 1, maxLength: 3 });

/**
 * Distinct key sequences, compared by their wire-typed spelling rather than object identity.
 *
 * `JSON.stringify` keeps `[7]` and `['7']` distinct as *inputs* while the address must keep them
 * distinct as *values*; the selector therefore states the same wire type `rowKeyToken` does, so a
 * generated pair never asks the encoder to disprove a collision the input already contains.
 */
const distinctAddresses = fc.uniqueArray(address, {
  selector: (keys) => keys.map((key) => `${typeof key}:${String(key)}`).join('|'),
  minLength: 2,
  maxLength: 8,
});

describe('the composite row address', () => {
  it('is injective over generated key pairs and decodes back', () => {
    fc.assert(
      fc.property(distinctAddresses, (addresses) => {
        const tokens = new Map<string, readonly RowAddressKey[]>();
        for (const keys of addresses) {
          if (keys.some((key) => key === '')) {
            // The encoder refuses an empty key. Proving the refusal here is what keeps an empty
            // key from being silently encoded as some other row's token.
            expect(() => encodeRowAddress(keys)).toThrow(AxiomError);
            continue;
          }
          const token = encodeRowAddress(keys);
          expect(tokens.has(token)).toBe(false);
          tokens.set(token, keys);
          expect(decodeRowAddress(token)).toEqual({ ok: true, keys });
        }
      }),
      propertyOptions(),
    );
  });

  it('separates the wire type of a row key token', () => {
    // `rowKeyToken` is the per-key identity a report uses: the integer `7` and the text `"7"`
    // are different rows, and a key that itself contains the separator cannot shift the prefix.
    fc.assert(
      fc.property(
        fc.oneof(fc.integer({ min: -1_000, max: 1_000 }), fc.string({ maxLength: 8 })),
        fc.oneof(fc.integer({ min: -1_000, max: 1_000 }), fc.string({ maxLength: 8 })),
        (left, right) => {
          const sameTypeAndValue = typeof left === typeof right && left === right;
          if (sameTypeAndValue) {
            expect(rowKeyToken(left)).toBe(rowKeyToken(right));
            return;
          }
          expect(rowKeyToken(left)).not.toBe(rowKeyToken(right));
        },
      ),
      propertyOptions(),
    );
  });

  it('refuses an address whose key space cannot name a row', () => {
    expect(() => encodeRowAddress([])).toThrow(AxiomError);
    expect(() => encodeRowAddress([''])).toThrow(AxiomError);
    expect(() => encodeRowAddress(['outer', ''])).toThrow(AxiomError);
    // A non-safe integer and the negative zero have no canonical spelling, so neither is a key.
    expect(() => encodeRowAddress([2 ** 53])).toThrow(AxiomError);
    expect(() => encodeRowAddress([-0])).toThrow(AxiomError);
  });

  it('refuses a token that is not a complete address rather than guessing a row', () => {
    for (const token of ['', 'x:a', '0:', '5:ab', '1:a|', '1:a2:b', '1:a|1']) {
      const decoded = decodeRowAddress(token);
      expect(decoded.ok).toBe(false);
    }
  });
});

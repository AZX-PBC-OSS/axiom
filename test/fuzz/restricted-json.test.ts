import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  JsonIngestError,
  canonicalHash,
  canonicalHashOwned,
  canonicalizeOwned,
  canonicalizeRestricted,
  parseRestrictedJson,
  sha256Hex,
} from '@azx-pbc/axiom-runtime';
import { FUZZ_RUNS as RUNS, restrictedValue, wireValue } from '../support/arbitraries.js';
import { announce, fuzzParameters } from '../support/systematic.js';

/**
 * Property and fuzz coverage for the restricted-JSON boundary.
 *
 * Three contracts, each a different failure class: a generated value survives the round trip
 * through text, its canonical text is a fixpoint, and arbitrary text either parses or raises
 * the language's own ingest error, never an untyped failure and never a hang. A fourth
 * covers the trusted entry a sealed report is hashed through: it must emit exactly the bytes
 * the restricted entry emits for every value in the profile.
 *
 * The generated values are the shared arbitraries in `test/support/arbitraries.ts`, so the
 * evaluator properties read records of the same profile this boundary proves.
 *
 * `FC_SEED` controls deterministic replay (including negative seeds fast-check prints), and
 * `FUZZ_RUNS` raises the budget without changing the property: the suite runs a modest number
 * per commit, and a scheduled or manual run turns the same file into a fuzzer.
 */

beforeAll(() => {
  announce('restricted-json', RUNS);
});

describe('restricted JSON', () => {
  it('round-trips a generated value through its text', { timeout: 300_000 }, () => {
    fc.assert(
      fc.property(restrictedValue, (value) => {
        expect(parseRestrictedJson(JSON.stringify(value))).toEqual(value);
      }),
      fuzzParameters(RUNS),
    );
  });

  it('treats canonical text as a fixpoint', { timeout: 300_000 }, () => {
    fc.assert(
      fc.property(restrictedValue, (value) => {
        const canonical = canonicalizeRestricted(value);
        const reparsed = parseRestrictedJson(canonical);
        expect(reparsed).toEqual(value);
        expect(canonicalizeRestricted(reparsed)).toBe(canonical);
      }),
      fuzzParameters(RUNS),
    );
  });

  it('refuses arbitrary text only with its own ingest error', { timeout: 300_000 }, () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (text) => {
        try {
          parseRestrictedJson(text);
        } catch (error) {
          expect(error).toBeInstanceOf(JsonIngestError);
        }
      }),
      fuzzParameters(RUNS),
    );
  });

  it('emits the restricted bytes and hash for a value the engine owns', {
    timeout: 300_000,
  }, () => {
    // The trusted entry skips the copy that proves the profile, so the property that keeps it
    // honest is byte equality with the entry that does prove it, for every wire value rather than
    // only the shapes a report happens to have today.
    fc.assert(
      fc.property(wireValue, (value) => {
        const restricted = canonicalizeRestricted(value);
        expect(canonicalizeOwned(value)).toBe(restricted);
        expect(canonicalHashOwned(value)).toBe(canonicalHash(value));
        // The trusted hash skips `sha256Hex`'s surrogate scan; the bytes it hashes are the
        // ones the restricted entry produced, so the digest cannot move.
        expect(canonicalHashOwned(value)).toBe(sha256Hex(restricted));
      }),
      fuzzParameters(RUNS),
    );
  });

  it('keeps both entries byte-identical under a poisoned Object.prototype', {
    timeout: 300_000,
  }, () => {
    // A host-installed `toJSON` is ambient code, and a serialiser that reads it through the
    // prototype chain would follow it. Both entries therefore hand the serialiser a shield
    // copy; if either stopped doing so, the bytes would follow the ambient function, and with a
    // function returning a constant, two different values would seal with one digest.
    Object.defineProperty(Object.prototype, 'toJSON', {
      value: () => 'polluted',
      configurable: true,
      writable: true,
    });
    try {
      fc.assert(
        fc.property(wireValue, (value) => {
          const restricted = canonicalizeRestricted(value);
          expect(canonicalizeOwned(value)).toBe(restricted);
          expect(canonicalHashOwned(value)).toBe(canonicalHash(value));
        }),
        fuzzParameters(RUNS),
      );
      expect(canonicalHashOwned({ a: 1 })).not.toBe(canonicalHashOwned({ b: 2 }));
      expect(canonicalizeOwned({ a: 1, list: [2, 3] })).toBe('{"a":1,"list":[2,3]}');
    } finally {
      Reflect.deleteProperty(Object.prototype, 'toJSON');
    }
  });

  it('keeps an own __proto__ member as data in both entries', { timeout: 300_000 }, () => {
    // `Object.fromEntries` is how the generator builds a record with that name; the copy the
    // restricted entry makes must not turn it into a prototype, and the trusted entry must
    // spell the same member.
    const value = Object.fromEntries([
      ['__proto__', { polluted: true }],
      ['a', 1],
    ]);
    expect(Object.hasOwn(value, '__proto__')).toBe(true);
    expect(canonicalizeOwned(value)).toBe(canonicalizeRestricted(value));
    expect(canonicalizeOwned(value)).toBe('{"__proto__":{"polluted":true},"a":1}');
  });

  it('replays deterministically when FC_SEED is set (including negative seeds)', () => {
    const first = fc.sample(restrictedValue, fuzzParameters(15, { FC_SEED: '-13579' }));
    const replay = fc.sample(restrictedValue, fuzzParameters(15, { FC_SEED: '-13579' }));
    const different = fc.sample(restrictedValue, fuzzParameters(15, { FC_SEED: '24680' }));
    expect(replay).toEqual(first);
    expect(different).not.toEqual(first);
  });
});

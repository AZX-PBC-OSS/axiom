import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  canonicalizeRestricted,
  isWireValue,
  parseRestrictedJson,
  sameWireValue,
} from '@azx-pbc/axiom-runtime';
import { FUZZ_RUNS, restrictedValue, wireValue } from '../support/arbitraries.js';

/**
 * The restricted canonical form round-trips through the text a peer stores.
 *
 * The profile's own reader is the only reader a stored report crosses: text written by
 * `canonicalizeRestricted` must parse back to the value it came from, and the value `JSON.parse`
 * recovers from the same text must be one the wire contract admits. A canonical form that lost
 * a member, reordered a list or rewrote a string would give two peers two values from one report.
 *
 * The generated inputs are the shared arbitraries (`test/support/arbitraries.ts`), so the values
 * the evaluator properties read are drawn from the same profile this boundary proves. A
 * `number` outside the safe-integer range and `-0` are excluded from the generator because the
 * profile refuses them; that refusal is a separate property below.
 */

describe('the restricted canonical form round-trips', () => {
  it('parses its own canonical text back to an equal value', () => {
    fc.assert(
      fc.property(restrictedValue, (value) => {
        const canonical = canonicalizeRestricted(value);
        const parsed = parseRestrictedJson(canonical);
        expect(isWireValue(parsed)).toBe(true);
        if (!isWireValue(parsed)) return;
        expect(canonicalizeRestricted(parsed)).toBe(canonical);
        // The value the input parser produced is wire data too, so the two agree structurally
        // rather than merely by their canonical spelling.
        expect(isWireValue(value)).toBe(true);
        if (!isWireValue(value)) return;
        expect(sameWireValue(parsed, value)).toBe(true);
      }),
      { numRuns: FUZZ_RUNS },
    );
  });

  it('keeps the value JSON.parse recovers from canonical text inside the wire profile', () => {
    fc.assert(
      fc.property(wireValue, (value) => {
        const canonical = canonicalizeRestricted(value);
        // The host half of the round trip: text written by this engine is valid JSON to a host
        // parser, and what comes back is still a value the wire contract admits.
        const reparsed: unknown = JSON.parse(canonical);
        expect(isWireValue(reparsed)).toBe(true);
        if (!isWireValue(reparsed)) return;
        expect(canonicalizeRestricted(reparsed)).toBe(canonical);
        expect(isWireValue(value)).toBe(true);
        if (!isWireValue(value)) return;
        expect(sameWireValue(reparsed, value)).toBe(true);
      }),
      { numRuns: FUZZ_RUNS },
    );
  });

  it('refuses the primitives the profile excludes with its own error, never a host fault', () => {
    const excluded: readonly unknown[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -0,
      1.5,
      Number.MAX_SAFE_INTEGER + 1,
      10n,
      undefined,
      () => undefined,
      Symbol('excluded'),
      '\ud800',
      { member: '\udfff' },
    ];
    for (const value of excluded) {
      expect(
        () => canonicalizeRestricted(value),
        `canonicalizeRestricted accepted ${String(value)}`,
      ).toThrow(AxiomError);
    }
  });
});

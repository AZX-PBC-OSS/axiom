import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { canonicalizeRestricted, evaluate, isRecord } from '@azx-pbc/axiom-runtime';
import {
  artifactArbitrary,
  evaluationInputArbitrary,
  recordArbitrary,
} from './evaluator-generators.js';
import { propertyOptions, reverseMemberOrder } from '../support/property.js';

/**
 * Determinism of the stateless evaluator.
 *
 * The report is evidence only when the same artifact and record reproduce the same bytes on any
 * host: nothing here reads an internal, and the comparison is the canonical text and the digest a
 * peer stores. The record is read twice and then read once more with every object's member order
 * reversed — a host's insertion order is not part of the value, so it cannot be part of the
 * digest.
 */

describe('the evaluator is deterministic', () => {
  it('answers the same canonical bytes and reportHash for one artifact and record', () => {
    fc.assert(
      fc.property(artifactArbitrary, evaluationInputArbitrary, (compiled, input) => {
        const first = evaluate(compiled, input, {});
        const second = evaluate(compiled, input, {});
        expect(canonicalizeRestricted(second)).toBe(canonicalizeRestricted(first));
        expect(second.reportHash).toBe(first.reportHash);
      }),
      propertyOptions(),
    );
  });

  it('does not depend on the order the caller inserted record members', () => {
    fc.assert(
      fc.property(artifactArbitrary, recordArbitrary, (compiled, values) => {
        const permuted = reverseMemberOrder(values);
        if (!isRecord(permuted)) throw new Error('a generated record reversed is a record');
        const forward = evaluate(compiled, { values }, {});
        const reversed = evaluate(compiled, { values: permuted }, {});
        expect(canonicalizeRestricted(reversed)).toBe(canonicalizeRestricted(forward));
        expect(reversed.reportHash).toBe(forward.reportHash);
      }),
      propertyOptions(),
    );
  });

  it('does not depend on the order the caller inserted context members', () => {
    fc.assert(
      fc.property(artifactArbitrary, recordArbitrary, (compiled, values) => {
        const context = { visit_date: '2026-01-01', band: 'gold' };
        const permuted = reverseMemberOrder(context);
        if (!isRecord(permuted)) throw new Error('the context is a record');
        const forward = evaluate(compiled, { values, context }, {});
        const reversed = evaluate(compiled, { values, context: permuted }, {});
        expect(reversed.reportHash).toBe(forward.reportHash);
      }),
      propertyOptions(),
    );
  });
});

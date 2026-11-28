import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  isWireValue,
  sameWireValue,
  toWireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * A record member named `__proto__` is a member, not a prototype.
 *
 * `JSON.parse` gives `{"__proto__": …}` an *own* property, but a plain assignment into a fresh
 * object runs the inherited accessor: the value is dropped, or an object becomes the record's
 * prototype. Either way the record the reader returned holds something the declared type cannot
 * describe, `isWireValue` refuses it, and `canonicalizeRestricted` throws — while a report body
 * built from it can still carry the inherited value that `reportHash` does not bind.
 *
 * The artifact compiler refuses `__proto__` as a field id, so this is reachable only through the
 * reader/`evaluate` doors that accept hand-written declarations. They must still be total.
 */

const RECORD = (): unknown =>
  JSON.parse('{"__proto__":{"minor":"1","currency":"AUD","scale":2},"ok":"y"}');

const DECLARATION = {
  primitive: 'record',
  fields: [
    { fieldId: '__proto__', primitive: 'money' },
    { fieldId: 'ok', primitive: 'string' },
  ],
} as const;

describe('a record whose declared member is named __proto__', () => {
  it('keeps the member as an own property and a plain prototype', () => {
    const record = toWireValue(RECORD(), '$', DECLARATION);
    if (typeof record !== 'object' || record === null) throw new Error('not a record');
    expect(Object.getOwnPropertyNames(record)).toEqual(['__proto__', 'ok']);
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
    expect(Object.hasOwn(record, '__proto__')).toBe(true);
  });

  it('produces a value the runtime itself admits', () => {
    const record = toWireValue(RECORD(), '$', DECLARATION);
    expect(isWireValue(record)).toBe(true);
    expect(canonicalizeRestricted(record)).toBe(
      '{"__proto__":{"currency":"AUD","minor":"1","scale":2},"ok":"y"}',
    );
  });

  it('is not equal to a record that lacks the member', () => {
    // Equality reads own members; before the fix the dropped member made these two equal, so a
    // report hash could not distinguish them.
    const record = toWireValue(RECORD(), '$', DECLARATION);
    expect(sameWireValue(record, { ok: 'y' })).toBe(false);
    expect(sameWireValue(record, toWireValue(RECORD(), '$', DECLARATION))).toBe(true);
  });
});

/**
 * A record the declaration does not close — a `record` context root is the shape that reaches
 * this — is read member-by-member against the published wire contract, whose `$defs/wireValue`
 * bounds an object's member names to the identifier grammar and whose `report.v1.json` reuses
 * that definition for a rule's `value` and `params`. A name outside it is refused at the
 * member's own path, at any depth, so a sealed report cannot carry one.
 */
describe('a record the declaration does not close', () => {
  const OPEN = { primitive: 'record' } as const;

  it('admits canonical member names at any depth', () => {
    expect(toWireValue({ total: 1, applicant: { line1: '1 Main St' } }, '$.root', OPEN)).toEqual({
      total: 1,
      applicant: { line1: '1 Main St' },
    });
  });

  it("refuses a member name outside the pattern at the member's own path", () => {
    expect(() => toWireValue({ 'Total Amount': 1 }, '$.root', OPEN)).toThrow('$.root.Total Amount');
  });

  it('descends into an array, naming the index as well as the member', () => {
    expect(() => toWireValue({ rows: [{ total: 1 }, { Total: 2 }] }, '$.root', OPEN)).toThrow(
      '$.root.rows[1].Total',
    );
  });

  it('applies the member rule to a record inside an untyped wire array', () => {
    expect(() => toWireValue([{ Total: 1 }], '$.root', { primitive: 'array' })).toThrow(
      '$.root[0].Total',
    );
  });
});

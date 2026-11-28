import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  copyRestricted,
  isWireValue,
  parseRestrictedJson,
  sameWireValue,
} from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';

/**
 * One structural identity for canonical wire values.
 *
 * The reactive store compares a derived value with the one it last published, and a host
 * matching a value against a served option asks the same question. Both call this function,
 * so the cases below are the contract for "the same value": exact domain, exact digits, list
 * order included, record member order not.
 */

const money = (minor: string, currency: string, scale: number): WireValue => ({
  minor,
  currency,
  scale,
});

const timeslot = (slotId: string, start: string, end: string): WireValue => ({
  slotId,
  localDate: start.slice(0, 10),
  start,
  end,
});

describe('sameWireValue', () => {
  it.each([
    ['equal strings', 'Brie', 'Brie', true],
    ['different strings', 'Brie', 'brie', false],
    ['equal integers', 7, 7, true],
    ['negative zero is not the integer zero', -0, 0, false],
    ['a non-integer number is outside the wire domain', 1.5, 1.5, false],
    ['an integer and its digits as text', 7, '7', false],
    ['equal canonical decimals', '1.5', '1.5', true],
    ['two decimal spellings', '1.5', '1.50', false],
    ['booleans', true, false, false],
    ['null is a value, not absence', null, null, true],
    ['null against a value', null, '0', false],
  ])('%s', (_label, left, right, expected) => {
    expect(sameWireValue(left, right)).toBe(expected);
  });

  it('treats an absent value as absent, never as a value', () => {
    expect(sameWireValue(undefined, undefined)).toBe(true);
    expect(sameWireValue(undefined, null)).toBe(false);
    expect(sameWireValue(null, undefined)).toBe(false);
  });

  it.each([
    ['the same amount', money('1050', 'AUD', 2), money('1050', 'AUD', 2), true],
    ['another currency', money('1050', 'AUD', 2), money('1050', 'NZD', 2), false],
    ['another scale', money('1050', 'AUD', 2), money('1050', 'AUD', 3), false],
    ['another amount', money('1050', 'AUD', 2), money('1051', 'AUD', 2), false],
  ])('distinguishes money by %s', (_label, left, right, expected) => {
    expect(sameWireValue(left, right)).toBe(expected);
  });

  it('compares a timeslot by its whole value, not by its slot identity', () => {
    const slot = timeslot('slot_1', '2026-11-20T09:00:00.000Z', '2026-11-20T10:00:00.000Z');
    const same = timeslot('slot_1', '2026-11-20T09:00:00.000Z', '2026-11-20T10:00:00.000Z');
    const rescheduled: WireValue = {
      slotId: 'slot_1',
      localDate: '2026-11-21',
      start: '2026-11-20T09:00:00.000Z',
      end: '2026-11-20T10:00:00.000Z',
    };
    expect(sameWireValue(slot, same)).toBe(true);
    // A host may re-serve one slot with a new range; the value the form holds changed even
    // though the slot it names did not, and a store that ignored the range would not re-render.
    expect(
      sameWireValue(
        slot,
        timeslot('slot_1', '2026-11-20T11:00:00.000Z', '2026-11-20T12:00:00.000Z'),
      ),
    ).toBe(false);
    expect(sameWireValue(slot, rescheduled)).toBe(false);
  });

  it('compares list order but not record member order', () => {
    expect(sameWireValue(['Blue', 'Brie'], ['Blue', 'Brie'])).toBe(true);
    expect(sameWireValue(['Blue', 'Brie'], ['Brie', 'Blue'])).toBe(false);
    expect(sameWireValue(['Blue'], ['Blue', 'Brie'])).toBe(false);
    expect(sameWireValue({ a: '1', b: '2' }, { b: '2', a: '1' })).toBe(true);
    expect(sameWireValue({ a: '1' }, { a: '1', b: '2' })).toBe(false);
    expect(sameWireValue({ a: '1' }, { b: '1' })).toBe(false);
  });

  it('compares nested values member by member', () => {
    const record = { f_name: 'Ada', f_scores: ['1', '2'], f_fee: money('100', 'AUD', 2) };
    expect(
      sameWireValue(record, { f_fee: money('100', 'AUD', 2), f_scores: ['1', '2'], f_name: 'Ada' }),
    ).toBe(true);
    expect(sameWireValue(record, { ...record, f_scores: ['2', '1'] })).toBe(false);
  });

  it('never confuses a list with a record that shares its member count', () => {
    expect(sameWireValue(['1', '2'], { 0: '1', 1: '2' })).toBe(false);
  });
});

describe('isWireValue', () => {
  /** An `Array` subclass: the profile refuses its prototype as it refuses any class instance. */
  class Items extends Array<unknown> {}

  /** The classes the pre-flight admits. Each is a value the copier must also accept. */
  const admitted: readonly (readonly [string, unknown])[] = [
    ['a string', 'Brie'],
    ['an integer', 7],
    ['null', null],
    ['a list of scalars', ['1', 2, null]],
    ['a record of scalars', { f_name: 'Ada', f_scores: ['1'] }],
    ['a money value', money('100', 'AUD', 2)],
  ];

  /** The classes the pre-flight refuses. Each is a value the copier must also refuse. */
  const refused: readonly (readonly [string, unknown])[] = [
    ['a float', 1.5],
    ['the negative zero', -0],
    ['an unsafe integer', Number.MAX_SAFE_INTEGER + 1],
    ['undefined', undefined],
    ['a function', () => undefined],
    ['a bigint', 1n],
    // The profile refuses each of these by class (`CANON-1.1.3`), so the predicate a caller
    // uses as a pre-flight must give the same answer the copier gives.
    ['a Date', new Date(0)],
    ['a Map', new Map([['a', 1]])],
    ['a Set', new Set([1])],
    ['a class instance', new (class Instance {})()],
    ['an object with a non-plain prototype', Object.create({ a: 1 })],
    ['a nested class instance', { f_at: new Date(0) }],
    ['a boxed string', new String('a')],
    ['an array subclass', new Items()],
    ['a sparse array', Array(1)],
    ['an array with a named member', Object.assign([1], { extra: true })],
    ['a symbol-keyed object', { [Symbol('k')]: 1 }],
    ['an accessor', Object.defineProperty({}, 'a', { enumerable: true, get: () => 1 })],
    ['a non-enumerable member', Object.defineProperty({}, 'a', { value: 1, enumerable: false })],
    ['a toJSON method', { a: 1, toJSON: () => 1 }],
    // A lone surrogate has no UTF-8 encoding, so canonicalisation would hash replacement
    // characters: the copier refuses the value and the member name alike.
    ['a lone surrogate', '\uD800'],
    ['a lone surrogate in a value', { f_name: '\uD800' }],
    ['a lone surrogate as a member name', { '\uD800': 1 }],
  ];

  it.each(admitted)('admits %s', (_label, value) => {
    expect(isWireValue(value)).toBe(true);
  });

  it.each(refused)('refuses %s', (_label, value) => {
    expect(isWireValue(value)).toBe(false);
  });

  it('refuses nesting past the canonical profile’s bound', () => {
    let nested: unknown = null;
    for (let depth = 0; depth < 129; depth += 1) nested = [nested];
    expect(isWireValue(nested)).toBe(false);
    expect(() => canonicalizeRestricted(nested)).toThrow(/nesting/);
  });

  it('admits a shared subtree without mistaking it for a cycle', () => {
    const shared = { value: 1 };
    expect(isWireValue({ left: shared, right: shared })).toBe(true);
  });

  it('refuses a cycle instead of overflowing the caller’s stack', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(isWireValue(cyclic)).toBe(false);
    expect(() => canonicalizeRestricted(cyclic)).toThrow(/cycle/);
  });

  it('refuses a lone surrogate for the reason the copier gives, and admits a well-formed pair', () => {
    // The predicate's answer is pinned by the refusal table; this pins the copier's *reason* and
    // the positive control, so the repair cannot be "fixed" later by refusing all non-ASCII.
    expect(() => canonicalizeRestricted('\uD800')).toThrow(/surrogate/u);
    expect(() => canonicalizeRestricted({ '\uD800': 1 })).toThrow(/surrogate/u);
    expect(isWireValue('\uDBFF\uDFFF')).toBe(true);
    expect(canonicalizeRestricted('\uDBFF\uDFFF')).toBeDefined();
  });

  it('agrees with the canonical copier on every class this file names', () => {
    // The predicate's contract is that a pre-flight pass gives the answer canonicalisation would
    // give. Both tables are walked, in both directions, so a class one side grows without the
    // other fails here instead of shipping a pre-flight weaker than the profile it claims to read.
    for (const [label, value] of refused) {
      expect(isWireValue(value), label).toBe(false);
      expect(() => canonicalizeRestricted(value), label).toThrow(/restricted JSON refuses/u);
    }
    for (const [label, value] of admitted) {
      expect(isWireValue(value), label).toBe(true);
      expect(canonicalizeRestricted(value), label).toBeDefined();
    }
  });

  it('admits a data member named toJSON, and refuses a callable one, on both sides', () => {
    // One rule decides both answers (`objectShapeViolation`): `CANON-1.1.3` refuses the
    // `toJSON` *method* a JSON writer would invoke, not the name, so a data member with that
    // name is an ordinary string key. A unification that made either side diverge — the
    // pre-flight refusing the name, or the copier admitting the method — fails here.
    const data = parseRestrictedJson('{"toJSON":1}');
    expect(isWireValue(data)).toBe(true);
    expect(copyRestricted(data)).toEqual({ toJSON: 1 });
    expect(canonicalizeRestricted(data)).toBe('{"toJSON":1}');

    const method = { a: 1, toJSON: () => 1 };
    expect(isWireValue(method)).toBe(false);
    expect(() => canonicalizeRestricted(method)).toThrow(/toJSON/);
  });
});

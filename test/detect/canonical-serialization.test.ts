import { afterEach, describe, expect, it } from 'vitest';
import {
  canonicalHash,
  canonicalHashOwned,
  canonicalizeOwned,
  canonicalizeRestricted,
  copyRestricted,
  isWireValue,
  parseRestrictedJson,
  toWireValue,
} from '@azx-pbc/axiom-runtime';
import { formatMessage } from '@azx-pbc/axiom-runtime/messages';
import type { CompiledMessage, MessageNode } from '@azx-pbc/axiom-runtime';

/**
 * Boundary checks for canonical serialisation and plural message counts.
 *
 * The questions are the ones the fix has to answer at the boundary of its own claim:
 * does the shielding hold on *every* entry that serialises, is the copy a function of the
 * source alone, does the wire reader agree with its own predicate, and is the message-count
 * spelling admitted once on every plural path. Every case here pins the shipped behaviour.
 */

afterEach(() => {
  Reflect.deleteProperty(Object.prototype, 'toJSON');
  Reflect.deleteProperty(Object.prototype, 'f_review_ambient');
});

const POUND: readonly MessageNode[] = [{ kind: 'pound' }];

/** A plural whose `one`/`other` branches render `#`, so branch and amount are both visible. */
function poundPlural(locale: string, offset: number): CompiledMessage {
  return {
    source: '{count, plural, one {#} other {#}}',
    locale,
    nodes: [
      {
        kind: 'plural',
        name: 'count',
        offset,
        cases: {
          one: [{ kind: 'content', value: 'one ' }, ...POUND],
          other: [{ kind: 'content', value: 'other ' }, ...POUND],
        },
      },
    ],
  };
}

describe('the serialiser input is shielded on both entries', () => {
  it('keeps the trusted entry independent of an ambient Object.prototype.toJSON', () => {
    const value = { a: 1, list: [2, 3] };
    const restricted = canonicalizeRestricted(value);
    const digest = canonicalHash(value);
    // A primitive result ends the library's `toJSON` chain without the fresh-object loop.
    Object.defineProperty(Object.prototype, 'toJSON', {
      value: () => 'polluted',
      configurable: true,
      writable: true,
    });
    try {
      // `canonicalizeRestricted` shields its input, and `canonicalizeOwned` copies onto
      // prototype-less containers too, so neither entry reaches the installed member.
      expect(canonicalizeOwned(value)).toBe(restricted);
      expect(canonicalHashOwned(value)).toBe(digest);
    } finally {
      Reflect.deleteProperty(Object.prototype, 'toJSON');
    }
  });

  it('does not hash two different owned bodies alike under an ambient toJSON', () => {
    Object.defineProperty(Object.prototype, 'toJSON', {
      value: () => 'polluted',
      configurable: true,
      writable: true,
    });
    try {
      expect(canonicalHashOwned({ a: 1 })).not.toBe(canonicalHashOwned({ b: 2 }));
    } finally {
      Reflect.deleteProperty(Object.prototype, 'toJSON');
    }
  });
});

describe('a plain copy is not shaped by an ambient accessor', () => {
  it('does not let an inherited setter drop a member from the copy a caller stores', () => {
    const name = 'f_review_ambient';
    const source: Record<string, unknown> = {};
    Object.defineProperty(source, name, { value: 1, enumerable: true, configurable: true });
    Object.defineProperty(Object.prototype, name, {
      get: () => undefined,
      set: () => {},
      configurable: true,
    });
    try {
      // The shielded copy (the serialiser's input) is built on a null-prototype record, so
      // `setOwn` cannot reach the inherited setter and the bytes keep the member.
      const hashed = canonicalizeRestricted(source);
      expect(hashed).toBe(`{"${name}":1}`);
      // `setOwn` routes an occupied name through `defineProperty`, so the plain copy a caller
      // receives and the wire reader stores carries the same member the bytes were taken from.
      const copied = copyRestricted(source);
      expect(canonicalizeRestricted(copied)).toBe(hashed);
      expect(copied).toEqual({ [name]: 1 });
    } finally {
      Reflect.deleteProperty(Object.prototype, name);
    }
  });
});

describe('the wire reader agrees with its own predicate about a data toJSON member', () => {
  it('admits into engine state the record `isWireValue` admits', () => {
    // One shared `objectShapeViolation` refuses the callable `toJSON` only, so the reader and
    // the runtime's pre-flight give one answer for a declared data member with that name while
    // open records hold member names to the lower-case identifier grammar.
    const declared = {
      primitive: 'record' as const,
      fields: [{ fieldId: 'toJSON', primitive: 'integer' as const }],
    };
    const read = toWireValue(parseRestrictedJson('{"toJSON":1}'), '$', declared);
    expect(read).toEqual({ toJSON: 1 });
    expect(isWireValue(read)).toBe(true);
    expect(() =>
      toWireValue(parseRestrictedJson('{"toJSON":1}'), '$', { primitive: 'record' }),
    ).toThrow(/not a lower-case identifier/);
    // The callable form is behaviour, and both answers refuse it.
    expect(() => toWireValue({ toJSON: () => 1 }, '$', declared)).toThrow(/a toJSON method/);
    expect(isWireValue({ toJSON: () => 1 })).toBe(false);
  });
});

describe('a message count is admitted once, before every plural path', () => {
  it('refuses a count spelling that names no amount on both offset paths', () => {
    for (const offset of [0, 1]) {
      expect(() => formatMessage(poundPlural('en', offset), 'en', { count: 'abc' })).toThrow(
        /not a decimal message count: abc/,
      );
    }
    // One admission, not a ban on visible fractions: `1.0` is a count, and with `offset:1`
    // it is `0.0` for both the rule and `#`.
    expect(formatMessage(poundPlural('pl', 1), 'pl', { count: '1.0' })).toBe('other 0.0');
  });

  it.each(['01', '.5', '1.', '1e3', '-0', '-0.0', '+1', '1,5', ''])(
    'refuses the malformed count %j on either path',
    (count) => {
      for (const offset of [0, 1]) {
        expect(() => formatMessage(poundPlural('pl', offset), 'pl', { count })).toThrow(
          /not a decimal message count/,
        );
      }
    },
  );

  it('refuses a leading-zero count instead of reading it as the amount one', () => {
    // The admission runs before `exactBranch`, whose amount comparison would otherwise take
    // `=1` for the spelling `01`.
    const exact: CompiledMessage = {
      source: '{count, plural, =1 {exactly one} other {#}}',
      locale: 'en',
      nodes: [
        {
          kind: 'plural',
          name: 'count',
          offset: 0,
          cases: {
            '=1': [{ kind: 'content', value: 'exactly one' }],
            other: POUND,
          },
        },
      ],
    };
    expect(() => formatMessage(exact, 'en', { count: '01' })).toThrow(
      /not a decimal message count: 01/,
    );
  });

  it.each([
    // `1.0 - 1` is `0.0`: the visible fraction survives the subtraction.
    ['1.0', 'other 0.0'],
    // 2 fraction digits survive, and the sign belongs to the amount.
    ['2.50', 'other 1.50'],
    ['-1.0', 'other -2.0'],
    // A count past 2^53 keeps every digit the bigint arithmetic produced.
    ['9007199254740993.0', 'other 9007199254740992.0'],
  ])('subtracts the offset exactly for %s', (count, expected) => {
    expect(formatMessage(poundPlural('pl', 1), 'pl', { count })).toBe(expected);
  });

  it('admits a count whose runs are exactly the 4096-digit budget', () => {
    // `1`-repeated 4096 is the widest integer run the budget admits; minus the offset it
    // renders `1`-repeated 4095 then `0`.
    expect(formatMessage(poundPlural('en', 1), 'en', { count: '1'.repeat(4096) })).toBe(
      `other ${'1'.repeat(4095)}0`,
    );
    // The fraction run has its own 4096-digit allowance. `0.` followed by 4096 ones minus
    // one is `-0.` followed by 4095 eights and a nine, with every digit of the width kept.
    expect(formatMessage(poundPlural('en', 1), 'en', { count: `0.${'1'.repeat(4096)}` })).toMatch(
      /^other -0\.8{4095}9$/,
    );
  });

  it('refuses a count wider than the budget with the shipped message', () => {
    const refusal = /message count exceeds 4096 digits before or after the point/;
    for (const offset of [0, 1]) {
      expect(() =>
        formatMessage(poundPlural('en', offset), 'en', { count: '1'.repeat(4097) }),
      ).toThrow(refusal);
      expect(() =>
        formatMessage(poundPlural('en', offset), 'en', { count: `0.${'1'.repeat(4097)}` }),
      ).toThrow(refusal);
    }
  });
});

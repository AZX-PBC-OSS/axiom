import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  canonicalizeDecimalText,
  toCoordinateValue,
  toWireValue,
} from '@azx-pbc/axiom-runtime';
import type { WireDeclaration } from '@azx-pbc/axiom-runtime';

/**
 * The host-boundary canonicalisers, `MODEL-2.1.26`.
 *
 * A device API and a geocoder state fixed-precision decimal text such as `"51.454500000"`, which
 * is one number but not the one spelling the wire admits. These doors are the conversion, and the
 * tests read them beside the wire reader so the two answer the same value: a canonicalised value
 * is accepted, and a spelling nobody canonicalised is still refused.
 */

/** The refusal a call threw, so an assertion reads the refusal rather than a caught `unknown`. */
function refusalOf(read: () => unknown): AxiomError {
  try {
    read();
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('the door accepted a value the contract refuses');
}

type CoordinateInput = {
  readonly latitude: string;
  readonly longitude: string;
  readonly accuracy?: string;
};

describe('canonicalizeDecimalText', () => {
  it.each([
    ['51.454500000', '51.4545'],
    ['10.00', '10'],
    ['0.50', '0.5'],
    ['-0.500', '-0.5'],
    ['-0', '0'],
    ['-0.00', '0'],
    ['0.000', '0'],
    ['0', '0'],
    ['100', '100'],
    ['-33.860000', '-33.86'],
  ] as const)('normalises the fixed-decimal spelling %s to %s', (text, canonical) => {
    expect(canonicalizeDecimalText(text)).toBe(canonical);
    // The wire reader is the authority on canonical spelling, so the normalised text must be a
    // value it accepts unchanged.
    expect(toWireValue(canonicalizeDecimalText(text), '$.f', { primitive: 'decimal' })).toBe(
      canonical,
    );
  });

  it('preserves precision and magnitude beyond what a binary float can hold', () => {
    expect(canonicalizeDecimalText('9007199254740993.000')).toBe('9007199254740993');
    expect(canonicalizeDecimalText('0.1000000000000000000000000000000000000000001')).toBe(
      '0.1000000000000000000000000000000000000000001',
    );
    const beyondFloatRange = '9'.repeat(400);
    expect(canonicalizeDecimalText(`${beyondFloatRange}.000`)).toBe(beyondFloatRange);
  });

  it.each([
    ['', 'empty text'],
    [' 1', 'leading whitespace'],
    ['1 ', 'trailing whitespace'],
    ['+1', 'an explicit plus sign'],
    ['1e5', 'scientific notation'],
    ['01', 'a leading integer zero'],
    ['00', 'two integer zeros'],
    ['1.', 'a point with no fraction'],
    ['.5', 'a fraction with no whole run'],
    ['NaN', 'a non-finite spelling'],
    ['Infinity', 'a non-finite spelling'],
    ['1,5', 'a locale separator'],
    ['--1', 'a repeated sign'],
  ] as const)('refuses %s (%s) rather than repairing it', (text, reason) => {
    const refusal = refusalOf(() => canonicalizeDecimalText(text, '$.amount'));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.amount');
    expect(refusal.detail, reason).toBe('not fixed decimal text');
  });

  it('refuses a non-string value from a JavaScript host with the boundary error', () => {
    const refusal = refusalOf(() =>
      Reflect.apply(canonicalizeDecimalText, undefined, [1, '$.amount']),
    );
    expect({ code: refusal.code, path: refusal.path, detail: refusal.detail }).toEqual({
      code: 'ENGINE_ERROR',
      path: '$.amount',
      detail: 'not fixed decimal text',
    });
  });

  it('never repeats a refused text, because a coordinate may be a private location', () => {
    const marker = 'MARKER-51.4545.000';
    const refusal = refusalOf(() => canonicalizeDecimalText(marker, '$.latitude'));
    expect(refusal.message).not.toContain(marker);
    expect(refusal.detail).not.toContain(marker);
  });
});

describe('toCoordinateValue', () => {
  it('canonicalises every member and omits an absent accuracy', () => {
    const coordinate = toCoordinateValue({
      latitude: '51.454500000',
      longitude: '-0.1278000',
    });
    expect(coordinate).toEqual({ latitude: '51.4545', longitude: '-0.1278' });
    expect(Object.hasOwn(coordinate, 'accuracy')).toBe(false);
    expect(toWireValue(coordinate, '$.f', { primitive: 'coordinate' })).toEqual(coordinate);
  });

  it('canonicalises a stated accuracy and stays inside the wire contract', () => {
    const coordinate = toCoordinateValue({
      latitude: '-33.860000',
      longitude: '151.210000',
      accuracy: '12.300',
    });
    expect(coordinate).toEqual({ latitude: '-33.86', longitude: '151.21', accuracy: '12.3' });
    expect(toWireValue(coordinate, '$.f', { primitive: 'coordinate' })).toEqual(coordinate);
  });

  it.each([
    { latitude: '90.000', longitude: '180.000' },
    { latitude: '-90.000', longitude: '-180.000' },
  ] as const)('admits the inclusive geographic extrema for %j', (input) => {
    expect(toCoordinateValue(input)).toEqual({
      latitude: canonicalizeDecimalText(input.latitude),
      longitude: canonicalizeDecimalText(input.longitude),
    });
  });

  it('refuses an undeclared input member instead of dropping it', () => {
    const input = {
      latitude: '51.454500000',
      longitude: '-0.1278000',
      altitude: '12.300',
    };
    const refusal = refusalOf(() => toCoordinateValue(input, '$.f'));
    expect({ code: refusal.code, path: refusal.path, detail: refusal.detail }).toEqual({
      code: 'ENGINE_ERROR',
      path: '$.f',
      detail: 'undeclared member "altitude"',
    });
  });

  it('canonicalises a negative-zero accuracy before judging its range', () => {
    // `-0.00` is the value `0`, so it is admitted; a range check that ran before normalisation
    // would read the sign and refuse a radius that is not negative.
    expect(toCoordinateValue({ latitude: '0', longitude: '0', accuracy: '-0.00' })).toEqual({
      latitude: '0',
      longitude: '0',
      accuracy: '0',
    });
  });

  it.each([
    [
      { latitude: '90.0000001', longitude: '0' },
      '$.f.latitude',
      'coordinate.latitude must be at most 90',
    ],
    [
      { latitude: '-90.0000001', longitude: '0' },
      '$.f.latitude',
      'coordinate.latitude must be at least -90',
    ],
    [
      { latitude: '0', longitude: '180.0000001' },
      '$.f.longitude',
      'coordinate.longitude must be at most 180',
    ],
    [
      { latitude: '0', longitude: '-180.0000001' },
      '$.f.longitude',
      'coordinate.longitude must be at least -180',
    ],
    [
      { latitude: '0', longitude: '0', accuracy: '-0.10' },
      '$.f.accuracy',
      'coordinate.accuracy must be at least 0',
    ],
    [{ latitude: 'NaN', longitude: '0' }, '$.f.latitude', 'not fixed decimal text'],
    [{ latitude: '0', longitude: '1e5' }, '$.f.longitude', 'not fixed decimal text'],
    [
      { latitude: '0', longitude: '0', accuracy: '1.20.0' },
      '$.f.accuracy',
      'not fixed decimal text',
    ],
  ] as const satisfies readonly (readonly [CoordinateInput, string, string])[])(
    'refuses %j',
    (input, path, detail) => {
      const refusal = refusalOf(() => toCoordinateValue(input, '$.f'));
      expect({ code: refusal.code, path: refusal.path, detail: refusal.detail }).toEqual({
        code: 'ENGINE_ERROR',
        path,
        detail,
      });
    },
  );

  it('refuses a non-plain prototype that supplies an inherited accuracy', () => {
    const inherited = Object.assign(
      Object.create({ accuracy: '99.00' }) as Record<string, string>,
      {
        latitude: '51.4500',
        longitude: '-0.1200',
      },
    ) as CoordinateInput;
    const refusal = refusalOf(() => toCoordinateValue(inherited, '$.f'));
    expect({ code: refusal.code, path: refusal.path, detail: refusal.detail }).toEqual({
      code: 'ENGINE_ERROR',
      path: '$.f',
      detail: 'coordinate must be a plain object',
    });
  });

  it('refuses an accessor member without invoking it', () => {
    let read = false;
    const input = {
      latitude: '51.4500',
      longitude: '-0.1200',
      get accuracy(): string {
        read = true;
        return '12.00';
      },
    };
    const refusal = refusalOf(() => toCoordinateValue(input, '$.f'));
    expect(read).toBe(false);
    expect({ code: refusal.code, path: refusal.path, detail: refusal.detail }).toEqual({
      code: 'ENGINE_ERROR',
      path: '$.f',
      detail: 'coordinate carries an accessor property (accuracy)',
    });
  });

  it('ignores an accuracy installed on Object.prototype and admits a prototype-less record', () => {
    Object.defineProperty(Object.prototype, 'accuracy', {
      value: '99.00',
      configurable: true,
      writable: true,
      enumerable: false,
    });
    try {
      const plain = toCoordinateValue({ latitude: '51.4500', longitude: '-0.1200' });
      expect(plain).toEqual({ latitude: '51.45', longitude: '-0.12' });
      expect(Object.hasOwn(plain, 'accuracy')).toBe(false);
    } finally {
      Reflect.deleteProperty(Object.prototype, 'accuracy');
    }

    const shielded = Object.assign(Object.create(null) as Record<string, string>, {
      latitude: '51.4500',
      longitude: '-0.1200',
    }) as CoordinateInput;
    expect(toCoordinateValue(shielded)).toEqual({ latitude: '51.45', longitude: '-0.12' });
  });
});

describe('the wire reader still refuses a spelling nobody canonicalised', () => {
  it.each([
    [{ primitive: 'decimal' }, '1.50'],
    [{ primitive: 'decimal' }, '-0.0'],
    [{ primitive: 'coordinate' }, { latitude: '-33.860', longitude: '151.21' }],
    [{ primitive: 'coordinate' }, { latitude: '-33.86', longitude: '151.210' }],
    [{ primitive: 'coordinate' }, { latitude: '-33.86', longitude: '151.21', accuracy: '0.0' }],
  ] as const satisfies readonly (readonly [WireDeclaration, unknown])[])(
    'refuses %j under %j',
    (declaration, value) => {
      expect(() => toWireValue(value, '$.f', declaration)).toThrow(/not canonical decimal text/);
    },
  );
});

import { describe, expect, it } from 'vitest';
import { AxiomError } from '../model/errors.js';
import type { CompiledField } from '../model/types.js';
import { toWireValue, wireDeclarationOf } from '../model/wire.js';

/**
 * `MODEL-2.1.15`: a money field declares `(currency, scale)`, and a value that disagrees with
 * that declaration is refused at its own path. The declaration, not the value, is the parse and
 * validation authority, so there is no value-wins fallback and no coercion.
 */

const feeField: CompiledField = {
  fieldId: 'f_fee',
  primitive: 'money',
  control: 'money',
  currency: 'AUD',
  scale: 2,
};

const aud = { minor: '1050', currency: 'AUD', scale: 2 } as const;

/** The refusal a value raises, asserted on its code and path rather than its prose. */
function refusalOf(read: () => unknown): AxiomError {
  try {
    read();
  } catch (cause) {
    if (cause instanceof AxiomError) return cause;
    throw cause;
  }
  throw new Error('expected the read to be refused');
}

describe('a money field that declares its domain', () => {
  it('admits a value whose currency and scale agree exactly', () => {
    expect(toWireValue(aud, 'f_fee', wireDeclarationOf(feeField))).toEqual(aud);
  });

  it('refuses a value in another currency instead of converting or trusting the value', () => {
    const refusal = refusalOf(() =>
      toWireValue(
        { minor: '1050', currency: 'NZD', scale: 2 },
        'f_fee',
        wireDeclarationOf(feeField),
      ),
    );
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('f_fee');
    expect(refusal.message).toContain('NZD');
    expect(refusal.message).toContain('AUD');
  });

  it('refuses a value at another scale rather than rescaling it', () => {
    const refusal = refusalOf(() =>
      toWireValue(
        { minor: '1050', currency: 'AUD', scale: 0 },
        'f_fee',
        wireDeclarationOf(feeField),
      ),
    );
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.message).toContain('scale');
  });

  it('admits null as the empty value of the domain', () => {
    expect(toWireValue(null, 'f_fee', wireDeclarationOf(feeField))).toBeNull();
  });
});

describe('a money array item that declares its domain', () => {
  const fees: CompiledField = {
    fieldId: 'f_fees',
    primitive: 'array',
    items: { primitive: 'money', currency: 'AUD', scale: 2 },
  };

  it('reads agreeing items and names the offending item path on disagreement', () => {
    expect(toWireValue([aud], 'f_fees', wireDeclarationOf(fees))).toEqual([aud]);

    const refusal = refusalOf(() =>
      toWireValue(
        [aud, { minor: '1', currency: 'USD', scale: 2 }],
        'f_fees',
        wireDeclarationOf(fees),
      ),
    );
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('f_fees[1]');
  });
});

describe('a money value with no declared domain', () => {
  it('stays self-describing, which is what a dataset column is', () => {
    const column: CompiledField = { fieldId: 'unit_rate', primitive: 'money' };
    const value = { minor: '1', currency: 'USD', scale: 2 };
    expect(toWireValue(value, 'unit_rate', wireDeclarationOf(column))).toEqual(value);
  });
});

import { describe, expect, it } from 'vitest';
import {
  asDecimalString,
  currencyRate,
  moneyFromMinor,
  multiplyDecimalTexts,
  roundDecimal,
  signatureBinding,
  upcastRecord,
  verifySignature,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  CurrencyContext,
  MoneyValue,
  StoredSignature,
  UpcastContext,
  Upcaster,
  Upcasters,
} from '@azx-pbc/axiom-runtime';

/**
 * A signature survives seven years of schema change — `spec/semantics/evolution-v1.md` and
 * `spec/semantics/canonical-v1.md` `[CANON-4.1.3]`.
 *
 * A signature binds immutable `fieldId`s, their values and the version it was recorded at. It
 * therefore survives a layout change, and it keeps verifying after a money upcaster transforms
 * a covered value *as long as verification reads the values the recorded version put in place*:
 * a record is verified before it is upcast, and a covered value edited afterwards fails.
 */

const SIGNATURE = 'f_signature';
const SIGNED_AT = '2026-01-15';

function schemaOf(version: number, fields: readonly CompiledField[]): CompiledSchema {
  return { schemaId: 'evolution_signature', schemaVersion: version, exprVersion: 1, fields };
}

function catalogueOf(...schemas: readonly CompiledSchema[]): ReadonlyMap<number, CompiledSchema> {
  return new Map(schemas.map((schema) => [schema.schemaVersion, schema]));
}

const SIGNATURE_FIELD: CompiledField = {
  fieldId: SIGNATURE,
  primitive: 'signature_ref',
  control: 'signature_capture',
  covers: ['f_fee'],
};

function fee(currency: string, scale: number): CompiledField {
  return { fieldId: 'f_fee', primitive: 'money', control: 'money', currency, scale };
}

// The recorded version, the version that changes the money domain, and the version that only
// moves the field between record containers.
const V1 = schemaOf(1, [fee('AUD', 2), SIGNATURE_FIELD]);
const V2 = schemaOf(2, [fee('USD', 2), SIGNATURE_FIELD]);
const V3 = schemaOf(3, [
  { fieldId: 'f_payment', primitive: 'record', fields: [fee('USD', 2)] },
  SIGNATURE_FIELD,
]);

const RATES: CurrencyContext = {
  asOf: SIGNED_AT,
  rates: [{ from: 'AUD', to: 'USD', rate: asDecimalString('0.65') }],
};

const AUD_1050: MoneyValue = { minor: '1050', currency: 'AUD', scale: 2 };
const USD_683: MoneyValue = { minor: '683', currency: 'USD', scale: 2 };

const AUD_DIGEST = signatureBinding([{ target: { fieldId: 'f_fee' }, value: AUD_1050 }], 1);
const USD_DIGEST = signatureBinding([{ target: { fieldId: 'f_fee' }, value: USD_683 }], 2);

function storedAt(schemaVersion: number, dataHash: string): StoredSignature {
  return { coveredTargets: [{ fieldId: 'f_fee' }], schemaVersion, dataHash };
}

function moneyOf(value: unknown): MoneyValue | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record: Record<string, unknown> = { ...value };
  const minor = record['minor'];
  const currency = record['currency'];
  const scale = record['scale'];
  if (typeof minor !== 'string' || typeof currency !== 'string' || typeof scale !== 'number') {
    return undefined;
  }
  return { minor, currency, scale };
}

describe('a signature recorded under an earlier version', () => {
  it('verifies a signature recorded at an earlier version through the catalogue', () => {
    const values = { f_fee: AUD_1050, [SIGNATURE]: storedAt(1, AUD_DIGEST) };
    expect(
      verifySignature(catalogueOf(V1, V2, V3), { values }, SIGNATURE, storedAt(1, AUD_DIGEST)),
    ).toEqual({ kind: 'verified', dataHash: AUD_DIGEST });
    // Without the artifact the signature was recorded under, the values cannot be located, so
    // the signature is unverifiable rather than reported as tampered.
    expect(
      verifySignature(catalogueOf(V2, V3), { values }, SIGNATURE, storedAt(1, AUD_DIGEST)).kind,
    ).toBe('unverifiable');
  });

  it('verifies after a values-path move', () => {
    // The signature was recorded at version 2, before the field moved under `f_payment`. The
    // binding names `f_fee`, so the move itself changes nothing; verifying through the recorded
    // version locates the value where version 2 declared it.
    const values = { f_fee: USD_683, [SIGNATURE]: storedAt(2, USD_DIGEST) };
    const upcast = upcastRecord({
      values,
      from: 2,
      to: 3,
      catalogue: catalogueOf(V2, V3),
      upcasters: new Map(),
    });
    expect(upcast).toMatchObject({
      kind: 'upcasted',
      values: { f_payment: { f_fee: USD_683 } },
      schemaVersion: 3,
    });
    expect(
      verifySignature(catalogueOf(V2, V3), { values }, SIGNATURE, storedAt(2, USD_DIGEST)),
    ).toEqual({ kind: 'verified', dataHash: USD_DIGEST });
  });

  it('a layout-only change leaves the signature verified', () => {
    // Negative control: the layout differs between the recorded and the current version, and the
    // binding is unaffected because it never named a path.
    const values = { f_fee: USD_683, [SIGNATURE]: storedAt(2, USD_DIGEST) };
    expect(
      verifySignature(catalogueOf(V2, V3), { values }, SIGNATURE, storedAt(2, USD_DIGEST)).kind,
    ).toBe('verified');
  });

  it('a covered value edit fails', () => {
    // Positive control: the same layout change with one covered value edited.
    const edited = { f_fee: { ...USD_683, minor: '684' }, [SIGNATURE]: storedAt(2, USD_DIGEST) };
    expect(
      verifySignature(catalogueOf(V2, V3), { values: edited }, SIGNATURE, storedAt(2, USD_DIGEST))
        .kind,
    ).toBe('tampered');
  });
});

describe('a money upcaster and the signature that covers its target', () => {
  /** The host's conversion: stated rate, stated day, explicit rounding. */
  const convertMoney: Upcaster = (value, context) => {
    const money = moneyOf(value);
    if (money === undefined) return { kind: 'refused', detail: 'the value is not a money amount' };
    const rate = currencyRate(context.currency, money.currency, 'USD');
    if (rate === undefined) {
      return { kind: 'refused', detail: `no ${money.currency}/USD rate as of ${SIGNED_AT}` };
    }
    const minor = roundDecimal(
      multiplyDecimalTexts(asDecimalString(money.minor), rate),
      0,
      'half_up',
    );
    return { kind: 'value', value: moneyFromMinor(minor, 'USD', 2, 'half_up') };
  };

  const contexts: UpcastContext[] = [];
  /** The same conversion, keeping the hop it ran in so the case below can pin the context. */
  const convertFee: Upcaster = (value, context) => {
    contexts.push(context);
    return convertMoney(value, context);
  };

  const conversions: Upcasters = new Map([[1, new Map([['f_fee', convertFee]])]]);
  const quietConversions: Upcasters = new Map([[1, new Map([['f_fee', convertMoney]])]]);

  it('verifies a money-scale upcast at the recorded version and fails on a tampered value', () => {
    const recorded = { f_fee: AUD_1050, [SIGNATURE]: storedAt(1, AUD_DIGEST) };
    expect(
      verifySignature(
        catalogueOf(V1, V2),
        { values: recorded },
        SIGNATURE,
        storedAt(1, AUD_DIGEST),
      ),
    ).toEqual({ kind: 'verified', dataHash: AUD_DIGEST });

    const upcast = upcastRecord({
      values: recorded,
      from: 1,
      to: 2,
      catalogue: catalogueOf(V1, V2),
      upcasters: conversions,
      currency: RATES,
    });
    expect(upcast).toEqual({
      kind: 'upcasted',
      values: { f_fee: USD_683, [SIGNATURE]: storedAt(1, AUD_DIGEST) },
      schemaVersion: 2,
    });
    // The upcaster ran once, and it saw the recorded hop and the host's stated conversion input.
    expect(contexts).toEqual([{ from: 1, to: 2, currency: RATES }]);

    // The persisted record is the one that verifies: a covered value edited alongside the
    // signature fails with both hashes reported.
    const edited = { f_fee: { ...AUD_1050, minor: '1051' }, [SIGNATURE]: storedAt(1, AUD_DIGEST) };
    const tampered = verifySignature(
      catalogueOf(V1, V2),
      { values: edited },
      SIGNATURE,
      storedAt(1, AUD_DIGEST),
    );
    expect(tampered.kind).toBe('tampered');
    expect(tampered.kind === 'tampered' ? tampered.expectedDataHash : undefined).toBe(AUD_DIGEST);
    expect(tampered.kind === 'tampered' ? tampered.actualDataHash : undefined).not.toBe(AUD_DIGEST);
  });

  it('does not verify the upcast record at the recorded version, so the host re-signs', () => {
    // `[EVOL-2.1.9]`: verification runs *before* the upcast, and an edit made after it requires
    // re-signing at the new version. The converted amount disagrees with the money domain version 1
    // declares, so the read fails closed at the covered field before any digest is compared — a
    // version-1 digest is no evidence about a value version 1 never admitted. A host that upcasts
    // first and verifies second therefore sees a refusal, never a false `verified`.
    const recorded = { f_fee: AUD_1050, [SIGNATURE]: storedAt(1, AUD_DIGEST) };
    const upcast = upcastRecord({
      values: recorded,
      from: 1,
      to: 2,
      catalogue: catalogueOf(V1, V2),
      upcasters: quietConversions,
      currency: RATES,
    });
    if (upcast.kind !== 'upcasted') throw new Error(`refused: ${upcast.kind}`);
    expect(
      verifySignature(
        catalogueOf(V1, V2),
        { values: upcast.values },
        SIGNATURE,
        storedAt(1, AUD_DIGEST),
      ),
    ).toMatchObject({
      kind: 'unverifiable',
      diagnostic: { code: 'ENGINE_ERROR', fieldId: 'f_fee' },
    });
  });
});

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  asDecimalString,
  currencyRate,
  divideRoundDecimal,
  moneyFromMinor,
  multiplyDecimalTexts,
  roundDecimal,
  selectEffectiveSchema,
  unpairableRows,
  unresolvedUpcasters,
  upcastRecord,
  verifySignature,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  CurrencyContext,
  MoneyValue,
  UpcastDecision,
  Upcaster,
  Upcasters,
} from '@azx-pbc/axiom-runtime';

/**
 * Schema evolution, `spec/semantics/evolution-v1.md` sections 2 and 5.
 *
 * A record is carried between published versions by `fieldId`, not by path: the layout may
 * change underneath a value, an array row is never a key, and every failure is a named refusal
 * rather than a partial transform. These cases pin the movement, the refusals and the
 * two-step version selection a host resolves before evaluating an in-flight draft.
 */

const NOTE: CompiledField = { fieldId: 'f_note', primitive: 'string', control: 'text' };
const FEE_AUD: CompiledField = {
  fieldId: 'f_fee',
  primitive: 'money',
  control: 'money',
  currency: 'AUD',
  scale: 2,
};
const FEE_USD: CompiledField = { ...FEE_AUD, currency: 'USD' };
const DUE: CompiledField = { fieldId: 'f_due', primitive: 'date', control: 'date' };
const KEY: CompiledField = { fieldId: 'f_key', primitive: 'string', control: 'text' };
const QTY: CompiledField = { fieldId: 'f_qty', primitive: 'integer', control: 'integer' };
/**
 * A record array whose declared members are all optional, so a row the user added and never
 * filled is a row the stored record can hold.
 */
const LINES: CompiledField = {
  fieldId: 'f_lines',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_key' },
  fields: [KEY, QTY, FEE_AUD],
};
const META: CompiledField = { fieldId: 'f_meta', primitive: 'record', fields: [NOTE] };
// One declaration set published three times: a version bumped for a new rule changes no value.
const CONTAINED_V1 = schemaOf(1, [LINES, META]);
const CONTAINED_V2 = schemaOf(2, [LINES, META]);
const CONTAINED_V3 = schemaOf(3, [LINES, META]);

/** A money amount the declarations admit: AUD, two minor digits. */
function moneyArbitrary(): fc.Arbitrary<MoneyValue> {
  return fc
    .integer({ min: -100_000, max: 100_000 })
    .map((minor) => ({ minor: asDecimalString(String(minor)), currency: 'AUD', scale: 2 }));
}

/** A recorded member: absent, the authored `null`, or a value the declaration admits. */
function memberArbitrary<T>(value: fc.Arbitrary<T>): fc.Arbitrary<T | null | undefined> {
  return fc.oneof(fc.constant(undefined), fc.constant(null), value);
}

/** A row the record may hold: any subset of its declared members, each filled or authored `null`. */
function rowArbitrary(): fc.Arbitrary<Readonly<Record<string, unknown>>> {
  return fc
    .tuple(
      memberArbitrary(fc.string()),
      memberArbitrary(fc.integer()),
      memberArbitrary(moneyArbitrary()),
    )
    .map(([key, qty, fee]) => ({
      ...(key === undefined ? {} : { f_key: key }),
      ...(qty === undefined ? {} : { f_qty: qty }),
      ...(fee === undefined ? {} : { f_fee: fee }),
    }));
}

/** A list the record may hold: an authored `null`, an emptied list, or rows of any fill. */
function linesArbitrary(): fc.Arbitrary<unknown> {
  return fc.oneof(fc.constant(null), fc.array(rowArbitrary(), { maxLength: 3 }));
}

/** A record container the record may hold: an authored `null`, `{}`, or a filled member. */
function metaArbitrary(): fc.Arbitrary<unknown> {
  return fc.oneof(
    fc.constant(null),
    memberArbitrary(fc.string()).map((note) => ({
      ...(note === undefined ? {} : { f_note: note }),
    })),
  );
}

/** Every record shape the contained declaration set admits, member by member. */
function containedRecord(): fc.Arbitrary<Readonly<Record<string, unknown>>> {
  return fc
    .tuple(
      fc.option(linesArbitrary(), { nil: undefined }),
      fc.option(metaArbitrary(), { nil: undefined }),
    )
    .map(([lines, meta]) => ({
      ...(lines === undefined ? {} : { f_lines: lines }),
      ...(meta === undefined ? {} : { f_meta: meta }),
    }));
}

function schemaOf(version: number, fields: readonly CompiledField[]): CompiledSchema {
  return { schemaId: 'evolution_fixture', schemaVersion: version, exprVersion: 1, fields };
}

function catalogueOf(...schemas: readonly CompiledSchema[]): ReadonlyMap<number, CompiledSchema> {
  return new Map(schemas.map((schema) => [schema.schemaVersion, schema]));
}

/** The host's rate input for the AUD→USD example: one pair, one stated day. */
const RATES: CurrencyContext = {
  asOf: '2026-01-15',
  rates: [{ from: 'AUD', to: 'USD', rate: asDecimalString('0.65') }],
};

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

function rescale(minor: string, digits: number): string {
  return digits >= 0
    ? roundDecimal(asDecimalString(minor), digits, 'half_up')
    : divideRoundDecimal(
        asDecimalString(minor),
        asDecimalString(String(10 ** -digits)),
        0,
        'half_up',
      );
}

/**
 * A host's money upcaster: it reads the rate and as-of date the host recorded and names both in
 * a refusal, so a conversion the host never decided is never inferred here.
 */
function moneyUpcaster(target: { readonly currency: string; readonly scale: number }): Upcaster {
  return (value, context): UpcastDecision => {
    if (value === null) return { kind: 'value', value: null };
    const money = moneyOf(value);
    if (money === undefined) {
      return { kind: 'refused', detail: 'the recorded value is not a money amount' };
    }
    const rate =
      money.currency === target.currency
        ? asDecimalString('1')
        : currencyRate(context.currency, money.currency, target.currency);
    if (rate === undefined) {
      const asOf = context.currency?.asOf ?? 'an unstated date';
      return {
        kind: 'refused',
        detail: `the host states no ${money.currency}/${target.currency} rate as of ${asOf}`,
      };
    }
    const converted = multiplyDecimalTexts(asDecimalString(money.minor), rate);
    const minor = rescale(converted, target.scale - money.scale);
    return {
      kind: 'value',
      value: moneyFromMinor(asDecimalString(minor), target.currency, target.scale, 'half_up'),
    };
  };
}

const V1 = schemaOf(1, [FEE_AUD, NOTE]);
const V2 = schemaOf(2, [FEE_USD, NOTE]);
const V3 = schemaOf(3, [FEE_USD, NOTE, DUE]);
// The note moves out of the record root and under a record container; the fee does not move.
const V4 = schemaOf(4, [FEE_USD, { fieldId: 'f_meta', primitive: 'record', fields: [NOTE] }, DUE]);

const FEE_UPCAST: Upcasters = new Map([
  [1, new Map([['f_fee', moneyUpcaster({ currency: 'USD', scale: 2 })]])],
]);

const RECORDED = { f_fee: { minor: '1050', currency: 'AUD', scale: 2 }, f_note: 'recorded' };
const CONVERTED: MoneyValue = { minor: '683', currency: 'USD', scale: 2 };

describe('upcastRecord', () => {
  it('upcasts a single hop, a three-hop chain and an already-current record', () => {
    const catalogue = catalogueOf(V1, V2, V3, V4);

    expect(
      upcastRecord({
        values: RECORDED,
        from: 1,
        to: 2,
        catalogue,
        upcasters: FEE_UPCAST,
        currency: RATES,
      }),
    ).toEqual({
      kind: 'upcasted',
      values: { f_fee: CONVERTED, f_note: 'recorded' },
      schemaVersion: 2,
    });

    expect(
      upcastRecord({
        values: RECORDED,
        from: 1,
        to: 4,
        catalogue,
        upcasters: FEE_UPCAST,
        currency: RATES,
      }),
    ).toEqual({
      kind: 'upcasted',
      // `f_due` was never recorded, so it stays absent rather than becoming an invented value;
      // the note travels to the container the target declares.
      values: { f_fee: CONVERTED, f_meta: { f_note: 'recorded' } },
      schemaVersion: 4,
    });

    const current = { f_fee: CONVERTED, f_meta: { f_note: 'recorded' } };
    expect(
      upcastRecord({ values: current, from: 4, to: 4, catalogue, upcasters: new Map() }),
    ).toEqual({ kind: 'upcasted', values: current, schemaVersion: 4 });
  });

  it('refuses a version with no upcast path, naming the field and both versions', () => {
    expect(
      upcastRecord({
        values: RECORDED,
        from: 2,
        to: 1,
        catalogue: catalogueOf(V1, V2),
        upcasters: new Map(),
      }),
    ).toEqual({ kind: 'no_path', from: 2, to: 1 });
  });

  it('refuses a field neither version declares', () => {
    expect(
      upcastRecord({
        values: { f_ghost: 'x' },
        from: 1,
        to: 2,
        catalogue: catalogueOf(V1, V2),
        upcasters: new Map(),
      }),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_ghost', from: 1, to: 2 });
  });

  it('refuses a version the catalogue does not retain', () => {
    // A gap in the retained versions is not a shorter path: the hop into version 2 has no
    // declarations to read, so the record cannot be carried at all.
    expect(
      upcastRecord({
        values: RECORDED,
        from: 1,
        to: 3,
        catalogue: catalogueOf(V1, V3),
        upcasters: FEE_UPCAST,
        currency: RATES,
      }),
    ).toEqual({ kind: 'version_not_retained', from: 1, to: 3 });
    expect(
      upcastRecord({
        values: RECORDED,
        from: 4,
        to: 9,
        catalogue: catalogueOf(V1),
        upcasters: new Map(),
      }),
    ).toMatchObject({ kind: 'version_not_retained' });
  });

  it('keeps a deprecated field the record carries', () => {
    // A retired field stays declared and its recorded value stays with it: a signature or an old
    // report may still name it, so the upcast never drops it.
    const legacy: CompiledField = {
      fieldId: 'f_legacy',
      primitive: 'string',
      control: 'text',
      annotations: { deprecated: true },
    };
    expect(
      upcastRecord({
        values: { f_legacy: 'old' },
        from: 1,
        to: 2,
        catalogue: catalogueOf(schemaOf(1, [FEE_AUD, legacy]), schemaOf(2, [FEE_AUD, legacy])),
        upcasters: new Map(),
      }),
    ).toEqual({ kind: 'upcasted', values: { f_legacy: 'old' }, schemaVersion: 2 });
  });

  it('refuses a declaration the target version dropped', () => {
    expect(
      upcastRecord({
        values: { f_note: 'recorded' },
        from: 1,
        to: 2,
        catalogue: catalogueOf(V1, schemaOf(2, [FEE_AUD])),
        upcasters: new Map(),
      }),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_note' });
  });

  it('reads a moved field at its old path and writes it at its new path by fieldId', () => {
    const stored = { f_fee: CONVERTED, f_note: 'recorded' };
    const result = upcastRecord({
      values: stored,
      from: 3,
      to: 4,
      catalogue: catalogueOf(V3, V4),
      upcasters: new Map(),
    });
    expect(result).toEqual({
      kind: 'upcasted',
      values: { f_fee: CONVERTED, f_meta: { f_note: 'recorded' } },
      schemaVersion: 4,
    });
    // The stored record the caller handed in is untouched: the identifier still holds the note
    // at the path version 3 declared, and the target container does not exist there.
    expect(stored).toEqual({ f_fee: CONVERTED, f_note: 'recorded' });
  });

  it('refuses a value domain change the hop declares no upcaster for', () => {
    // A primitive change is behaviour, not layout: without an explicit conversion the recorded
    // value would be presented to a declaration that never admitted it.
    const widened = schemaOf(2, [{ ...FEE_AUD, primitive: 'string', control: 'text' }, NOTE]);
    expect(
      upcastRecord({
        values: RECORDED,
        from: 1,
        to: 2,
        catalogue: catalogueOf(V1, widened),
        upcasters: new Map(),
      }),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_fee' });
    // With the upcaster the same change is an explicit upgrade.
    expect(
      upcastRecord({
        values: RECORDED,
        from: 1,
        to: 2,
        catalogue: catalogueOf(V1, V2),
        upcasters: FEE_UPCAST,
        currency: RATES,
      }),
    ).toMatchObject({ kind: 'upcasted', schemaVersion: 2 });
  });

  it('refuses a money scale change with no upcaster, and rescales with one', () => {
    // `[EVOL-2.1.4]`: a silent scale change would silently change the recorded amount, so the
    // scale half of the money domain is compared on its own — the currency does not move here.
    const feeScale0: CompiledField = { ...FEE_AUD, scale: 0 };
    const rescaled = schemaOf(2, [feeScale0, NOTE]);
    expect(
      upcastRecord({
        values: RECORDED,
        from: 1,
        to: 2,
        catalogue: catalogueOf(V1, rescaled),
        upcasters: new Map(),
      }),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_fee', from: 1, to: 2 });

    // With the upcaster the same change is an explicit conversion: 1050 minor units at scale 2 is
    // 11 at scale 0, rounded as the host stated.
    const scaleUpcast: Upcasters = new Map([
      [1, new Map([['f_fee', moneyUpcaster({ currency: 'AUD', scale: 0 })]])],
    ]);
    expect(
      upcastRecord({
        values: RECORDED,
        from: 1,
        to: 2,
        catalogue: catalogueOf(V1, rescaled),
        upcasters: scaleUpcast,
      }),
    ).toEqual({
      kind: 'upcasted',
      values: { f_fee: { minor: '11', currency: 'AUD', scale: 0 }, f_note: 'recorded' },
      schemaVersion: 2,
    });
  });

  it('treats a scalar array as one leaf, comparing its item domain', () => {
    // A scalar or attachment array declares no members, so it is a leaf whose recorded value is
    // the whole list (`[EVOL-2.1.6]`): its item domain takes part in the comparison exactly as a
    // scalar field's own domain does, and the upcaster is called once with the list — never once
    // per item, and never with a path.
    const tags = (items: NonNullable<CompiledField['items']>): CompiledField => ({
      fieldId: 'f_tags',
      primitive: 'array',
      items,
    });
    const strings = tags({ primitive: 'string' });
    const integers = tags({ primitive: 'integer' });
    const list = { f_tags: ['1', '2'] };

    expect(
      upcastRecord({
        values: list,
        from: 1,
        to: 2,
        catalogue: catalogueOf(schemaOf(1, [strings]), schemaOf(2, [integers])),
        upcasters: new Map(),
      }),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_tags', from: 1, to: 2 });

    // `[EVOL-2.1.4]` over an array's items: a silent scale change would silently change every
    // recorded amount in the list, so the item money domain is compared member by member too.
    const moneyItems = (scale: number): CompiledField =>
      tags({ primitive: 'money', currency: 'AUD', scale });
    expect(
      upcastRecord({
        values: { f_tags: [{ minor: '1050', currency: 'AUD', scale: 2 }] },
        from: 1,
        to: 2,
        catalogue: catalogueOf(schemaOf(1, [moneyItems(2)]), schemaOf(2, [moneyItems(0)])),
        upcasters: new Map(),
      }),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_tags', from: 1, to: 2 });

    // With an upcaster the list is one value converted in one call, and the record is only read.
    const calls: unknown[] = [];
    const perList: Upcasters = new Map([
      [
        1,
        new Map([
          [
            'f_tags',
            (value): UpcastDecision => {
              calls.push(value);
              if (!Array.isArray(value)) return { kind: 'refused', detail: 'not a list' };
              const items: readonly unknown[] = value;
              return {
                kind: 'value',
                value: items.map((item) => Number.parseInt(String(item), 10)),
              };
            },
          ],
        ]),
      ],
    ]);
    expect(
      upcastRecord({
        values: list,
        from: 1,
        to: 2,
        catalogue: catalogueOf(schemaOf(1, [strings]), schemaOf(2, [integers])),
        upcasters: perList,
      }),
    ).toEqual({ kind: 'upcasted', values: { f_tags: [1, 2] }, schemaVersion: 2 });
    expect(calls).toEqual([['1', '2']]);
    expect(list).toEqual({ f_tags: ['1', '2'] });
  });

  it('refuses an upcaster that declines the recorded value, naming the cause and never the value', () => {
    const declined: Upcasters = new Map([
      [1, new Map([['f_fee', moneyUpcaster({ currency: 'USD', scale: 2 })]])],
    ]);
    const result = upcastRecord({
      values: RECORDED,
      from: 1,
      to: 2,
      catalogue: catalogueOf(V1, V2),
      upcasters: declined,
      // No rate is stated, so the host has not decided a conversion.
    });
    expect(result).toMatchObject({ kind: 'value_refused', fieldId: 'f_fee', from: 1, to: 2 });
    expect(result.kind === 'value_refused' ? result.detail : '').toContain('rate');
    expect(result.kind === 'value_refused' ? result.detail : '').not.toContain('1050');
  });

  it('carries a field inside an array row for row', () => {
    const lines = (fee: CompiledField): CompiledField => ({
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }, fee],
    });
    const source = schemaOf(1, [lines(FEE_AUD)]);
    const target = schemaOf(2, [lines(FEE_USD)]);
    expect(
      upcastRecord({
        values: {
          f_lines: [
            // A row the user added and never filled keeps its place rather than being dropped.
            {},
            { f_key: 'a', f_fee: { minor: '100', currency: 'AUD', scale: 2 } },
            { f_key: 'b', f_fee: { minor: '200', currency: 'AUD', scale: 2 } },
          ],
        },
        from: 1,
        to: 2,
        catalogue: catalogueOf(source, target),
        upcasters: FEE_UPCAST,
        currency: RATES,
      }),
    ).toEqual({
      kind: 'upcasted',
      values: {
        f_lines: [
          {},
          { f_key: 'a', f_fee: { minor: '65', currency: 'USD', scale: 2 } },
          { f_key: 'b', f_fee: { minor: '130', currency: 'USD', scale: 2 } },
        ],
      },
      schemaVersion: 2,
    });
  });

  it('refuses a declaration that moves out of an array, because a row is never a key', () => {
    // Pairing a value that lived in one row of `f_lines` with a record-level declaration would
    // need a row identity the upcast does not have; it is refused rather than guessed.
    const source = schemaOf(1, [
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
        ],
      },
    ]);
    const target = schemaOf(2, [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
      },
    ]);
    expect(
      upcastRecord({
        values: { f_lines: [{ f_key: 'a', f_amount: '5' }] },
        from: 1,
        to: 2,
        catalogue: catalogueOf(source, target),
        upcasters: new Map(),
      }),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_amount', from: 1, to: 2 });
  });

  it('is idempotent at the target version', () => {
    const catalogue = catalogueOf(V1, schemaOf(2, [FEE_AUD, NOTE]));
    fc.assert(
      fc.property(fc.option(fc.string(), { nil: undefined }), (note) => {
        const values = note === undefined ? {} : { f_note: note };
        const first = upcastRecord({ values, from: 1, to: 2, catalogue, upcasters: new Map() });
        if (first.kind !== 'upcasted') throw new Error(`refused: ${first.kind}`);
        expect(first).toEqual({ kind: 'upcasted', values, schemaVersion: 2 });
        const replay = upcastRecord({
          values: first.values,
          from: 2,
          to: 2,
          catalogue,
          upcasters: new Map(),
        });
        expect(replay).toEqual(first);
      }),
    );
  });

  it("calls only the declared target's upcaster, once per hop", () => {
    const many: readonly CompiledField[] = Array.from({ length: 10_000 }, (_, index) => ({
      fieldId: `f_${index.toString().padStart(5, '0')}`,
      primitive: 'string',
      control: 'text',
    }));
    const calls: string[] = [];
    const count: Upcaster = (value, context) => {
      calls.push(`${String(context.from)}->${String(context.to)}`);
      if (typeof value !== 'string') return { kind: 'refused', detail: 'not a string' };
      return { kind: 'value', value };
    };
    const declared: Upcasters = new Map([
      [1, new Map([['f_00000', count]])],
      [2, new Map([['f_00000', count]])],
      [3, new Map([['f_00000', count]])],
    ]);
    const catalogue = catalogueOf(
      schemaOf(1, many),
      schemaOf(2, many),
      schemaOf(3, many),
      schemaOf(4, many),
    );
    const values = Object.fromEntries(many.map((field) => [field.fieldId, 'recorded']));
    expect(upcastRecord({ values, from: 1, to: 4, catalogue, upcasters: declared })).toMatchObject({
      kind: 'upcasted',
      schemaVersion: 4,
    });
    expect(calls).toEqual(['1->2', '2->3', '3->4']);
  });

  it('keeps an unfilled row, an emptied list, an empty container and an authored null', () => {
    // A version published for a new rule changes no recorded value, so what the record holds has
    // to come back exactly: an unfilled row the user added, an emptied list, a container with no
    // filled member and an authored `null` are recorded structure, not absence — `absent()` tells
    // them apart, so dropping one would change a rule's answer on an untouched record.
    const catalogue = catalogueOf(CONTAINED_V1, CONTAINED_V2);
    const unfilled = { f_key: 'a', f_qty: 2 };
    const empty = {};
    expect(
      upcastRecord({
        values: { f_lines: [unfilled, empty], f_meta: {} },
        from: 1,
        to: 2,
        catalogue,
        upcasters: new Map(),
      }),
    ).toEqual({
      kind: 'upcasted',
      values: { f_lines: [unfilled, empty], f_meta: {} },
      schemaVersion: 2,
    });

    expect(
      upcastRecord({
        values: { f_lines: [{}, {}, {}] },
        from: 1,
        to: 2,
        catalogue,
        upcasters: new Map(),
      }),
    ).toEqual({ kind: 'upcasted', values: { f_lines: [{}, {}, {}] }, schemaVersion: 2 });

    const authored: readonly Readonly<Record<string, unknown>>[] = [
      { f_lines: [] },
      { f_lines: null },
      { f_meta: null },
      { f_meta: { f_note: null } },
    ];
    for (const values of authored) {
      expect(
        upcastRecord({ values, from: 1, to: 2, catalogue, upcasters: new Map() }),
        JSON.stringify(values),
      ).toEqual({ kind: 'upcasted', values, schemaVersion: 2 });
    }

    // A record holding none of its declared members comes back holding none: the container a
    // newer declaration adds is not invented.
    expect(upcastRecord({ values: {}, from: 1, to: 2, catalogue, upcasters: new Map() })).toEqual({
      kind: 'upcasted',
      values: {},
      schemaVersion: 2,
    });
  });

  it('keeps a moved container\u2019s structure under the new parent it lands in', () => {
    // A container that moves keeps what it held: an emptied list stays an empty list under the new
    // parent, an authored `null` stays on the same container, and a container the record never
    // reached leaves no wrapper behind.
    const lines: CompiledField = {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [KEY],
    };
    const source = schemaOf(1, [lines, { fieldId: 'f_meta', primitive: 'record', fields: [NOTE] }]);
    const moved = schemaOf(2, [
      {
        fieldId: 'f_box',
        primitive: 'record',
        fields: [lines, { fieldId: 'f_meta', primitive: 'record', fields: [NOTE] }],
      },
    ]);
    const catalogue = catalogueOf(source, moved);
    const emptied = { f_lines: [] };
    const authoredNull = { f_meta: null };

    expect(
      upcastRecord({ values: emptied, from: 1, to: 2, catalogue, upcasters: new Map() }),
    ).toEqual({ kind: 'upcasted', values: { f_box: { f_lines: [] } }, schemaVersion: 2 });
    expect(
      upcastRecord({ values: authoredNull, from: 1, to: 2, catalogue, upcasters: new Map() }),
    ).toEqual({ kind: 'upcasted', values: { f_box: { f_meta: null } }, schemaVersion: 2 });
    expect(upcastRecord({ values: {}, from: 1, to: 2, catalogue, upcasters: new Map() })).toEqual({
      kind: 'upcasted',
      values: {},
      schemaVersion: 2,
    });
    // The stored record is only ever read: the draft the upcast builds shares nothing with it.
    expect(emptied).toEqual({ f_lines: [] });
    expect(authoredNull).toEqual({ f_meta: null });
  });

  it('leaves no stale copy at the container a field moved out of', () => {
    // `[EVOL-2.1.6]`: the target is rebuilt from its leaves, so a value that left a container
    // appears at its new path only, while a member that stayed keeps the container present. A
    // copy left behind at the old path would be a second value of the same `fieldId`.
    const other: CompiledField = { fieldId: 'f_other', primitive: 'string', control: 'text' };
    const source = schemaOf(1, [{ fieldId: 'f_meta', primitive: 'record', fields: [NOTE, other] }]);
    const target = schemaOf(2, [NOTE, { fieldId: 'f_meta', primitive: 'record', fields: [other] }]);
    const stored = { f_meta: { f_note: 'moved', f_other: 'stays' } };
    expect(
      upcastRecord({
        values: stored,
        from: 1,
        to: 2,
        catalogue: catalogueOf(source, target),
        upcasters: new Map(),
      }),
    ).toEqual({
      kind: 'upcasted',
      values: { f_note: 'moved', f_meta: { f_other: 'stays' } },
      schemaVersion: 2,
    });
    expect(stored).toEqual({ f_meta: { f_note: 'moved', f_other: 'stays' } });
  });

  it('keeps each row\u2019s own nested array, including an empty one', () => {
    // A nested list is carried per row, so its length is a property of the row, not of the list:
    // an emptied inner list in one row and a filled one in the next both come back as recorded.
    const sub: CompiledField = {
      fieldId: 'f_sub',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [NOTE],
    };
    const outer = (version: number): CompiledSchema =>
      schemaOf(version, [
        {
          fieldId: 'f_outer',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [sub],
        },
      ]);
    const values = {
      f_outer: [{ f_sub: [] }, { f_sub: [{ f_note: 'a' }, {}] }, {}],
    };
    expect(
      upcastRecord({
        values,
        from: 1,
        to: 2,
        catalogue: catalogueOf(outer(1), outer(2)),
        upcasters: new Map(),
      }),
    ).toEqual({ kind: 'upcasted', values, schemaVersion: 2 });
  });

  it('returns an identity hop the record it was given, whatever mix of absence and null it holds', () => {
    // The generator is the shape the declarations admit: a member absent, a value, an authored
    // null, an emptied container, an unfilled container, and rows whose declared members are
    // themselves all optional. No mixture of those may change across a value-free version — every
    // hop of the chain included, because each hop feeds its draft to the next (`[EVOL-2.1.5]`).
    fc.assert(
      fc.property(containedRecord(), (values) => {
        expect(
          upcastRecord({
            values,
            from: 1,
            to: 3,
            catalogue: catalogueOf(CONTAINED_V1, CONTAINED_V2, CONTAINED_V3),
            upcasters: new Map(),
          }),
        ).toEqual({ kind: 'upcasted', values, schemaVersion: 3 });
      }),
    );
  });
});

describe('unpairableRows', () => {
  // The row scope a value is carried in, asked of two revisions without a record: the comparison
  // `relocateRecord` refuses on, so a revision diff can state it before anything is upcast.
  const ROWED: CompiledSchema = schemaOf(5, [
    FEE_USD,
    { fieldId: 'f_rows', primitive: 'array', rowKey: { mode: 'assigned' }, fields: [NOTE] },
    DUE,
  ]);
  const ROWED_ELSEWHERE: CompiledSchema = schemaOf(6, [
    FEE_USD,
    { fieldId: 'f_others', primitive: 'array', rowKey: { mode: 'assigned' }, fields: [NOTE] },
    DUE,
  ]);

  it('names a declaration whose array containers do not pair', () => {
    expect(unpairableRows(V3, ROWED)).toEqual(['f_note']);
    expect(unpairableRows(ROWED, ROWED_ELSEWHERE)).toEqual(['f_note']);
  });

  it('pairs a move between record containers and an unchanged row scope', () => {
    // V4 puts the note under a record container, which the upcast rebuilds from its leaves.
    expect(unpairableRows(V3, V4)).toEqual([]);
    expect(unpairableRows(ROWED, ROWED)).toEqual([]);
  });
});

describe('unresolvedUpcasters', () => {
  const transform: Upcaster = () => ({ kind: 'value', value: null });

  it('names a transform that is not a value-bearing field of both versions', () => {
    const transforms = new Map([
      ['f_note', transform],
      ['f_missing', transform],
    ]);
    expect(unresolvedUpcasters(V1, V2, transforms)).toEqual(['f_missing']);
    expect(unresolvedUpcasters(V1, V2, new Map([['f_note', transform]]))).toEqual([]);
    expect(
      upcastRecord({
        values: { f_note: 'recorded' },
        from: 2,
        to: 3,
        catalogue: catalogueOf(V2, V3),
        upcasters: new Map([[2, transforms]]),
      }),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_missing' });
  });
});

describe('selectEffectiveSchema', () => {
  it('selects the recorded version first and reports a second only when adoptInFlight is true', () => {
    const catalogue = catalogueOf(V1, V2, V4);
    const pinned = selectEffectiveSchema(catalogue, { recordedVersion: 2, adoptInFlight: false });
    expect(pinned).toEqual({ kind: 'selected', first: V2 });

    const adopted = selectEffectiveSchema(catalogue, { recordedVersion: 2, adoptInFlight: true });
    expect(adopted.kind === 'selected' ? adopted.first : undefined).toBe(V2);
    expect(adopted.kind === 'selected' ? adopted.second : undefined).toBe(V4);

    // A draft already at the newest retained version has no newer version to adopt.
    expect(selectEffectiveSchema(catalogue, { recordedVersion: 4, adoptInFlight: true })).toEqual({
      kind: 'selected',
      first: V4,
    });
  });

  it('refuses a recorded version the catalogue does not retain', () => {
    expect(
      selectEffectiveSchema(catalogueOf(V2), { recordedVersion: 1, adoptInFlight: true }),
    ).toEqual({ kind: 'version_not_retained', from: 1 });
  });
});

describe('the public door', () => {
  it('imports the public door', () => {
    expect(typeof upcastRecord).toBe('function');
    expect(typeof selectEffectiveSchema).toBe('function');
    expect(typeof unpairableRows).toBe('function');
    expect(typeof unresolvedUpcasters).toBe('function');
    expect(typeof verifySignature).toBe('function');
  });
});

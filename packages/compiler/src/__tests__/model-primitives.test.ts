import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate, toWireValue } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The four primitives the model lane added after `quantity`: a local `time`, a `duration` with a
 * declared unit, a structural `address` and a ranging `coordinate`. Each has one declaration
 * shape, one wire shape and one set of intrinsic members; the refusals below are the whole
 * surface an author or a host can reach.
 */

const BASE = {
  schemaId: 's_primitives',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  messages: { m: { en: 'Message' }, 'field.title': { en: 'Title' } },
} as const;

function document(
  fields: readonly Record<string, unknown>[],
  rules: readonly Record<string, unknown>[] = [],
): Record<string, unknown> {
  return { ...BASE, fields, rules };
}

function diagnosticsOf(
  fields: readonly Record<string, unknown>[],
  rules: readonly Record<string, unknown>[] = [],
): readonly string[] {
  const result = compile(JSON.stringify(document(fields, rules)));
  return result.ok
    ? []
    : result.diagnostics.map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`);
}

function compiled(
  fields: readonly Record<string, unknown>[],
  rules: readonly Record<string, unknown>[] = [],
): CompiledSchema {
  const result = compile(JSON.stringify(document(fields, rules)));
  if (!result.ok) {
    throw new Error(
      `the fixture did not compile: ${result.diagnostics.map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`).join('; ')}`,
    );
  }
  return result.schema;
}

function fieldOf(schema: CompiledSchema, fieldId: string): CompiledField {
  const field = schema.fields.find((candidate) => candidate.fieldId === fieldId);
  if (field === undefined) throw new Error(`the artifact lost ${fieldId}`);
  return field;
}

function report(
  schema: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
): ReturnType<typeof evaluate> {
  return evaluate(schema, { values }, { tier: 'client' });
}

const TIME = {
  fieldId: 'f_open',
  primitive: 'time',
  control: 'time',
  labelKey: 'field.title',
} as const;

const DURATION = {
  fieldId: 'f_wait',
  primitive: 'duration',
  control: 'duration',
  unit: 'minutes',
  labelKey: 'field.title',
} as const;

const ADDRESS = {
  fieldId: 'f_home',
  primitive: 'address',
  control: 'address',
  labelKey: 'field.title',
} as const;

const COORDINATE = {
  fieldId: 'f_here',
  primitive: 'coordinate',
  control: 'map',
  labelKey: 'field.title',
} as const;

describe('time', () => {
  it('compiles the time control and carries a declared bound', () => {
    const schema = compiled([
      {
        ...TIME,
        minimum: '08:00',
        maximum: '18:00',
        minimumMessageKey: 'm',
        maximumMessageKey: 'm',
      },
    ]);
    const field = fieldOf(schema, 'f_open');
    expect(field.control).toBe('time');
    expect(field.minimum).toBe('08:00');
    expect(field.maximum).toBe('18:00');
  });

  it.each([
    ['09:30', true],
    ['09:30:15', true],
    ['09:30:00', false],
    ['24:00', false],
    ['9:30', false],
    ['09:60', false],
  ] as const)('reads %s as %s', (value, admitted) => {
    const read = (): unknown => toWireValue(value, '$.f', { primitive: 'time' });
    if (admitted) expect(read()).toBe(value);
    else expect(read).toThrow(/time/);
  });

  it('wraps add_minutes inside the day and answers a whole-minute difference', () => {
    const schema = compiled(
      [
        TIME,
        { fieldId: 'f_later', primitive: 'time', control: 'time', labelKey: 'field.title' },
        { fieldId: 'f_gap', primitive: 'integer', control: 'integer', labelKey: 'field.title' },
      ],
      [
        {
          ruleId: 'r_later',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_later',
          evaluateOn: 'client',
          expr: 'add_minutes(f_open, 60)',
        },
        {
          ruleId: 'r_gap',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_gap',
          evaluateOn: 'client',
          expr: 'minutes_between(f_open, f_later)',
        },
      ],
    );
    const result = report(schema, { f_open: '23:30' });
    expect(result.diagnostics).toEqual([]);
    expect(result.rules.find((rule) => rule.ruleId === 'r_later')?.value).toBe('00:30');
    expect(result.rules.find((rule) => rule.ruleId === 'r_gap')?.value).toBe(-1380);
  });

  it('refuses a control its primitive does not admit', () => {
    expect(diagnosticsOf([{ ...TIME, control: 'slider' }])).toEqual([
      expect.stringContaining('INVALID_CONTROL'),
    ]);
  });
});

describe('duration', () => {
  it('compiles the declared unit, and the value must name it', () => {
    const schema = compiled([DURATION]);
    expect(fieldOf(schema, 'f_wait').unit).toBe('minutes');
    expect(
      toWireValue({ amount: 30, unit: 'minutes' }, '$.f', {
        primitive: 'duration',
        unit: 'minutes',
      }),
    ).toEqual({ amount: 30, unit: 'minutes' });
    expect(() =>
      toWireValue({ amount: 1, unit: 'hours' }, '$.f', { primitive: 'duration', unit: 'minutes' }),
    ).toThrow(/disagrees with the declared minutes/);
  });

  it.each([
    [{ amount: -1, unit: 'minutes' }, /whole number at least zero/],
    [{ amount: 1.5, unit: 'minutes' }, /non-integer/],
    [{ amount: 1, unit: 'days' }, /minutes, hours or seconds/],
    [{ amount: 1 }, /missing required member/],
    [{ amount: 1, unit: 'minutes', extra: 1 }, /undeclared member/],
  ] as const)('refuses %j', (value, message) => {
    expect(() => toWireValue(value, '$.f', { primitive: 'duration', unit: 'minutes' })).toThrow(
      message,
    );
  });

  it('compiles options as positive whole amounts, and refuses zero or a negative one', () => {
    const options = [
      { code: 15, labelKey: 'field.title' },
      { code: 30, labelKey: 'field.title' },
    ];
    const schema = compiled([{ ...DURATION, control: 'select', options }]);
    expect(fieldOf(schema, 'f_wait').options?.map((option) => option.code)).toEqual([15, 30]);
    expect(
      diagnosticsOf([
        { ...DURATION, control: 'select', options: [{ code: 0, labelKey: 'field.title' }] },
      ]),
    ).toEqual([expect.stringContaining('positive whole amounts')]);
    expect(
      diagnosticsOf([
        { ...DURATION, control: 'select', options: [{ code: -5, labelKey: 'field.title' }] },
      ]),
    ).toEqual([expect.stringContaining('positive whole amounts')]);
  });

  it('refuses a static mixed unit, and a value-stated one at run time', () => {
    const mixed = diagnosticsOf(
      [
        DURATION,
        {
          fieldId: 'f_other',
          primitive: 'duration',
          control: 'duration',
          unit: 'hours',
          labelKey: 'field.title',
        },
        { fieldId: 'f_flag', primitive: 'boolean', control: 'switch', labelKey: 'field.title' },
      ],
      [
        {
          ruleId: 'r_cmp',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_flag',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: 'f_wait == f_other',
        },
      ],
    );
    expect(mixed).toEqual([expect.stringContaining('duration<minutes>')]);
    expect(mixed[0]).toContain('duration<hours>');

    // A document whose declarations leave the unit unpinned reaches the runtime, which refuses a
    // value-stated mix rather than converting it.
    const runtimeMix = compiled(
      [
        { ...DURATION, unit: undefined },
        { fieldId: 'f_other', primitive: 'duration', control: 'duration', labelKey: 'field.title' },
        { fieldId: 'f_flag', primitive: 'boolean', control: 'switch', labelKey: 'field.title' },
      ],
      [
        {
          ruleId: 'r_cmp',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_flag',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: 'f_wait == f_other',
        },
      ],
    );
    const result = report(runtimeMix, {
      f_wait: { amount: 1, unit: 'hours' },
      f_other: { amount: 60, unit: 'minutes' },
      f_flag: true,
    });
    expect(result.diagnostics[0]?.code).toBe('ENGINE_ERROR');
  });

  it('adds and sums one unit, and converts only through the explicit built-ins', () => {
    const schema = compiled(
      [
        DURATION,
        {
          fieldId: 'f_other',
          primitive: 'duration',
          control: 'duration',
          unit: 'minutes',
          labelKey: 'field.title',
        },
        {
          fieldId: 'f_total',
          primitive: 'duration',
          control: 'duration',
          unit: 'minutes',
          labelKey: 'field.title',
        },
        { fieldId: 'f_minutes', primitive: 'integer', control: 'integer', labelKey: 'field.title' },
        { fieldId: 'f_seconds', primitive: 'integer', control: 'integer', labelKey: 'field.title' },
      ],
      [
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: 'f_wait + f_other',
        },
        {
          ruleId: 'r_minutes',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_minutes',
          evaluateOn: 'client',
          expr: 'duration_minutes(f_total)',
        },
        {
          ruleId: 'r_seconds',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_seconds',
          evaluateOn: 'client',
          expr: 'duration_seconds(f_total)',
        },
      ],
    );
    const result = report(schema, {
      f_wait: { amount: 30, unit: 'minutes' },
      f_other: { amount: 15, unit: 'minutes' },
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.rules.find((rule) => rule.ruleId === 'r_total')?.value).toEqual({
      amount: 45,
      unit: 'minutes',
    });
    expect(result.rules.find((rule) => rule.ruleId === 'r_minutes')?.value).toBe(45);
    expect(result.rules.find((rule) => rule.ruleId === 'r_seconds')?.value).toBe(2700);
  });

  it('admits a duration array with options for multiselect', () => {
    const schema = compiled([
      {
        fieldId: 'f_slots',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'duration', unit: 'hours' },
        options: [
          { code: 1, labelKey: 'field.title' },
          { code: 2, labelKey: 'field.title' },
        ],
        labelKey: 'field.title',
      },
    ]);
    const field = fieldOf(schema, 'f_slots');
    expect(field.items?.primitive).toBe('duration');
    expect(field.items?.unit).toBe('hours');
  });
});

describe('address', () => {
  it('compiles and reads its intrinsic members', () => {
    const schema = compiled(
      [
        ADDRESS,
        { fieldId: 'f_country', primitive: 'string', control: 'text', labelKey: 'field.title' },
        { fieldId: 'f_city', primitive: 'string', control: 'text', labelKey: 'field.title' },
      ],
      [
        {
          ruleId: 'r_country',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_country',
          evaluateOn: 'client',
          expr: 'f_home.country',
        },
        {
          ruleId: 'r_city',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_city',
          evaluateOn: 'client',
          expr: 'f_home.city',
        },
      ],
    );
    const result = report(schema, {
      f_home: { line1: '1 Main', city: 'Town', postalCode: '1234', country: 'NZ' },
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.rules.find((rule) => rule.ruleId === 'r_country')?.value).toBe('NZ');
    expect(result.rules.find((rule) => rule.ruleId === 'r_city')?.value).toBe('Town');
  });

  it.each([
    [{ line1: '', city: 'T', postalCode: '1', country: 'NZ' }, /line1 must not be empty/],
    [{ line1: '1', city: '', postalCode: '1', country: 'NZ' }, /city must not be empty/],
    [{ line1: '1', city: 'T', postalCode: '1', country: 'nz' }, /upper-case ISO alpha-2/],
    [
      { line1: '1', city: 'T', postalCode: '1', country: 'NZ', region: '' },
      /region must not be empty/,
    ],
    [{ line1: '1', city: 'T', postalCode: '', country: 'NZ' }, /postalCode must not be empty/],
    [{ line1: '1', city: 'T', postalCode: 12345, country: 'NZ' }, /postalCode must be text/],
    [{ line1: '1', city: 'T', postalCode: '1', country: 'NZ', postcode: '1' }, /undeclared member/],
    [{ line1: '1', city: 'T', postalCode: '1' }, /missing required member "country"/],
  ] as const)('refuses %j', (value, message) => {
    expect(() => toWireValue(value, '$.f', { primitive: 'address' })).toThrow(message);
  });
});

describe('coordinate', () => {
  it('compiles and reads its intrinsic members', () => {
    const schema = compiled(
      [
        COORDINATE,
        { fieldId: 'f_lat', primitive: 'decimal', control: 'decimal', labelKey: 'field.title' },
        { fieldId: 'f_acc', primitive: 'decimal', control: 'decimal', labelKey: 'field.title' },
      ],
      [
        {
          ruleId: 'r_lat',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_lat',
          evaluateOn: 'client',
          expr: 'f_here.latitude',
        },
        {
          ruleId: 'r_acc',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_acc',
          evaluateOn: 'client',
          expr: 'f_here.accuracy',
        },
      ],
    );
    const result = report(schema, {
      f_here: { latitude: '-36.8485', longitude: '174.7633', accuracy: '5' },
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.rules.find((rule) => rule.ruleId === 'r_lat')?.value).toBe('-36.8485');
    expect(result.rules.find((rule) => rule.ruleId === 'r_acc')?.value).toBe('5');
  });

  it.each([
    [{ latitude: '90.1', longitude: '0' }, /latitude must be at most 90/],
    [{ latitude: '-90.1', longitude: '0' }, /latitude must be at least -90/],
    [{ latitude: '0', longitude: '180.1' }, /longitude must be at most 180/],
    [{ latitude: '0', longitude: '0', accuracy: '-0.1' }, /accuracy must be at least 0/],
    [{ latitude: 1, longitude: '0' }, /latitude must be text/],
  ] as const)('refuses %j', (value, message) => {
    expect(() => toWireValue(value, '$.f', { primitive: 'coordinate' })).toThrow(message);
  });
});

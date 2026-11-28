import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  canonicalizeRestricted,
  evaluate,
  parseRestrictedJson,
  toWireValue,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationReport } from '@azx-pbc/axiom-runtime';

/**
 * A quantity's unit is part of its value, `MODEL-2.1.21`.
 *
 * Same-unit arithmetic is exact decimal arithmetic; a value-stated mix is a refusal rather than
 * an `UNKNOWN` and never a silent conversion. The declaration's scale bounds a captured value,
 * and the wire text round-trips through the canonical profile unchanged.
 */

const BASE = {
  schemaId: 's_quantity_runtime',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
} as const;

function schemaOf(
  fields: readonly Record<string, unknown>[],
  rules: readonly Record<string, unknown>[] = [],
): CompiledSchema {
  const document = {
    ...BASE,
    fields,
    rules,
    messages: { m: { en: 'Message' }, 'field.title': { en: 'Title' } },
  };
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      `the fixture did not compile: ${result.diagnostics.map((entry) => entry.detail).join('; ')}`,
    );
  }
  return result.schema;
}

function report(
  schema: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
): EvaluationReport {
  return evaluate(schema, { values }, { tier: 'client' });
}

function quantity(value: string, unit: string): Record<string, unknown> {
  return { value, unit };
}

const MEASURE = {
  fieldId: 'f_amount',
  primitive: 'quantity',
  control: 'quantity',
  units: ['sqm', 'lm'],
  scale: 2,
  labelKey: 'field.title',
} as const;

const TOTAL_SCHEMA = schemaOf(
  [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      minItems: 1,
      labelKey: 'field.title',
      fields: [MEASURE],
    },
    {
      fieldId: 'f_total',
      primitive: 'quantity',
      control: 'quantity',
      units: ['sqm'],
      scale: 2,
      labelKey: 'field.title',
    },
  ],
  [
    {
      ruleId: 'r_total',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_total',
      evaluateOn: 'client',
      expr: 'sum(r in f_rows: r.f_amount)',
    },
  ],
);

describe('same-unit arithmetic', () => {
  it('sums a row table of square metres into one quantity', () => {
    const result = report(TOTAL_SCHEMA, {
      f_rows: [{ f_amount: quantity('2.5', 'sqm') }, { f_amount: quantity('3.5', 'sqm') }],
    });
    expect(result.diagnostics).toEqual([]);
    const total = result.rules.find((rule) => rule.ruleId === 'r_total');
    expect(total?.status).toBe('PASS');
    expect(total?.value).toEqual({ value: '6', unit: 'sqm' });
  });

  it('refuses a value-stated mix of units rather than converting', () => {
    const result = report(TOTAL_SCHEMA, {
      f_rows: [{ f_amount: quantity('2', 'sqm') }, { f_amount: quantity('3', 'lm') }],
    });
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.code).toBe('ENGINE_ERROR');
    expect(result.diagnostics[0]?.params?.['path']).toBe('f_rows');
  });
});

describe('comparison and bounds', () => {
  const COMPARE_SCHEMA = schemaOf(
    [
      {
        fieldId: 'f_a',
        primitive: 'quantity',
        control: 'quantity',
        units: ['sqm', 'lm'],
        scale: 2,
        labelKey: 'field.title',
      },
      {
        fieldId: 'f_b',
        primitive: 'quantity',
        control: 'quantity',
        units: ['sqm', 'lm'],
        scale: 2,
        labelKey: 'field.title',
      },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'switch', labelKey: 'field.title' },
    ],
    [
      {
        ruleId: 'r_same',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_flag',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm',
        expr: 'f_a == f_b',
      },
    ],
  );

  it('compares two quantities of one unit', () => {
    const result = report(COMPARE_SCHEMA, {
      f_a: quantity('5', 'sqm'),
      f_b: quantity('5', 'sqm'),
      f_flag: true,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.rules.find((rule) => rule.ruleId === 'r_same')?.status).toBe('PASS');
  });

  it('refuses a value-stated mixed unit comparison', () => {
    const result = report(COMPARE_SCHEMA, {
      f_a: quantity('5', 'sqm'),
      f_b: quantity('5', 'lm'),
      f_flag: true,
    });
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.code).toBe('ENGINE_ERROR');
  });

  it('compiles a declared bound into a decided rule over the amount', () => {
    const bounded = schemaOf([
      {
        fieldId: 'f_area',
        primitive: 'quantity',
        control: 'quantity',
        units: ['sqm'],
        scale: 2,
        labelKey: 'field.title',
        minimum: '1.5',
        minimumMessageKey: 'm',
      },
    ]);
    const low = report(bounded, { f_area: quantity('1', 'sqm') });
    const rule = low.rules.find((entry) => entry.ruleId === 'r_f_area_minimum');
    expect(rule?.status).toBe('FAIL');
    const ok = report(bounded, { f_area: quantity('2', 'sqm') });
    expect(ok.rules.find((entry) => entry.ruleId === 'r_f_area_minimum')?.status).toBe('PASS');
  });
});

describe('the wire value', () => {
  it('accepts an integer quantity at scale 0 and refuses a fraction', () => {
    const declaration = { primitive: 'quantity' as const, units: ['each'], scale: 0 };
    expect(toWireValue(quantity('2', 'each'), '$.f', declaration)).toEqual(quantity('2', 'each'));
    expect(() => toWireValue(quantity('2.5', 'each'), '$.f', declaration)).toThrow(
      /fractional digits/,
    );
  });

  it('accepts a decimal quantity at scale 2 and refuses a third digit', () => {
    const declaration = { primitive: 'quantity' as const, units: ['sqm'], scale: 2 };
    expect(toWireValue(quantity('1.25', 'sqm'), '$.f', declaration)).toEqual(
      quantity('1.25', 'sqm'),
    );
    expect(() => toWireValue(quantity('1.255', 'sqm'), '$.f', declaration)).toThrow(
      /fractional digits/,
    );
  });

  it('refuses a unit outside the declaration', () => {
    const declaration = { primitive: 'quantity' as const, units: ['sqm'], scale: 2 };
    expect(() => toWireValue(quantity('1', 'kg'), '$.f', declaration)).toThrow(
      /not one of the declared units/,
    );
  });

  it('round-trips through the canonical profile with sorted members', () => {
    const wire = toWireValue(quantity('12.5', 'sqm'), '$.f', {
      primitive: 'quantity',
      units: ['sqm'],
      scale: 2,
    });
    const text = canonicalizeRestricted(wire);
    expect(text).toBe('{"unit":"sqm","value":"12.5"}');
    expect(parseRestrictedJson(text)).toEqual(wire);
  });
});

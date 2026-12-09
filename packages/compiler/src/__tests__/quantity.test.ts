import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The `quantity` primitive, `MODEL-2.1.21`.
 *
 * A quantity's unit set is its domain, so the compiler refuses a mixed-unit operation rather
 * than deferring it: a quantity that silently adds square metres to linear metres is worse than
 * no quantity at all. The wire value carries the unit, so the runtime can still refuse a
 * value-stated mix the declaration could not prove.
 */

const BASE = { schemaId: 's_quantity', schemaVersion: 1, exprVersion: 1 } as const;

function document(
  fields: readonly Record<string, unknown>[],
  rules: readonly Record<string, unknown>[] = [],
): Record<string, unknown> {
  return {
    ...BASE,
    fields,
    messages: { 'field.title': { en: 'Title' }, m: { en: 'Message' } },
    rules,
  };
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
      `the fixture did not compile: ${result.diagnostics.map((entry) => entry.detail).join('; ')}`,
    );
  }
  return result.schema;
}

function fieldOf(schema: CompiledSchema, fieldId: string): CompiledField {
  const field = schema.fields.find((candidate) => candidate.fieldId === fieldId);
  if (field === undefined) throw new Error(`the artifact lost ${fieldId}`);
  return field;
}

function quantity(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    fieldId: 'f_q',
    primitive: 'quantity',
    control: 'quantity',
    units: ['sqm', 'lm'],
    scale: 2,
    labelKey: 'field.title',
    ...extra,
  };
}

describe('the quantity declaration', () => {
  it('compiles units, scale and the control onto the field', () => {
    const schema = compiled([quantity()]);
    expect(fieldOf(schema, 'f_q')).toMatchObject({
      primitive: 'quantity',
      control: 'quantity',
      units: ['sqm', 'lm'],
      scale: 2,
    });
  });

  it('defaults scale to 0 when the author states none', () => {
    const schema = compiled([quantity({ scale: undefined })]);
    expect(fieldOf(schema, 'f_q').scale).toBeUndefined();
    expect(fieldOf(schema, 'f_q').units).toEqual(['sqm', 'lm']);
  });

  it('compiles a quantity item on an array', () => {
    const schema = compiled([
      {
        fieldId: 'f_rows',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'quantity', units: ['each'], scale: 0 },
        labelKey: 'field.title',
      },
    ]);
    expect(fieldOf(schema, 'f_rows').items).toEqual({
      primitive: 'quantity',
      units: ['each'],
      scale: 0,
    });
  });

  it.each([
    ['an empty list', { units: [] }, 'lists no unit'],
    ['a duplicate unit', { units: ['sqm', 'sqm'] }, 'lists `sqm` twice'],
    ['a malformed unit', { units: ['SQ M'] }, 'is not a lower-case unit code'],
    ['a missing unit list', { units: undefined }, 'declares no `units`'],
    ['a scale above six', { scale: 7 }, 'SCHEMA_INVALID'],
  ])('refuses %s', (_label, extra, detail) => {
    const [diagnostic] = diagnosticsOf([quantity(extra)]);
    expect(diagnostic).toBeDefined();
    expect(diagnostic).toContain(detail);
  });

  it('refuses units on a non-quantity field', () => {
    const [diagnostic] = diagnosticsOf([
      { fieldId: 'f_text', primitive: 'string', control: 'text', units: ['sqm'] },
    ]);
    expect(diagnostic).toContain('SCHEMA_INVALID');
    expect(diagnostic).toContain('domain of a `quantity` declaration');
  });

  it('bounds an over-long malformed units entry in SCHEMA_INVALID output', () => {
    const longUnit = `BAD_${'u'.repeat(80)}_tail`;
    const [diagnostic] = diagnosticsOf([quantity({ units: [longUnit] })]);
    expect(diagnostic).toBeDefined();
    expect(diagnostic).toContain('SCHEMA_INVALID');
    expect(diagnostic).toContain(`"BAD_${'u'.repeat(60)}..."`);
    expect(diagnostic).not.toContain('_tail');
  });
});

describe('the quantity type', () => {
  const area = quantity({ fieldId: 'f_area', units: ['sqm'] });
  const length = quantity({ fieldId: 'f_length', units: ['lm'] });
  const total = quantity({ fieldId: 'f_total', units: ['sqm', 'lm'] });

  it('refuses a sum of two disjoint unit sets, naming both units and fields', () => {
    const [diagnostic] = diagnosticsOf(
      [area, length, total],
      [
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: 'f_area + f_length',
        },
      ],
    );
    expect(diagnostic).toContain('TYPE_MISMATCH');
    expect(diagnostic).toContain('sqm');
    expect(diagnostic).toContain('lm');
    expect(diagnostic).toContain('f_area');
    expect(diagnostic).toContain('f_length');
    expect(diagnostic).toContain('no unit conversion');
  });

  it('refuses a comparison of two disjoint unit sets', () => {
    const [diagnostic] = diagnosticsOf(
      [area, length, { fieldId: 'f_flag', primitive: 'boolean', control: 'switch' }],
      [
        {
          ruleId: 'r_flag',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_flag',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: 'f_area > f_length',
        },
      ],
    );
    expect(diagnostic).toContain('TYPE_MISMATCH');
    expect(diagnostic).toContain('sqm');
    expect(diagnostic).toContain('lm');
  });

  it('admits a sum of two overlapping unit sets', () => {
    const schema = compiled(
      [area, total],
      [
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: 'f_area + f_area',
        },
      ],
    );
    expect(fieldOf(schema, 'f_total').units).toEqual(['sqm', 'lm']);
  });

  it('compiles a minimum bound to a rule over the value member', () => {
    const schema = compiled([
      quantity({ minimum: '1.5', maximum: '100', minimumMessageKey: 'm', maximumMessageKey: 'm' }),
    ]);
    const minimum = schema.rules?.find((rule) => rule.ruleId === 'r_f_q_minimum');
    expect(minimum?.expr).toMatchObject({
      kind: 'or',
      args: [
        { kind: 'call', op: 'empty', args: [{ kind: 'path', path: 'f_q' }] },
        {
          kind: 'compare',
          op: '>=',
          args: [
            { kind: 'path', path: 'f_q.value' },
            { kind: 'literal', domain: 'decimal', value: '1.5' },
          ],
        },
      ],
    });
  });
});

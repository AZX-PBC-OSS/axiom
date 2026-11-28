import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * `rowsFrom` is an Expr v1 integer expression, `MODEL-2.1.22`.
 *
 * The expected count is a decided fact: the compiler types the expression, refuses one that
 * reads the array it sizes, and refuses a cycle. The runtime evaluates it once and folds a
 * difference into readiness.
 */

const BASE = { schemaId: 's_rows', schemaVersion: 1, exprVersion: 1 } as const;

function document(fields: readonly Record<string, unknown>[]): Record<string, unknown> {
  return { ...BASE, fields, messages: { m: { en: 'Message' } }, rules: [] };
}

function diagnosticsOf(fields: readonly Record<string, unknown>[]): readonly string[] {
  const result = compile(JSON.stringify(document(fields)));
  return result.ok
    ? []
    : result.diagnostics.map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`);
}

const COUNT = {
  fieldId: 'f_count',
  primitive: 'integer',
  control: 'integer',
  minimum: 0,
  maximum: 20,
  minimumMessageKey: 'm',
  maximumMessageKey: 'm',
} as const;

const NAMES = {
  fieldId: 'f_names',
  primitive: 'array',
  control: 'tags',
  items: { primitive: 'string' },
  rowKey: { mode: 'assigned' },
} as const;

const PETS = {
  fieldId: 'f_pets',
  primitive: 'array',
  rowKey: { mode: 'assigned' },
  rowsFrom: 'f_count',
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
} as const;

const rowsFromField = (rowsFrom: string): Record<string, unknown> => ({ ...PETS, rowsFrom });

describe('rowsFrom', () => {
  it('compiles the expression and its authored source onto the array', () => {
    const result = compile(JSON.stringify(document([COUNT, NAMES, rowsFromField('len(f_names)')])));
    if (!result.ok) throw new Error(result.diagnostics.map((entry) => entry.detail).join('; '));
    const pets = result.schema.fields.find((field) => field.fieldId === 'f_pets');
    expect(pets?.rowsFrom).toMatchObject({ kind: 'call', op: 'len' });
    expect(pets?.rowsFromSource).toBe('len(f_names)');
  });

  it('refuses rowsFrom on a non-array field, naming the member', () => {
    const [diagnostic] = diagnosticsOf([{ ...COUNT, rowsFrom: 'f_count' }]);
    expect(diagnostic).toContain('SCHEMA_INVALID');
    expect(diagnostic).toContain('`rowsFrom` sizes an `array` field');
  });

  it('refuses a non-integer expression', () => {
    const [diagnostic] = diagnosticsOf([COUNT, NAMES, rowsFromField('f_names')]);
    expect(diagnostic).toContain('TYPE_MISMATCH');
    expect(diagnostic).toContain('must be an integer expression');
  });

  it('refuses an expression that reads the array it sizes', () => {
    const [diagnostic] = diagnosticsOf([COUNT, rowsFromField('len(f_pets)')]);
    expect(diagnostic).toContain('SCHEMA_INVALID');
    expect(diagnostic).toContain('reads the array it sizes');
  });

  it('refuses a cycle through two row counts', () => {
    const diagnostics = diagnosticsOf([
      COUNT,
      { ...PETS, rowsFrom: 'len(f_other)' },
      {
        fieldId: 'f_other',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        rowsFrom: 'len(f_pets)',
        fields: [{ fieldId: 'f_x', primitive: 'string', control: 'text' }],
      },
    ]);
    expect(diagnostics.some((entry) => entry.includes('CYCLE_DETECTED'))).toBe(true);
    expect(diagnostics.some((entry) => entry.includes('forms a cycle'))).toBe(true);
  });

  it('refuses a negative integer literal', () => {
    const [diagnostic] = diagnosticsOf([COUNT, rowsFromField('-1')]);
    expect(diagnostic).toContain('SCHEMA_INVALID');
    expect(diagnostic).toContain('negative literal');
  });

  it('admits the arithmetic and count forms the clause names', () => {
    for (const expr of [
      'f_count',
      'len(f_names)',
      'f_count + 1',
      'count_where(r in f_names: len(r) > 0)',
    ]) {
      expect(diagnosticsOf([COUNT, NAMES, rowsFromField(expr)])).toEqual([]);
    }
  });
});

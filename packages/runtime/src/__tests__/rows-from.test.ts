import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The expected row count is a decided fact, `MODEL-2.1.22`.
 *
 * The engine evaluates the `rowsFrom` expression and compares it with the array's length; a
 * difference is a blocker naming the source and both numbers. It never creates or removes a
 * row, so the host reconciles. A negative or over-ceiling value is a named refusal.
 */

function schemaOf(fields: readonly Record<string, unknown>[]): CompiledSchema {
  const document = {
    schemaId: 's_rows_runtime',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields,
    rules: [],
    messages: { m: { en: 'Message' } },
  };
  const result = compile(JSON.stringify(document));
  if (!result.ok) throw new Error(result.diagnostics.map((entry) => entry.detail).join('; '));
  return result.schema;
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

function stateOf(schema: CompiledSchema, values: Readonly<Record<string, unknown>>) {
  return describeFormState(schema, { values });
}

describe('the row count fact', () => {
  it('is within when the count and the rows agree', () => {
    const schema = schemaOf([COUNT, PETS]);
    const state = stateOf(schema, {
      f_count: 2,
      f_pets: [{ f_name: 'Ada' }, { f_name: 'Bo' }],
    });
    const pets = state.fields.find((field) => field.fieldId === 'f_pets');
    expect(pets?.rowCount).toEqual({
      kind: 'within',
      expected: 2,
      actual: 2,
      source: 'f_count',
    });
    expect(state.blockers).toEqual([]);
  });

  it('blocks a count of 2 with three rows, naming both numbers and the source', () => {
    const schema = schemaOf([COUNT, PETS]);
    const state = stateOf(schema, {
      f_count: 2,
      f_pets: [{ f_name: 'Ada' }, { f_name: 'Bo' }, { f_name: 'Cy' }],
    });
    expect(state.blockers).toEqual([
      {
        kind: 'rowCount',
        fieldId: 'f_pets',
        expected: 2,
        actual: 3,
        source: 'f_count',
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('derives the count from a list length', () => {
    const schema = schemaOf([NAMES, { ...PETS, rowsFrom: 'len(f_names)' }]);
    const state = stateOf(schema, {
      f_names: ['Ada', 'Bo', 'Cy'],
      f_pets: [{ f_name: 'Ada' }, { f_name: 'Bo' }, { f_name: 'Cy' }],
    });
    expect(state.blockers).toEqual([]);
  });

  it('states undetermined when the count source is absent', () => {
    const schema = schemaOf([COUNT, PETS]);
    const state = stateOf(schema, { f_pets: [{ f_name: 'Ada' }] });
    const pets = state.fields.find((field) => field.fieldId === 'f_pets');
    expect(pets?.rowCount).toEqual({ kind: 'undetermined', source: 'f_count' });
    expect(state.blockers).toEqual([]);
  });

  it('refuses a computed negative count rather than reading it as empty', () => {
    const schema = schemaOf([COUNT, { ...PETS, rowsFrom: 'f_count - 5' }]);
    const state = stateOf(schema, { f_count: 0, f_pets: [] });
    expect(state.blockers).toEqual([
      {
        kind: 'rowCount',
        fieldId: 'f_pets',
        expected: -5,
        actual: 0,
        source: 'f_count - 5',
        reason: 'negative',
      },
    ]);
  });

  it('refuses a count above the admitted ceiling, naming the ceiling', () => {
    const schema = schemaOf([COUNT, { ...PETS, rowsFrom: 'f_count * 1000' }]);
    const state = stateOf(schema, { f_count: 2, f_pets: [] });
    expect(state.blockers).toEqual([
      {
        kind: 'rowCount',
        fieldId: 'f_pets',
        expected: 2000,
        actual: 0,
        source: 'f_count * 1000',
        reason: 'ceiling',
        ceiling: 1000,
      },
    ]);
  });

  it('counts the rows a container with one withheld member still addresses', () => {
    // A row whose key this device may state already names itself, so the number of rows is a
    // fact the identity surfaces state and one held cell cannot make the count undetermined.
    const schema = schemaOf([
      COUNT,
      {
        fieldId: 'f_pets',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_name' },
        rowsFrom: 'f_count',
        fields: [
          { fieldId: 'f_name', primitive: 'string', control: 'text' },
          { fieldId: 'f_note', primitive: 'string', control: 'text' },
        ],
      },
    ]);
    const state = describeFormState(schema, {
      values: {
        f_count: 2,
        f_pets: [
          { f_name: 'Ada', f_note: 'one' },
          { f_name: 'Bo', f_note: 'two' },
          { f_name: 'Cy', f_note: 'three' },
        ],
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_note', access: 'write_only' }],
      },
    });
    expect(state.fields.find((field) => field.fieldId === 'f_pets')?.rowCount).toEqual({
      kind: 'mismatch',
      expected: 2,
      actual: 3,
      source: 'f_count',
    });
    expect(state.blockers).toEqual([
      { kind: 'rowCount', fieldId: 'f_pets', expected: 2, actual: 3, source: 'f_count' },
    ]);
  });
});

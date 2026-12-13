import { describe, expect, it } from 'vitest';
import { ITEM_PRIMITIVES, isRecord } from '@azx-pbc/axiom-runtime';
import type { ItemPrimitive, Primitive } from '@azx-pbc/axiom-runtime';
import {
  VALUE_BOUND_KIND_BY_PRIMITIVE,
  checkSchema,
  closedShapeErrors,
  optionCodeKindFor,
} from '@azx-pbc/axiom-compiler';
import type { OptionCodeKind, ValueBoundKind } from '@azx-pbc/axiom-compiler';
import { SCHEMA_V1 } from '../schema/schema-v1.generated.js';

function documentWithField(field: Record<string, unknown>): Record<string, unknown> {
  return {
    schemaId: 'primitive_domains_test',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_target', ...field }],
    messages: { 'msg.ok': { en: 'OK' } },
    rules: [],
  };
}

/** Extracts the `allOf` clauses of `$defs.field` from the published metaschema. */
function fieldAllOfClauses(): readonly Record<string, unknown>[] {
  const defs = isRecord(SCHEMA_V1) ? SCHEMA_V1['$defs'] : undefined;
  const field = isRecord(defs) ? defs['field'] : undefined;
  const allOf = isRecord(field) ? field['allOf'] : undefined;
  if (!Array.isArray(allOf)) throw new Error('SCHEMA_V1.$defs.field.allOf is missing');
  return allOf.filter(isRecord);
}

describe('VALUE_BOUND_KIND_BY_PRIMITIVE', () => {
  it.each<[Primitive, ValueBoundKind]>([
    ['integer', 'integer'],
    ['money', 'integer'],
    ['decimal', 'decimal'],
    ['quantity', 'decimal'],
    ['date', 'date'],
    ['instant', 'instant'],
    ['time', 'time'],
    ['string', 'none'],
    ['boolean', 'none'],
    ['media_ref', 'none'],
    ['signature_ref', 'none'],
    ['timeslot', 'none'],
    ['duration', 'none'],
    ['address', 'none'],
    ['coordinate', 'none'],
    ['record', 'none'],
    ['array', 'none'],
  ])('maps primitive `%s` to bound kind `%s`', (primitive, expected) => {
    expect(VALUE_BOUND_KIND_BY_PRIMITIVE[primitive]).toBe(expected);
  });

  it('matches the exact primitive set admitted for `minimum`/`maximum` in schema.v1.json', () => {
    const clause = fieldAllOfClauses().find((entry) => {
      const elseBranch = entry['else'];
      if (!isRecord(elseBranch)) return false;
      const props = elseBranch['properties'];
      return isRecord(props) && props['minimum'] === false && props['maximum'] === false;
    });
    if (clause === undefined || !isRecord(clause['if'])) {
      throw new Error('minimum/maximum admission clause not found in schema.v1.json');
    }
    const ifProps = clause['if']['properties'];
    const primitiveSchema = isRecord(ifProps) ? ifProps['primitive'] : undefined;
    const metaschemaPrimitives =
      isRecord(primitiveSchema) && Array.isArray(primitiveSchema['enum'])
        ? primitiveSchema['enum'].filter((entry): entry is string => typeof entry === 'string')
        : [];
    const registryPrimitives = Object.entries(VALUE_BOUND_KIND_BY_PRIMITIVE)
      .filter(([, kind]) => kind !== 'none')
      .map(([primitive]) => primitive);

    expect([...registryPrimitives].sort()).toEqual([...metaschemaPrimitives].sort());
  });

  it('aligns member-refusal wording with time and quantity bounds', () => {
    for (const field of [
      { primitive: 'time', control: 'time', minItems: 1 },
      { primitive: 'quantity', control: 'quantity', units: ['kg'], minItems: 1 },
    ]) {
      const closed = closedShapeErrors(documentWithField(field));
      const refusal = closed.find((entry) => entry.path === '$.fields[0].minItems');
      expect(refusal?.detail).toContain('did you mean `minimum`?');
    }

    const booleanMin = closedShapeErrors(
      documentWithField({ primitive: 'boolean', control: 'checkbox', minimum: 1 }),
    ).find((entry) => entry.path === '$.fields[0].minimum');
    expect(booleanMin?.detail).toContain('`time`');
    expect(booleanMin?.detail).toContain('`quantity`');

    const checked = checkSchema(
      JSON.stringify(documentWithField({ primitive: 'time', control: 'time', maxItems: 2 })),
    );
    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      expect(checked.diagnostics[0]?.detail).toContain('did you mean `maximum`?');
    }
  });
});

describe('optionCodeKindFor', () => {
  it.each<[Primitive, OptionCodeKind | undefined]>([
    ['string', 'text'],
    ['integer', 'ordinal'],
    ['boolean', 'boolean'],
    ['duration', 'amount'],
    ['decimal', undefined],
    ['money', undefined],
    ['quantity', undefined],
    ['date', undefined],
    ['instant', undefined],
    ['time', undefined],
    ['media_ref', undefined],
    ['signature_ref', undefined],
    ['timeslot', undefined],
    ['address', undefined],
    ['coordinate', undefined],
    ['record', undefined],
    ['array', undefined],
  ])('maps scalar primitive `%s` to option code kind `%s`', (primitive, expected) => {
    expect(optionCodeKindFor(primitive)).toBe(expected);
  });

  it.each<[ItemPrimitive, OptionCodeKind | undefined]>([
    ['string', 'text'],
    ['integer', 'ordinal'],
    ['duration', 'amount'],
    ['boolean', undefined],
    ['decimal', undefined],
    ['money', undefined],
    ['date', undefined],
    ['instant', undefined],
    ['time', undefined],
    ['media_ref', undefined],
    ['quantity', undefined],
  ])('maps array of `%s` items to option code kind `%s`', (itemPrimitive, expected) => {
    expect(optionCodeKindFor('array', itemPrimitive)).toBe(expected);
  });

  it('matches the exact scalar and array-item primitives admitted for `options` in schema.v1.json', () => {
    const clause = fieldAllOfClauses().find((entry) => {
      const elseBranch = entry['else'];
      if (!isRecord(elseBranch) || !isRecord(elseBranch['not'])) return false;
      const required = elseBranch['not']['required'];
      return Array.isArray(required) && required.length === 1 && required[0] === 'options';
    });
    if (clause === undefined || !isRecord(clause['if']) || !Array.isArray(clause['if']['anyOf'])) {
      throw new Error('options admission clause not found in schema.v1.json');
    }
    const [scalarArm, arrayArm] = clause['if']['anyOf'];
    const scalarEnum =
      isRecord(scalarArm) &&
      isRecord(scalarArm['properties']) &&
      isRecord(scalarArm['properties']['primitive']) &&
      Array.isArray(scalarArm['properties']['primitive']['enum'])
        ? scalarArm['properties']['primitive']['enum'].filter(
            (entry): entry is string => typeof entry === 'string',
          )
        : [];
    const itemEnum =
      isRecord(arrayArm) &&
      isRecord(arrayArm['properties']) &&
      isRecord(arrayArm['properties']['items']) &&
      isRecord(arrayArm['properties']['items']['properties']) &&
      isRecord(arrayArm['properties']['items']['properties']['primitive']) &&
      Array.isArray(arrayArm['properties']['items']['properties']['primitive']['enum'])
        ? arrayArm['properties']['items']['properties']['primitive']['enum'].filter(
            (entry): entry is string => typeof entry === 'string',
          )
        : [];

    const registryScalars = (Object.keys(VALUE_BOUND_KIND_BY_PRIMITIVE) as Primitive[]).filter(
      (primitive) => primitive !== 'array' && optionCodeKindFor(primitive) !== undefined,
    );
    const registryItems = ITEM_PRIMITIVES.filter(
      (itemPrimitive) => optionCodeKindFor('array', itemPrimitive) !== undefined,
    );

    expect([...registryScalars].sort()).toEqual([...scalarEnum].sort());
    expect([...registryItems].sort()).toEqual([...itemEnum].sort());
  });
});

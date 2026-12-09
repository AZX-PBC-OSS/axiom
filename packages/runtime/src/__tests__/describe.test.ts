import { describe, expect, it } from 'vitest';
import type { CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { describeArtifact } from '@azx-pbc/axiom-runtime/describe';
import type { ArtifactDescription, DescribedField } from '@azx-pbc/axiom-runtime/describe';

function schemaWith(fields: readonly CompiledField[]): CompiledSchema {
  return {
    schemaId: 'describe_test',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
  };
}

function summarize(description: ArtifactDescription): readonly {
  readonly fieldId: string;
  readonly path: string;
  readonly enclosingArrays: readonly string[];
}[] {
  return description.fields.map((entry) => ({
    fieldId: entry.field.fieldId,
    path: entry.path,
    enclosingArrays: entry.enclosingArrays,
  }));
}

describe('describeArtifact', () => {
  it('returns an empty description for a schema with no fields', () => {
    const description = describeArtifact(schemaWith([]));

    expect(description.fields).toEqual([]);
    expect(description.byFieldId.size).toBe(0);
    expect(description.byFieldId.get('f_missing')).toBeUndefined();
    expect(Object.isFrozen(description)).toBe(true);
    expect(Object.isFrozen(description.fields)).toBe(true);
  });

  it('describes top-level scalar fields and scalar arrays in declaration order', () => {
    const nameField: CompiledField = { fieldId: 'f_name', primitive: 'string', control: 'text' };
    const ageField: CompiledField = { fieldId: 'f_age', primitive: 'integer', control: 'integer' };
    const tagsField: CompiledField = {
      fieldId: 'a_tags',
      primitive: 'array',
      items: { primitive: 'string' },
    };

    const description = describeArtifact(schemaWith([nameField, ageField, tagsField]));

    expect(summarize(description)).toEqual([
      { fieldId: 'f_name', path: 'f_name', enclosingArrays: [] },
      { fieldId: 'f_age', path: 'f_age', enclosingArrays: [] },
      { fieldId: 'a_tags', path: 'a_tags', enclosingArrays: [] },
    ]);
    expect(description.fields[0]?.field).toBe(nameField);
    expect(description.fields[1]?.field).toBe(ageField);
    expect(description.fields[2]?.field).toBe(tagsField);
  });

  it('traverses nested records in depth-first pre-order without adding to enclosingArrays', () => {
    const schema = schemaWith([
      { fieldId: 'f_title', primitive: 'string' },
      {
        fieldId: 'r_addr',
        primitive: 'record',
        fields: [
          { fieldId: 'f_city', primitive: 'string' },
          {
            fieldId: 'r_geo',
            primitive: 'record',
            fields: [
              { fieldId: 'f_lat', primitive: 'decimal' },
              { fieldId: 'f_lon', primitive: 'decimal' },
            ],
          },
          { fieldId: 'f_zip', primitive: 'string' },
        ],
      },
      { fieldId: 'r_empty', primitive: 'record', fields: [] },
      { fieldId: 'f_after', primitive: 'boolean' },
    ]);

    const description = describeArtifact(schema);

    expect(summarize(description)).toEqual([
      { fieldId: 'f_title', path: 'f_title', enclosingArrays: [] },
      { fieldId: 'r_addr', path: 'r_addr', enclosingArrays: [] },
      { fieldId: 'f_city', path: 'r_addr.f_city', enclosingArrays: [] },
      { fieldId: 'r_geo', path: 'r_addr.r_geo', enclosingArrays: [] },
      { fieldId: 'f_lat', path: 'r_addr.r_geo.f_lat', enclosingArrays: [] },
      { fieldId: 'f_lon', path: 'r_addr.r_geo.f_lon', enclosingArrays: [] },
      { fieldId: 'f_zip', path: 'r_addr.f_zip', enclosingArrays: [] },
      { fieldId: 'r_empty', path: 'r_empty', enclosingArrays: [] },
      { fieldId: 'f_after', path: 'f_after', enclosingArrays: [] },
    ]);
  });

  it('tracks enclosingArrays for repeating array members without including the array itself', () => {
    const schema = schemaWith([
      {
        fieldId: 'a_items',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_sku' },
        fields: [
          { fieldId: 'f_sku', primitive: 'string' },
          { fieldId: 'f_qty', primitive: 'integer' },
          {
            fieldId: 'r_meta',
            primitive: 'record',
            fields: [{ fieldId: 'f_note', primitive: 'string' }],
          },
        ],
      },
      { fieldId: 'f_total', primitive: 'decimal' },
    ]);

    const description = describeArtifact(schema);

    expect(summarize(description)).toEqual([
      { fieldId: 'a_items', path: 'a_items', enclosingArrays: [] },
      { fieldId: 'f_sku', path: 'a_items.f_sku', enclosingArrays: ['a_items'] },
      { fieldId: 'f_qty', path: 'a_items.f_qty', enclosingArrays: ['a_items'] },
      { fieldId: 'r_meta', path: 'a_items.r_meta', enclosingArrays: ['a_items'] },
      { fieldId: 'f_note', path: 'a_items.r_meta.f_note', enclosingArrays: ['a_items'] },
      { fieldId: 'f_total', path: 'f_total', enclosingArrays: [] },
    ]);
  });

  it('orders enclosingArrays from outermost to innermost across nested repeating arrays and records', () => {
    const schema = schemaWith([
      {
        fieldId: 'r_section',
        primitive: 'record',
        fields: [
          {
            fieldId: 'a_outer',
            primitive: 'array',
            fields: [
              { fieldId: 'f_outer_label', primitive: 'string' },
              {
                fieldId: 'a_inner',
                primitive: 'array',
                fields: [
                  { fieldId: 'f_code', primitive: 'string' },
                  {
                    fieldId: 'a_deep',
                    primitive: 'array',
                    fields: [{ fieldId: 'f_leaf', primitive: 'integer' }],
                  },
                ],
              },
              { fieldId: 'f_outer_tail', primitive: 'boolean' },
            ],
          },
        ],
      },
      { fieldId: 'f_root_tail', primitive: 'string' },
    ]);

    const description = describeArtifact(schema);

    expect(summarize(description)).toEqual([
      { fieldId: 'r_section', path: 'r_section', enclosingArrays: [] },
      { fieldId: 'a_outer', path: 'r_section.a_outer', enclosingArrays: [] },
      {
        fieldId: 'f_outer_label',
        path: 'r_section.a_outer.f_outer_label',
        enclosingArrays: ['a_outer'],
      },
      {
        fieldId: 'a_inner',
        path: 'r_section.a_outer.a_inner',
        enclosingArrays: ['a_outer'],
      },
      {
        fieldId: 'f_code',
        path: 'r_section.a_outer.a_inner.f_code',
        enclosingArrays: ['a_outer', 'a_inner'],
      },
      {
        fieldId: 'a_deep',
        path: 'r_section.a_outer.a_inner.a_deep',
        enclosingArrays: ['a_outer', 'a_inner'],
      },
      {
        fieldId: 'f_leaf',
        path: 'r_section.a_outer.a_inner.a_deep.f_leaf',
        enclosingArrays: ['a_outer', 'a_inner', 'a_deep'],
      },
      {
        fieldId: 'f_outer_tail',
        path: 'r_section.a_outer.f_outer_tail',
        enclosingArrays: ['a_outer'],
      },
      { fieldId: 'f_root_tail', path: 'f_root_tail', enclosingArrays: [] },
    ]);
  });

  it('indexes every described field by fieldId with identical object references', () => {
    const schema = schemaWith([
      { fieldId: 'f_name', primitive: 'string' },
      {
        fieldId: 'r_addr',
        primitive: 'record',
        fields: [{ fieldId: 'f_city', primitive: 'string' }],
      },
      {
        fieldId: 'a_items',
        primitive: 'array',
        fields: [{ fieldId: 'f_qty', primitive: 'integer' }],
      },
    ]);

    const description = describeArtifact(schema);

    expect(description.byFieldId.size).toBe(description.fields.length);
    for (const entry of description.fields) {
      const found: DescribedField | undefined = description.byFieldId.get(entry.field.fieldId);
      expect(found).toBe(entry);
    }
    expect(description.byFieldId.get('f_unknown')).toBeUndefined();
  });

  it('freezes the description, fields array, entries, and enclosingArrays arrays', () => {
    const schema = schemaWith([
      { fieldId: 'f_top', primitive: 'string' },
      {
        fieldId: 'a_rows',
        primitive: 'array',
        fields: [{ fieldId: 'f_cell', primitive: 'string' }],
      },
    ]);

    const description = describeArtifact(schema);

    expect(Object.isFrozen(description)).toBe(true);
    expect(Object.isFrozen(description.fields)).toBe(true);
    for (const entry of description.fields) {
      expect(Object.isFrozen(entry)).toBe(true);
      expect(Object.isFrozen(entry.enclosingArrays)).toBe(true);
    }
  });
});

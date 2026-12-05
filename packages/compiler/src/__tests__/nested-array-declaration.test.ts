import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * An `array`'s item domain is a scalar, never another `array`.
 *
 * v1 addresses no row for an array declared inside another array's row, so the metaschema's
 * item domain — and the declaration check that names `minItems`/`maxItems` on such a field —
 * refuse the shape before a host is asked to paint it. The refusal is what keeps the renderer
 * from receiving a list it cannot address; this case pins the code and the instance path so a
 * future spelling of the same mistake still lands on a legible diagnostic.
 */

const DOCUMENT = {
  schemaId: 's_nested_array_declaration',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_parents',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      labelKey: 'l.parents',
      // The spelling the schema does not admit: an array whose item domain is another array.
      items: { primitive: 'array' },
    },
  ],
  messages: { 'l.parents': { en: 'Parents' } },
};

describe('an array of arrays', () => {
  it('is refused at the item domain, naming the primitive it admits', () => {
    const compiled = compile(JSON.stringify(DOCUMENT));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    const refusal = compiled.diagnostics.find(
      (entry) => entry.path === '$.fields[0].items.primitive',
    );
    expect(refusal).toBeDefined();
    expect(refusal?.code).toBe('SCHEMA_INVALID');
    expect(refusal?.detail).toContain('`array`');
    expect(refusal?.detail).toContain('`string`');
  });

  it('is refused at the declaration check when the row-shaped spelling states a count', () => {
    const rowShaped = {
      ...DOCUMENT,
      fields: [
        {
          fieldId: 'f_parents',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          labelKey: 'l.parents',
          fields: [
            {
              fieldId: 'f_children',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              labelKey: 'l.children',
              minItems: 1,
              fields: [
                {
                  fieldId: 'f_child_name',
                  primitive: 'string',
                  control: 'text',
                  labelKey: 'l.child',
                },
              ],
            },
          ],
        },
      ],
      messages: {
        'l.parents': { en: 'Parents' },
        'l.children': { en: 'Children' },
        'l.child': { en: 'Child name' },
      },
    };
    const compiled = compile(JSON.stringify(rowShaped));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'INVALID_RULE_SCOPE',
        path: '$.fields[0].fields[0].minItems',
      }),
    );
    const refusal = compiled.diagnostics.find(
      (entry) => entry.path === '$.fields[0].fields[0].minItems',
    );
    expect(refusal?.detail).toContain('nested array');
  });
});

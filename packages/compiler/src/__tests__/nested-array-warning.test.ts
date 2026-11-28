import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';

/** An array declared inside an array: admitted, and addressable by nothing. */
const documentSource = JSON.stringify({
  schemaId: 's_nested',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_outer',
      primitive: 'array',
      labelKey: 'f.outer',
      rowKey: { mode: 'assigned' },
      fields: [
        {
          fieldId: 'f_inner',
          primitive: 'array',
          labelKey: 'f.inner',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'f.note' }],
        },
      ],
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_outer', colSpan: 1 }],
    },
  ],
  messages: {
    'f.outer': { en: 'Outer.' },
    'f.inner': { en: 'Inner.' },
    'f.note': { en: 'Note.' },
    'layout.section': { en: 'Section.' },
  },
});

describe('an array declared inside another array', () => {
  it('compiles, and warns that no row of it can be addressed', () => {
    const result = compile(documentSource);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const warning = result.warnings.find((candidate) => candidate.code === 'NESTED_ARRAY_INERT');
    expect(warning).toMatchObject({ path: '$.fields[0].fields[0]' });
    expect(warning?.detail).toContain('v1 addresses no row for a nested array');
  });
});

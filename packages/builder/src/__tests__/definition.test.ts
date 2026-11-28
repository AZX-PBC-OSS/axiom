import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { DefinitionError, defineDocument } from '@azx-pbc/axiom-builder';

/**
 * The definition door's runtime half.
 *
 * `test/types/typed-bindings.test.tsx` proves what the definition carries in the type. This file
 * proves what it returns and what it refuses: the compiler's own artifact, and a `DefinitionError`
 * that keeps every diagnostic when the literal is not a document the contract admits. The failure
 * is named rather than asserted by message text alone, because a bundler reports the class and the
 * paths it carries.
 */

const DOCUMENT = {
  schemaId: 's_definition',
  schemaVersion: 1,
  exprVersion: 1,
  messages: {
    'field.total.label': { en: 'Total' },
    'field.lines.label': { en: 'Lines' },
    'field.line_id.label': { en: 'Line' },
  },
  fields: [
    {
      fieldId: 'f_total',
      primitive: 'money',
      control: 'money',
      currency: 'AUD',
      scale: 2,
      labelKey: 'field.total.label',
    },
    {
      fieldId: 'f_lines',
      primitive: 'array',
      labelKey: 'field.lines.label',
      rowKey: { mode: 'natural', fieldId: 'f_line_id' },
      fields: [
        {
          fieldId: 'f_line_id',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.line_id.label',
        },
      ],
    },
  ],
  layout: [],
} as const;

describe('defineDocument', () => {
  it('returns the artifact the compiler produced for the literal', () => {
    const artifact = defineDocument(DOCUMENT);
    const direct = compile(JSON.stringify(DOCUMENT));
    if (!direct.ok) throw new Error('the fixture did not compile');

    expect(artifact.schemaId).toBe('s_definition');
    expect(artifact.fields.map((field) => field.fieldId)).toEqual(['f_total', 'f_lines']);
    // The definition is not a wrapper: its bytes are the compile's own artifact.
    expect(artifact).toEqual(direct.schema);
  });

  it('throws a DefinitionError carrying every diagnostic when the literal is refused', () => {
    // An option-less array must declare a row key (`schema.v1.json` `field`), so the compiler
    // refuses this document at the field's path. `defineDocument` cannot return half an artifact.
    const refused = {
      ...DOCUMENT,
      schemaId: 's_definition_refused',
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          labelKey: 'field.lines.label',
          fields: [
            {
              fieldId: 'f_line_id',
              primitive: 'string',
              control: 'text',
              labelKey: 'field.line_id.label',
            },
          ],
        },
      ],
    } as const;

    let refusal: unknown;
    try {
      defineDocument(refused);
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toBeInstanceOf(DefinitionError);
    if (!(refusal instanceof DefinitionError)) throw new Error('expected a DefinitionError');
    expect(refusal.schemaId).toBe('s_definition_refused');
    expect(refusal.diagnostics.length).toBeGreaterThan(0);
    expect(refusal.diagnostics[0]?.path).toBe('$.fields[0]');
    expect(refusal.message).toContain('s_definition_refused');
  });
});

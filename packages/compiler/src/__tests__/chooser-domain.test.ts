import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * A chooser with no domain offers nothing to choose.
 *
 * `select`, `radio` and `combobox` present a set the field declares. A field with neither
 * `options` nor `optionSource` compiles today and then renders its stored value read-only, so
 * the user can never make the choice the control exists for. The refusal names the field, the
 * control and the missing member, and the same field with a domain still compiles.
 */

interface ProbeOption {
  code: string | number;
  labelKey: string;
}

interface ProbeField {
  fieldId: string;
  primitive: string;
  control?: string;
  options?: readonly ProbeOption[];
  optionSource?: { kind: 'host'; sourceId: string };
}

function document(field: ProbeField): string {
  const messages = Object.fromEntries(
    (field.options ?? []).map((option) => [option.labelKey, { en: String(option.code) }]),
  );
  return JSON.stringify({
    schemaId: 's_chooser_domain',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    ...(Object.keys(messages).length === 0 ? {} : { messages }),
  });
}

describe('a chooser with no option domain', () => {
  it.each([
    { primitive: 'string', control: 'select' },
    { primitive: 'string', control: 'radio' },
    { primitive: 'string', control: 'combobox' },
    { primitive: 'integer', control: 'select' },
    { primitive: 'integer', control: 'radio' },
    { primitive: 'integer', control: 'combobox' },
    { primitive: 'boolean', control: 'select' },
    { primitive: 'boolean', control: 'radio' },
  ])('refuses $primitive `$control` naming the field, the control and both members', (shape) => {
    const compiled = compile(document({ fieldId: 'f_pick', ...shape }));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics).toEqual([
      expect.objectContaining({ code: 'INVALID_CONTROL', path: '$.fields[0].control' }),
    ]);
    const detail = compiled.diagnostics[0]?.detail ?? '';
    expect(detail).toContain('`f_pick`');
    expect(detail).toContain(`\`${shape.control}\``);
    expect(detail).toContain('`options`');
    expect(detail).toContain('`optionSource`');
  });

  it('names the two codes a boolean chooser must state', () => {
    const compiled = compile(
      document({ fieldId: 'f_pick', primitive: 'boolean', control: 'radio' }),
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics[0]?.detail).toContain('`"true"` and `"false"`');
  });

  it('keeps a chooser that declares `options`', () => {
    for (const primitive of ['string', 'integer'] as const) {
      const compiled = compile(
        document({
          fieldId: 'f_pick',
          primitive,
          control: 'select',
          options:
            primitive === 'integer'
              ? [{ code: 1, labelKey: 'option.one' }]
              : [{ code: 'a', labelKey: 'option.a' }],
        }),
      );
      expect(compiled.ok, primitive).toBe(true);
    }
    const boolean = compile(
      document({
        fieldId: 'f_pick',
        primitive: 'boolean',
        control: 'select',
        options: [
          { code: 'true', labelKey: 'option.yes' },
          { code: 'false', labelKey: 'option.no' },
        ],
      }),
    );
    expect(boolean.ok).toBe(true);
  });

  it('keeps a chooser whose domain a host source supplies', () => {
    const compiled = compile(
      document({
        fieldId: 'f_pick',
        primitive: 'string',
        control: 'combobox',
        optionSource: { kind: 'host', sourceId: 'categories' },
      }),
    );
    expect(compiled.ok).toBe(true);
  });

  it('keeps a toggle, which chooses nothing from a declared set', () => {
    const checkbox = compile(
      document({ fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' }),
    );
    expect(checkbox.ok).toBe(true);
    const toggle = compile(
      document({ fieldId: 'f_flag', primitive: 'boolean', control: 'switch' }),
    );
    expect(toggle.ok).toBe(true);
  });
});

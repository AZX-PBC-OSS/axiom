// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { FormProvider, renderValueText, useField } from '@azx-pbc/axiom-react';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The render layer hands a record value to React as a child, never as markup.
 *
 * `renderValueText` returns the value's text unchanged, and `<output>{field.value}</output>`
 * is a text node: React escapes `<`, `>` and `&` when it serialises it, so a value that spells
 * an element cannot become one. A host that calls `dangerouslySetInnerHTML`, `innerHTML` or
 * builds an HTML string is outside this layer's guarantee — that is stated in
 * `docs/integration/output-safety.md`.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_output_safety',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_text', primitive: 'string', control: 'text' }],
};

const HOSTILE = '<script>alert("x")</script><img src=x onerror=alert(1)>';

function Value(): ReactElement {
  const field = useField('f_text');
  return <output data-testid="value">{typeof field.value === 'string' ? field.value : ''}</output>;
}

describe('the React render layer', () => {
  it('returns the value text unchanged rather than pre-escaping it', () => {
    expect(renderValueText(HOSTILE)).toBe(HOSTILE);
  });

  it('serialises a value as an escaped text node, never as markup', () => {
    const html = renderToStaticMarkup(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_text: HOSTILE }}
        access={[{ fieldId: 'f_text', access: 'read_write' }]}
      >
        <Value />
      </FormProvider>,
    );
    expect(html).toContain('data-testid="value"');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
  });
});

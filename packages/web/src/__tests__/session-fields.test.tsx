// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';
import { FormProvider } from '@azx-pbc/axiom-react';
import { ErrorSummary, RenderedForm } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * The renderer's `fields` prop is a convenience, not a requirement.
 *
 * The declarations are a fact of the session, so a host mounting over a `FormProvider` or a
 * `PreviewFormProvider` may omit the prop and get the same tree. Both paths are mounted over one
 * schema and compared as painted output: the session's declarations and the host's must produce
 * identical markup, which is what makes omitting them a safe simplification rather than a
 * second, subtly different renderer.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

const FIELDS = [
  { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
  { fieldId: 'f_count', primitive: 'integer', control: 'integer', labelKey: 'l.count' },
] as const;

const DOCUMENT: CompiledSchema = {
  schemaId: 'session_fields',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [...FIELDS],
  rules: [
    {
      ruleId: 'r_note_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      expr: TRUE,
    },
  ],
  layout: [
    { kind: 'field', fieldId: 'f_note', colSpan: 1 },
    { kind: 'field', fieldId: 'f_count', colSpan: 1 },
  ],
};

const TRANSLATE = (key: string): string =>
  key === 'l.note' ? 'Note' : key === 'l.count' ? 'Count' : key;

const ACCESS = [
  { fieldId: 'f_note', access: 'read_write' as const },
  { fieldId: 'f_count', access: 'read_write' as const },
];

function mount(withFields: boolean): ReturnType<typeof render> {
  const declarations = { ...(withFields ? { fields: DOCUMENT.fields } : {}) };
  return render(
    <FormProvider
      compiled={DOCUMENT}
      initialValues={{ f_note: null, f_count: null }}
      access={ACCESS}
      showErrors="always"
      idPrefix="session"
    >
      <ErrorSummary translate={TRANSLATE} {...declarations} />
      <RenderedForm translate={TRANSLATE} {...declarations} />
    </FormProvider>,
  );
}

describe('the renderer over a session', () => {
  it('keeps explicitly supplied declarations authoritative over the session declarations', () => {
    const fields = DOCUMENT.fields.map((field) => ({
      ...field,
      labelKey: `override.${field.fieldId}`,
    }));
    const translate = (key: string): string =>
      key === 'override.f_note' ? 'Custom note' : key === 'override.f_count' ? 'Custom count' : key;
    const { getByRole } = render(
      <FormProvider
        compiled={DOCUMENT}
        initialValues={{ f_note: null, f_count: null }}
        access={ACCESS}
        showErrors="always"
        idPrefix="session"
      >
        <ErrorSummary fields={fields} translate={translate} />
        <RenderedForm fields={fields} translate={translate} />
      </FormProvider>,
    );

    expect(getByRole('textbox', { name: /Custom note/ })).not.toBeNull();
    expect(getByRole('textbox', { name: /Custom count/ })).not.toBeNull();
    expect(getByRole('alert').textContent).toContain('Custom note is required');
  });

  it('paints the same form and summary with the declarations omitted or supplied', () => {
    // One mount at a time: the two forms share an id prefix, and a summary marks the controls its
    // own document names, so overlapping mounts would compare one tree's marks against another's.
    const omitted = mount(false);
    const omittedHtml = omitted.container.innerHTML;
    omitted.unmount();
    const supplied = mount(true);

    // The omission is not a degraded path: the two trees are the same markup, ids included.
    expect(omittedHtml).toBe(supplied.container.innerHTML);
    // Both controls are bound from the session's declarations, and the summary states the
    // requirement the session decided.
    expect(supplied.container.querySelector('input#session-f_note')).not.toBeNull();
    expect(supplied.container.querySelector('input#session-f_count')).not.toBeNull();
    expect(supplied.container.textContent).toContain('Note is required');
  });
});

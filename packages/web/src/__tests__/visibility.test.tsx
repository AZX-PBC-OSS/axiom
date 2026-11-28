// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { ErrorSummary, RenderedForm } from '@azx-pbc/axiom-web';

/**
 * The reference adapter paints what the session's reveal policy paints.
 *
 * A requirement the user has not reached is a waiting question, not a failure: the summary says
 * how many are unanswered and the control stays silent. Leaving the field for the first time is
 * the visit that turns the same fact into the admitted sentence.
 */

afterEach(cleanup);

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const DOCUMENT: CompiledSchema = {
  schemaId: 'shared_error_visibility',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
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
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
    },
  ],
  messages: {
    'l.section': { en: message('Details') },
    'l.note': { en: message('Note') },
  },
};

const ACCESS = [{ fieldId: 'f_note', access: 'read_write' as const }];

function FieldProbe(): ReactElement {
  const field = useField('f_note');
  return (
    <button type="button" onClick={() => field.onBlur()}>
      visit
    </button>
  );
}

const translate = (key: string): string => (key === 'l.note' ? 'Note' : key);

function mount(): void {
  render(
    <FormProvider
      compiled={DOCUMENT}
      initialValues={{}}
      access={ACCESS}
      idPrefix="visibility"
      showErrors="touched"
    >
      <ErrorSummary fields={DOCUMENT.fields} translate={translate} />
      <RenderedForm fields={DOCUMENT.fields} translate={translate} />
      <FieldProbe />
    </FormProvider>,
  );
}

describe('the reference host and an unanswered requirement', () => {
  it('announces a waiting question, then the failure once the field is visited', () => {
    mount();

    // Untouched: no failure sentence anywhere, and the summary states a question waiting.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Note still needs an answer.');
    expect(screen.queryByText('Note is required')).toBeNull();

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'visit' }));
    });

    const summary = screen.getByRole('alert');
    expect(summary.textContent).toContain('Note is required');
    expect(screen.queryByRole('status')).toBeNull();
    // The control paints the same sentence beside itself.
    expect(screen.getAllByText('Note is required')).toHaveLength(2);
  });
});

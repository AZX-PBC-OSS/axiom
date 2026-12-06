// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { ErrorSummary, RenderedForm } from '@azx-pbc/axiom-web';
import { message } from './compiled-message.js';

/**
 * The choice chrome and the quiet failure weight.
 *
 * A checkbox renders beside its label rather than under a second one, a switch keeps the switch
 * role, a radio lives in its group, and an inline failure is one line of text with no icon. The
 * measured sizes and the failure ink are the sheet's, proved against a real cascade in
 * `examples/web/e2e/theme-contract.spec.ts`; this case owns the structure the adapter emits.
 */

afterEach(cleanup);

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

const FIELDS = [
  { fieldId: 'f_agree', primitive: 'boolean', control: 'checkbox', labelKey: 'l.agree' },
  { fieldId: 'f_notify', primitive: 'boolean', control: 'switch', labelKey: 'l.notify' },
  { fieldId: 'f_pick', primitive: 'boolean', control: 'radio', labelKey: 'l.pick' },
  {
    fieldId: 'f_channels',
    primitive: 'array',
    control: 'multiselect',
    rowKey: { mode: 'assigned' as const },
    items: { primitive: 'string' as const },
    labelKey: 'l.channels',
    options: [
      { code: 'email', labelKey: 'l.email' },
      { code: 'phone', labelKey: 'l.phone' },
      { code: 'sms', labelKey: 'l.sms' },
    ],
  },
  {
    fieldId: 'f_note',
    primitive: 'string',
    control: 'text',
    labelKey: 'l.note',
  },
] as const;

const DOCUMENT: CompiledSchema = {
  schemaId: 'shared_choice_chrome',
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
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: FIELDS.map((field) => ({
        kind: 'field' as const,
        fieldId: field.fieldId,
        colSpan: 1,
      })),
    },
  ],
  messages: {
    'l.section': { en: message('Choices') },
    'l.agree': { en: message('I agree') },
    'l.notify': { en: message('Notify me') },
    'l.pick': { en: message('Pick one') },
    'l.channels': { en: message('Channels') },
    'l.email': { en: message('Email') },
    'l.phone': { en: message('Phone') },
    'l.sms': { en: message('SMS') },
    'l.note': { en: message('Note') },
  },
};

const ACCESS = [
  { fieldId: 'f_agree', access: 'read_write' as const },
  { fieldId: 'f_notify', access: 'read_write' as const },
  { fieldId: 'f_pick', access: 'read_write' as const },
  { fieldId: 'f_channels', access: 'read_write' as const },
  { fieldId: 'f_note', access: 'read_write' as const },
];

const TRANSLATE = (key: string): string =>
  ({
    'l.agree': 'I agree',
    'l.notify': 'Notify me',
    'l.pick': 'Pick one',
    'l.channels': 'Channels',
    'l.email': 'Email',
    'l.phone': 'Phone',
    'l.sms': 'SMS',
    'l.note': 'Note',
    'l.section': 'Choices',
  })[key] ?? key;

function Visit(): ReactElement {
  const field = useField('f_note');
  return (
    <button type="button" onClick={() => field.onBlur()}>
      visit
    </button>
  );
}

function mount(): void {
  render(
    <FormProvider
      compiled={DOCUMENT}
      initialValues={{}}
      access={ACCESS}
      idPrefix="chrome"
      idFactory={seededIdFactory('chrome')}
      showErrors="touched"
    >
      <ErrorSummary fields={DOCUMENT.fields} translate={TRANSLATE} />
      <RenderedForm fields={DOCUMENT.fields} translate={TRANSLATE} />
      <Visit />
    </FormProvider>,
  );
}

describe('the choice chrome', () => {
  it('renders a mark beside its label, a switch, a radio group and a checkbox group', () => {
    mount();
    const checkbox = document.querySelector<HTMLInputElement>(
      '[data-binding="f_agree"] input.ax-control--checkbox',
    );
    if (checkbox === null) throw new Error('the standalone checkbox did not render');
    const choice = checkbox.closest('.ax-choice');
    expect(choice).not.toBeNull();
    expect(choice?.textContent).toBe('I agree');
    // The label sits beside the mark, not above it as a separate `.ax-label`.
    expect(document.querySelector('[data-binding="f_agree"] .ax-label')).toBeNull();

    const toggle = document.querySelector<HTMLInputElement>(
      '[data-binding="f_notify"] input.ax-control--switch',
    );
    if (toggle === null) throw new Error('the switch did not render');
    expect(toggle.getAttribute('role')).toBe('switch');

    const radios = document.querySelectorAll<HTMLInputElement>(
      '[data-binding="f_pick"] fieldset.ax-radio-group input.ax-control--radio',
    );
    expect(radios).toHaveLength(2);
    expect(radios[0]?.closest('.ax-choice')?.textContent).toBe('Yes');
    expect(radios[1]?.closest('.ax-choice')?.textContent).toBe('No');

    const boxes = document.querySelectorAll(
      '[data-binding="f_channels"] fieldset.ax-checklist .ax-check input[type="checkbox"]',
    );
    expect(boxes).toHaveLength(3);
  });
});

describe('the failure weight', () => {
  it('paints one small line and a quiet summary, with no icon and no fill', () => {
    mount();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'visit' }));
    });

    const inline = document.querySelector('[data-binding="f_note"] .ax-error');
    expect(inline?.textContent).toBe('Note is required');
    expect(inline?.querySelector('svg, [role="img"]')).toBeNull();

    const summary = screen.getByRole('alert');
    expect(summary.className).toBe('ax-summary');
    expect(summary.querySelector('.ax-summary-title')?.textContent).toBe('Check these answers');
    expect(summary.textContent).toContain('Note is required');
  });
});

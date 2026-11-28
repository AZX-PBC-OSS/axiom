// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * Adding a row is one act: the row arrives, focus moves into it, and the count is announced.
 *
 * A button that appends a row below the fold while leaving focus on itself makes the reader
 * hunt for what changed; the polite region is where the change is stated for a screen reader.
 */

afterEach(cleanup);

const message = (text: string): CompiledMessage => ({
  source: text,
  nodes: [{ kind: 'content', value: text }],
  locale: 'en',
});

const DOC: CompiledSchema = {
  schemaId: 'shared_add_row',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'assigned' as const },
      labelKey: 'l.lines',
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'l.code' },
        { fieldId: 'f_amount', primitive: 'integer', control: 'integer', labelKey: 'l.amount' },
      ],
    },
  ],
  rules: [],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field' as const, fieldId: 'f_lines', colSpan: 1 }],
    },
  ],
  messages: {
    'l.section': { en: message('Lines') },
    'l.lines': { en: message('Lines') },
    'l.code': { en: message('Code') },
    'l.amount': { en: message('Amount') },
  },
};

const ACCESS = [
  { fieldId: 'f_lines', access: 'read_write' as const },
  { fieldId: 'f_code', access: 'read_write' as const },
  { fieldId: 'f_amount', access: 'read_write' as const },
];
const TRANSLATE = (key: string): string =>
  ({ 'l.section': 'Lines', 'l.lines': 'Lines', 'l.code': 'Code', 'l.amount': 'Amount' })[key] ??
  key;

function mount(
  rows: readonly Readonly<Record<string, WireValue>>[] = [{ f_code: 'A', f_amount: 1 }],
): void {
  render(
    <FormProvider
      compiled={DOC}
      initialValues={{ f_lines: rows }}
      access={ACCESS}
      idPrefix="rows"
      idFactory={seededIdFactory('rows')}
      showErrors="touched"
    >
      <RenderedForm fields={DOC.fields} translate={TRANSLATE} />
    </FormProvider>,
  );
}

describe('Add row', () => {
  it('moves focus into the new row and announces its position', () => {
    mount();
    const add = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Add row',
    );
    if (!(add instanceof HTMLButtonElement)) throw new Error('no Add row button');
    fireEvent.click(add);

    const rows = [...document.querySelectorAll<HTMLElement>('[data-records] [data-row]')];
    expect(rows).toHaveLength(2);
    const lastInput = rows[1]?.querySelector<HTMLInputElement>('[data-binding="f_code"] input');
    expect(lastInput).not.toBeNull();
    expect(document.activeElement).toBe(lastInput);
    expect(document.querySelector('[data-rows-status]')?.textContent).toBe(
      'Row 2 added. The list now has 2 rows.',
    );
  });

  it('keeps focus in the row being edited when a different row is removed', () => {
    mount([
      { f_code: 'A', f_amount: 1 },
      { f_code: 'B', f_amount: 2 },
    ]);
    const rows = [...document.querySelectorAll<HTMLElement>('[data-records] [data-row]')];
    const edited = rows[1]?.querySelector<HTMLInputElement>('[data-binding="f_code"] input');
    if (!(edited instanceof HTMLInputElement)) throw new Error('no second-row code input');
    edited.focus();
    expect(document.activeElement).toBe(edited);

    const firstRemove = [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.startsWith('Remove row'),
    );
    if (!(firstRemove instanceof HTMLButtonElement)) throw new Error('no first row remove button');
    fireEvent.click(firstRemove);

    const after = [...document.querySelectorAll<HTMLElement>('[data-records] [data-row]')];
    expect(after).toHaveLength(1);
    const surviving = after[0]?.querySelector<HTMLInputElement>('[data-binding="f_code"] input');
    expect(document.activeElement).toBe(surviving);
    expect(surviving?.value).toBe('B');
  });

  it('moves focus back to Add row after removing the only row', () => {
    mount();
    const remove = [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.startsWith('Remove row'),
    );
    if (!(remove instanceof HTMLButtonElement)) throw new Error('no Remove row button');
    fireEvent.click(remove);
    const add = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Add row',
    );
    expect(document.activeElement).toBe(add);
    expect(document.querySelector('[data-rows-status]')?.textContent).toBe(
      'Row removed. No rows remain.',
    );
  });
});

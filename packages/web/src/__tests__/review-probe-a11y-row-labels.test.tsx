// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import { RenderedForm } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * Probe: a row's control is named by a label that points at that control, and only it.
 *
 * The row list is the one place the adapter derives an element id per row. A `for` that survives
 * a second row but names the first row's input is invisible to a query that only asks for "a
 * label", and to axe: the relation resolves, it resolves to the wrong control. Both lanes prove
 * the removed and appended row's focus identity; neither asserts its label relation.
 */

const message = (text: string): CompiledMessage => ({
  source: text,
  nodes: [{ kind: 'content', value: text }],
  locale: 'en',
});

const FIELDS = [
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
] as const;

const DOC: CompiledSchema = {
  schemaId: 'shared_row_labels',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [...FIELDS],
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

function mount(rows: readonly Readonly<Record<string, WireValue>>[]): void {
  render(
    <FormProvider
      compiled={DOC}
      initialValues={{ f_lines: rows }}
      access={ACCESS}
      idPrefix="labels"
      idFactory={seededIdFactory('labels')}
      showErrors="touched"
    >
      <RenderedForm fields={DOC.fields} translate={TRANSLATE} />
    </FormProvider>,
  );
}

/** Every labelled row control, with the row it sits in and the row its label names. */
function labelRelations(): readonly {
  readonly input: HTMLInputElement;
  readonly namedBy: number;
  readonly labelRow: Element | null;
  readonly ownRow: Element | null;
}[] {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-records] [data-row]')];
  const found: {
    input: HTMLInputElement;
    namedBy: number;
    labelRow: Element | null;
    ownRow: Element | null;
  }[] = [];
  for (const row of rows) {
    for (const input of row.querySelectorAll<HTMLInputElement>('input')) {
      const labels = document.querySelectorAll(`label[for="${input.id}"]`);
      found.push({
        input,
        namedBy: labels.length,
        labelRow: labels[0]?.closest('[data-row]') ?? null,
        ownRow: input.closest('[data-row]'),
      });
    }
  }
  return found;
}

describe('a row control’s label', () => {
  it('names its own row’s control, once, for every painted row', () => {
    mount([{ f_code: 'A', f_amount: 1 }]);
    const add = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Add row',
    );
    if (!(add instanceof HTMLButtonElement)) throw new Error('no Add row button');
    fireEvent.click(add);

    const relations = labelRelations();
    expect(relations.length).toBe(4);
    for (const relation of relations) {
      expect(relation.input.id).not.toBe('');
      expect(
        relation.namedBy,
        `${relation.input.id} is named ${String(relation.namedBy)} times`,
      ).toBe(1);
      expect(relation.labelRow, `${relation.input.id} is named from another row`).toBe(
        relation.ownRow,
      );
    }
    const ids = relations.map((relation) => relation.input.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

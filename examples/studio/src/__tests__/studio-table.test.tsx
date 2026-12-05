// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useReducer, useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAuthoringStore } from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringDocument, AuthoringStore } from '@azx-pbc/axiom-builder';
import { readDocument } from '@azx-pbc/axiom-builder';
import { App } from '../App.js';
import { documentNames, studioCopy } from '../copy.js';
import { newColumn } from '../editor/table-columns.js';
import { replaceSourceEditorText, sourceEditorText } from './support/source-editor.js';
import { Rail } from '../editor/Rail.js';
import type { CommandOutcome } from '../studio/authoring.js';
import { addTableFor, fieldTypeLabel } from '../editor/commands.js';
import { StudioPreview } from '../preview-pane.js';
import { previewDraft } from '../studio/preview.js';
import { timeWindowBooking } from '../fixtures/time-window-booking.js';

/**
 * A table of rows: the tray's command, the rail's column editor and the preview's rows.
 *
 * The command case states the declaration the sheet's columns become; the rail case proves the
 * four edits the builder offers afterwards (add, rename, remove, and the store's refusal when a
 * rule still reads the column); the preview case proves a real repeating record with a computed
 * total, which is the capability the sheet exists to unlock.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

const FIELD_TYPES = studioCopy('en').editor.canvas.fieldTypes;

/** The authored table, as the sheet states it. */
const COLUMNS = [
  { id: 'column_1', name: 'Description', type: 'text' as const },
  { id: 'column_2', name: 'Amount', type: 'money' as const },
];

/** A document with the table the sheet adds, before any rule names it. */
function authored(document: AuthoringDocument): AuthoringDocument {
  const added = addTableFor(document, 'Charge lines', COLUMNS, undefined);
  const store = createAuthoringStore(document);
  for (const command of added.commands) {
    const outcome = store.dispatch(command);
    if (!outcome.ok) throw new Error(outcome.refusal.detail);
  }
  return store.getState().document;
}

describe('the table of rows command', () => {
  it('declares one array with a column per sheet row and an assigned row key', () => {
    const document = authored(timeWindowBooking);
    const table = document.fields.find((field) => field.fieldId === 'f_charge_lines');
    expect(table).toMatchObject({
      primitive: 'array',
      rowKey: { mode: 'assigned' },
    });
    expect(table?.fields?.map((member) => member.fieldId)).toEqual(['f_description', 'f_amount']);
    expect(table?.fields?.map((member) => member.primitive)).toEqual(['string', 'money']);
    expect(table === undefined ? '' : fieldTypeLabel(table, FIELD_TYPES)).toBe('Table · 2 columns');
  });

  it('mints a distinct id when two columns share a name', () => {
    const document = authored(timeWindowBooking);
    const store = createAuthoringStore(document);
    const added = addTableFor(document, 'Duplicate names', [
      { id: 'column_1', name: 'Amount', type: 'money' },
      { id: 'column_2', name: 'Amount', type: 'number' },
    ]);
    for (const command of added.commands) {
      const outcome = store.dispatch(command);
      if (!outcome.ok) throw new Error(outcome.refusal.detail);
    }
    const table = store
      .getState()
      .document.fields.find((field) => field.fieldId === 'f_duplicate_names');
    const ids = table?.fields?.map((member) => member.fieldId) ?? [];
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(2);
  });
});

/** A rail over one real store, so every command the editor dispatches is judged by the store. */
function RailHarness(props: {
  readonly store: AuthoringStore;
  readonly fieldId: string;
}): ReactElement {
  const [, bump] = useReducer((count: number) => count + 1, 0);
  const [outcome, setOutcome] = useState<string>('none');
  const command = (intent: AuthoringCommand): CommandOutcome => {
    const result = props.store.dispatch(intent);
    setOutcome(result.ok ? 'ok' : result.refusal.detail);
    bump();
    return result.ok ? { accepted: true } : { accepted: false };
  };
  return (
    <>
      <Rail
        document={props.store.getState().document}
        locale="en"
        selection={{ kind: 'field', fieldId: props.fieldId }}
        onSelect={() => undefined}
        onChange={() => undefined}
        onCommand={command}
        onOpenChecks={() => undefined}
      />
      <output data-testid="outcome">{outcome}</output>
    </>
  );
}

/** A store holding the authored table and a check that reads its amount column. */
function storeWithCheckedTable(): AuthoringStore {
  const store = createAuthoringStore(authored(timeWindowBooking));
  const outcome = store.dispatch({
    kind: 'addRule',
    rule: {
      ruleId: 'r_amounts_unique',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_charge_lines',
      evaluateOn: 'client',
      severity: 'block',
      message: 'Every row needs a different amount.',
      expression: { mode: 'advanced', source: 'is_unique(f_charge_lines, f_amount)' },
    },
  });
  if (!outcome.ok) throw new Error(outcome.refusal.detail);
  return store;
}

describe('the rail column editor', () => {
  it('adds, renames and removes a column the rules do not read', () => {
    const store = createAuthoringStore(authored(timeWindowBooking));
    render(<RailHarness store={store} fieldId="f_charge_lines" />);

    expect(screen.getByText(/2 columns; one row holds one value for each\./u)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Add column' }));
    expect(columnCount(store)).toBe(3);

    const name = screen.getByLabelText('Column 3 name');
    fireEvent.change(name, { target: { value: 'Notes' } });
    fireEvent.blur(name);
    expect(screen.getByLabelText('Column 3 name')).toHaveProperty('value', 'Notes');

    fireEvent.click(screen.getByRole('button', { name: 'Remove column 3' }));
    expect(columnCount(store)).toBe(2);
  });

  it('refuses to remove a column a check still reads', () => {
    const store = storeWithCheckedTable();
    render(<RailHarness store={store} fieldId="f_charge_lines" />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove column 2' }));

    const outcome = screen.getByTestId('outcome');
    expect(outcome.textContent).toContain('f_amount');
    expect(outcome.textContent).toMatch(/reads|names/u);
    expect(columnCount(store)).toBe(2);
  });
});

/** How many columns the authored table currently holds. */
function columnCount(store: AuthoringStore): number {
  return (
    store.getState().document.fields.find((field) => field.fieldId === 'f_charge_lines')?.fields
      ?.length ?? 0
  );
}

/** A table and a total, the shape the studio preview must paint. */
const PREVIEW_DOCUMENT = {
  schemaId: 'studio_table_preview',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'assigned' as const },
      labelKey: 'field.lines',
      fields: [
        { fieldId: 'f_item', primitive: 'string', control: 'text', labelKey: 'field.item' },
        {
          fieldId: 'f_amount',
          primitive: 'money',
          control: 'money',
          currency: 'AUD',
          scale: 2,
          labelKey: 'field.amount',
        },
        {
          fieldId: 'f_line_total',
          primitive: 'money',
          control: 'money',
          currency: 'AUD',
          scale: 2,
          labelKey: 'field.line_total',
        },
      ],
    },
    {
      fieldId: 'f_total',
      primitive: 'money',
      control: 'money',
      currency: 'AUD',
      scale: 2,
      labelKey: 'field.total',
    },
  ],
  rules: [
    {
      ruleId: 'r_line_total',
      kind: 'compute',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_total',
      evaluateOn: 'client',
      expr: 'money_from_minor(money_minor($it.f_amount), "AUD", 2, "half_up")',
    },
    {
      ruleId: 'r_total',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_total',
      evaluateOn: 'client',
      expr: 'sum(r in f_lines: r.f_line_total)',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.lines',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_lines', colSpan: 1 },
        { kind: 'field', fieldId: 'f_total', colSpan: 1 },
      ],
    },
  ],
  messages: {
    'field.lines': { en: 'Lines' },
    'field.item': { en: 'Item' },
    'field.amount': { en: 'Amount' },
    'field.line_total': { en: 'Line total' },
    'field.total': { en: 'Total' },
    'layout.lines': { en: 'Lines' },
  },
} satisfies AuthoringDocument;

function mountPreview(): HTMLElement {
  const draft = previewDraft(PREVIEW_DOCUMENT, { locale: 'en' });
  if (!draft.artifact.ok) {
    throw new Error(
      `the table preview fixture did not build: ${JSON.stringify(draft.artifact.diagnostics)}`,
    );
  }
  return render(
    <StudioPreview
      draft={draft}
      document={PREVIEW_DOCUMENT}
      initialValues={{}}
      locale="en"
      onValueChange={() => undefined}
    />,
  ).container;
}

describe('the preview of a table of rows', () => {
  it('paints real rows and moves the computed total as amounts are entered', async () => {
    const container = mountPreview();
    const records = container.querySelector('[data-records="f_lines"]');
    expect(records).not.toBeNull();
    expect(records?.querySelectorAll('[data-row]')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    await waitFor(() => expect(records?.querySelectorAll('[data-row]')).toHaveLength(1));
    const first = records?.querySelector('[data-row]');
    expect(first).not.toBeNull();
    const firstAmount = within(first as HTMLElement).getByLabelText('Amount');
    fireEvent.change(firstAmount, { target: { value: '10' } });

    // The row's computed column is a real cell: the item-scoped writer fills it from the amount.
    const lineTotal = within(first as HTMLElement).getByLabelText('Line total');
    await waitFor(() => expect(lineTotal).toHaveProperty('value', '10.00'));

    const total = container.querySelector<HTMLInputElement>(
      '[data-preview-binding="f_total"] input',
    );
    expect(total).not.toBeNull();
    await waitFor(() => expect(total).toHaveProperty('value', '10.00'));

    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    await waitFor(() => expect(records?.querySelectorAll('[data-row]')).toHaveLength(2));
    const second = records?.querySelectorAll('[data-row]')[1];
    fireEvent.change(within(second as HTMLElement).getByLabelText('Amount'), {
      target: { value: '5' },
    });
    await waitFor(() => expect(total).toHaveProperty('value', '15.00'));

    fireEvent.click(within(second as HTMLElement).getByRole('button', { name: /^Remove row/u }));
    await waitFor(() => expect(records?.querySelectorAll('[data-row]')).toHaveLength(1));
    await waitFor(() => expect(total).toHaveProperty('value', '10.00'));
  });
});

describe('the table sheet in a translated page', () => {
  it('names a new column in the document’s own language', () => {
    // The column's default name becomes its label text, and the store files a minted label under
    // the document's default language: a Spanish page over an English document states "Column 1".
    expect(newColumn(1, documentNames({ defaultLocale: 'es' })).name).toBe('Columna 1');
    expect(newColumn(2, documentNames({ defaultLocale: 'pt' })).name).toBe('Coluna 2');
    expect(newColumn(2, documentNames({ defaultLocale: 'fr' })).name).toBe('Colonne 2');
    expect(newColumn(1, documentNames({ defaultLocale: 'en' })).name).toBe('Column 1');
  });

  it('uses the new document language after a source edit changes the default locale', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }), { button: 0 });
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText('es'));
    const copy = studioCopy('es');

    // Source replacement does not remount the force-mounted Questions tab. The closed sheet must
    // not keep the English defaults it captured when that tab first rendered.
    fireEvent.mouseDown(screen.getByRole('tab', { name: copy.section.source }), { button: 0 });
    await replaceSourceEditorText(
      sourceEditorText().replace('"defaultLocale": "en"', '"defaultLocale": "es"'),
    );
    fireEvent.click(screen.getByRole('button', { name: copy.source.apply }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: copy.section.fields }), { button: 0 });
    fireEvent.click(screen.getByRole('button', { name: copy.tray.items.table.label }));

    const sheet = document.querySelector('[data-table-sheet]');
    expect(sheet).not.toBeNull();
    const scope = within(sheet as HTMLElement);
    const generated = documentNames({ defaultLocale: 'es' });
    expect(scope.getByLabelText(copy.editor.table.name)).toHaveProperty('value', generated.table);
    expect(scope.getByLabelText(copy.editor.table.columnName(1))).toHaveProperty(
      'value',
      generated.column(1),
    );
  });

  it('states its chrome in Spanish and writes an English table into the English document', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }), { button: 0 });
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText('es'));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preguntas' }), { button: 0 });

    const copy = studioCopy('es');
    const words = copy.editor.table;
    // The tile whose sheet this is reads Spanish; the names the sheet starts the document with
    // are the document's English ones.
    expect(screen.getByRole('button', { name: copy.tray.items.table.label })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: copy.tray.items.table.label }));

    const sheet = document.querySelector('[data-table-sheet]');
    expect(sheet).not.toBeNull();
    const scope = within(sheet as HTMLElement);
    expect(scope.getByText(words.legend)).toBeDefined();
    expect(scope.getByText(words.hint)).toBeDefined();
    expect(scope.getByLabelText(words.name)).toHaveProperty('value', 'Table of rows');
    expect(scope.getByLabelText(words.columnName(1))).toHaveProperty('value', 'Column 1');
    const types = [...(scope.getByLabelText(words.columnType(1)) as HTMLSelectElement).options].map(
      (option) => option.textContent,
    );
    expect(types).toEqual(['Texto', 'Número', 'Dinero', 'Fecha', 'Sí / No']);
    expect(scope.getByRole('button', { name: words.add })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: words.confirm }));

    const written = readDocument(JSON.parse(sourceEditorText()));
    if (!written.ok) throw new Error(`the draft is not readable: ${written.refusal.code}`);
    const table = written.document.fields.at(-1);
    expect(table?.fields).toHaveLength(1);
    const tableLabel = written.document.messages[table?.labelKey ?? ''];
    const columnLabel = written.document.messages[table?.fields?.[0]?.labelKey ?? ''];
    expect(tableLabel).toEqual({ en: 'Table of rows' });
    expect(columnLabel).toEqual({ en: 'Column 1' });
  });
});

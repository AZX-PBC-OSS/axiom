// @vitest-environment jsdom
import {
  FormProvider,
  renderLayout,
  seededIdFactory,
  useForm,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  WireRecord,
} from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Control, ErrorSummary, FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { ControlComponentProps } from '@azx-pbc/axiom-web';

/**
 * What the page says about each access state, read from the DOM a reader meets.
 *
 * The matrix is the one `docs/integration/host-a-form.md` states: a masked value is static, a
 * redacted `read_only` value keeps an ordinary control but states the handoff, a stored `write_only`
 * value the runtime reports fillable is an empty blind-write control the reader may replace (and one
 * it reports unfillable stays static), an empty `write_only` value is the control's to fill, a
 * session-written one reads back without a required mark, and a hidden field renders nothing. None
 * of the settled arms carries a required mark, because a requirement the page cannot settle is not
 * one it announces. The runtime answers; this adapter must not invent a second reading.
 */

afterEach(cleanup);

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_masked', primitive: 'string', control: 'text', labelKey: 'l.masked' },
  { fieldId: 'f_redacted', primitive: 'string', control: 'text', labelKey: 'l.redacted' },
  { fieldId: 'f_stored', primitive: 'string', control: 'textarea', labelKey: 'l.stored' },
  { fieldId: 'f_blocked', primitive: 'string', control: 'textarea', labelKey: 'l.blocked' },
  { fieldId: 'f_session', primitive: 'string', control: 'textarea', labelKey: 'l.session' },
  { fieldId: 'f_empty', primitive: 'string', control: 'textarea', labelKey: 'l.empty' },
  { fieldId: 'f_null', primitive: 'string', control: 'textarea', labelKey: 'l.null' },
  { fieldId: 'f_hidden', primitive: 'string', control: 'text', labelKey: 'l.hidden' },
];

const RULES: readonly CompiledRule[] = [
  ...FIELDS.filter((field) => field.fieldId !== 'f_blocked').map(
    (field): CompiledRule => ({
      ruleId: `r_${field.fieldId}_required`,
      kind: 'required',
      scope: 'field',
      fieldId: field.fieldId,
      evaluateOn: 'client',
      expr: TRUE,
      messageKey: `m.${field.fieldId}`,
    }),
  ),
  // A stored `write_only` value the session may not replace: the enabled rule fails, so the
  // runtime reports the binding unfillable and the control stays static.
  {
    ruleId: 'r_f_blocked_enabled',
    kind: 'enabled',
    scope: 'field',
    fieldId: 'f_blocked',
    evaluateOn: 'client',
    expr: FALSE,
  },
];

const SCHEMA: CompiledSchema = {
  schemaId: 's_withheld_controls',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [...FIELDS],
  rules: [...RULES],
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
    'l.section': {
      en: { source: 'Handover', nodes: [{ kind: 'content', value: 'Handover' }], locale: 'en' },
    },
  },
};

function mount(): HTMLElement {
  const { container } = render(
    <FormCopyContext.Provider value={formCopy('en')}>
      <FormProvider
        compiled={SCHEMA}
        initialValues={{
          f_masked: 'masked-value',
          f_redacted: 'redacted-value',
          f_stored: 'stored secret',
          f_blocked: 'blocked secret',
          f_session: 'written here',
          f_null: null,
          f_hidden: 'hidden-value',
        }}
        access={[
          { fieldId: 'f_masked', access: 'masked' },
          { fieldId: 'f_redacted', access: 'read_only' },
          { fieldId: 'f_stored', access: 'write_only' },
          { fieldId: 'f_blocked', access: 'write_only' },
          { fieldId: 'f_session', access: 'write_only' },
          { fieldId: 'f_empty', access: 'write_only' },
          { fieldId: 'f_null', access: 'write_only' },
          { fieldId: 'f_hidden', access: 'hidden' },
        ]}
        redacted={[
          { fieldId: 'f_redacted' },
          { fieldId: 'f_masked' },
          { fieldId: 'f_stored' },
          { fieldId: 'f_blocked' },
        ]}
        sessionWrites={[{ fieldId: 'f_session' }]}
        maskedDisplay={{ f_masked: '••••' }}
        idPrefix="withheld"
        idFactory={seededIdFactory('withheld')}
        showErrors="always"
      >
        <RenderedForm fields={SCHEMA.fields} translate={(key) => key} />
      </FormProvider>
    </FormCopyContext.Provider>,
  );
  return container;
}

function fieldOf(container: HTMLElement, fieldId: string): HTMLElement {
  const field = container.querySelector<HTMLElement>(`[data-binding="${fieldId}"]`);
  if (field === null) throw new Error(`no control for ${fieldId}`);
  return field;
}

describe('the withheld access states the page paints', () => {
  it('paints a masked value as the host stand-in, states the handoff and marks nothing', () => {
    const masked = fieldOf(mount(), 'f_masked');
    expect(masked.hasAttribute('data-required')).toBe(false);
    expect(masked.getAttribute('data-deferred')).toBe('f_masked');
    expect(masked.querySelector('input')).toBeNull();
    expect(masked.querySelector('output')?.textContent).toContain('••••');
    expect(masked.querySelector('[data-withheld]')?.textContent?.trim()).toBe(
      'The server did not send this value.',
    );
    // The sentence beside it is the answer, not a placeholder in a box the reader could type in.
    expect(masked.querySelector('[data-deferred-note]')?.textContent).toContain(
      'The server did not send this value.',
    );
  });

  it('paints a redacted read-only value as an ordinary control, with no required mark', () => {
    const redacted = fieldOf(mount(), 'f_redacted');
    expect(redacted.hasAttribute('data-required')).toBe(false);
    expect(redacted.getAttribute('data-deferred')).toBe('f_redacted');
    const input = redacted.querySelector('input');
    if (input === null) throw new Error('the redacted control painted no input');
    expect(input.readOnly).toBe(true);
    expect(input.getAttribute('aria-required')).toBe('false');
    expect(redacted.querySelector('[data-deferred-note]')?.textContent).toContain(
      'The server did not send this value.',
    );
  });

  it('offers a blind write for a stored write-only value the access answer permits', () => {
    const stored = fieldOf(mount(), 'f_stored');
    expect(stored.hasAttribute('data-required')).toBe(false);
    expect(stored.getAttribute('data-deferred')).toBe('f_stored');
    expect(stored.hasAttribute('data-readonly')).toBe(false);
    // The stored value is never shown: the control starts empty and asks for a replacement the
    // server settles, so a blind write reveals nothing about what it replaces.
    expect(stored.textContent).not.toContain('stored secret');
    const textarea = stored.querySelector('textarea');
    if (textarea === null) throw new Error('the stored write-only control painted no textarea');
    expect(textarea.value).toBe('');
    expect(textarea.readOnly).toBe(false);
    expect(textarea.disabled).toBe(false);
    expect(textarea.getAttribute('aria-required')).toBe('false');
    const deferral = stored.querySelector<HTMLElement>('[data-deferred-note]');
    expect(deferral?.textContent).toContain('The server did not send this value.');
    expect(textarea.getAttribute('aria-describedby')?.split(/\s+/u)).toContain(deferral?.id);

    fireEvent.change(textarea, { target: { value: 'replacement typed blind' } });

    // The session's own write is delivered, so the deferral note describes a state that is no
    // longer true and the control shows the value the reader typed.
    expect(stored.querySelector('textarea')).toBe(textarea);
    expect(textarea.value).toBe('replacement typed blind');
    expect(stored.getAttribute('data-deferred')).toBeNull();
    expect(stored.querySelector('[data-deferred-note]')).toBeNull();
    expect(textarea.getAttribute('aria-describedby') ?? '').not.toContain('-deferred');
  });

  it('paints a stored write-only value it may not replace as static text', () => {
    const blocked = fieldOf(mount(), 'f_blocked');
    expect(blocked.hasAttribute('data-required')).toBe(false);
    expect(blocked.getAttribute('data-deferred')).toBe('f_blocked');
    expect(blocked.querySelector('input, textarea')).toBeNull();
    expect(blocked.querySelector('output')).not.toBeNull();
    expect(blocked.querySelector('[data-deferred-note]')?.textContent).toContain(
      'The server did not send this value.',
    );
    expect(blocked.textContent).not.toContain('blocked secret');
  });

  it('reads back a session-written write-only value without marking a settled requirement', () => {
    const session = fieldOf(mount(), 'f_session');
    expect(session.hasAttribute('data-required')).toBe(false);
    expect(session.hasAttribute('data-deferred')).toBe(false);
    const textarea = session.querySelector('textarea');
    if (textarea === null) throw new Error('the session-written control painted no textarea');
    expect(textarea.value).toBe('written here');
    expect(textarea.getAttribute('aria-required')).toBe('false');
    expect(textarea.readOnly).toBe(false);
  });

  it('offers the control an empty write-only value can fill, and marks the requirement', () => {
    const empty = fieldOf(mount(), 'f_empty');
    expect(empty.getAttribute('data-required')).toBe('');
    expect(empty.hasAttribute('data-deferred')).toBe(false);
    expect(empty.querySelector('[data-deferred-note]')).toBeNull();
    const textarea = empty.querySelector('textarea');
    if (textarea === null) throw new Error('the empty write-only control painted no textarea');
    expect(textarea.getAttribute('aria-required')).toBe('true');
    expect(textarea.readOnly).toBe(false);
  });

  it('offers the control an authored null write-only value can fill, and marks the requirement', () => {
    const empty = fieldOf(mount(), 'f_null');
    expect(empty.getAttribute('data-required')).toBe('');
    expect(empty.hasAttribute('data-deferred')).toBe(false);
    expect(empty.querySelector('[data-deferred-note]')).toBeNull();
    const textarea = empty.querySelector('textarea');
    if (textarea === null) throw new Error('the null write-only control painted no textarea');
    expect(textarea.getAttribute('aria-required')).toBe('true');
    expect(textarea.readOnly).toBe(false);
  });

  it('renders nothing for a hidden field, not even its label or a sentence', () => {
    const container = mount();
    expect(container.querySelector('[data-binding="f_hidden"]')).toBeNull();
    // The record's value never reaches the page either: no text node carries the withheld value.
    expect(container.textContent).not.toContain('hidden-value');
  });
});

describe('hidden members inside visible records and repeating rows', () => {
  const LABELS: Readonly<Record<string, string>> = {
    'l.section': 'Details',
    'l.toggle': 'Show conditional member',
    'l.record': 'Primary record',
    'l.visible': 'Visible sibling',
    'l.secret': 'Hidden scalar',
    'l.conditional': 'Conditional member',
    'l.nested_record': 'Hidden nested record',
    'l.nested_leaf': 'Nested leaf',
    'l.nested_rows': 'Hidden repeating group',
    'l.nested_row_key': 'Item key',
    'l.nested_row_val': 'Item value',
    'l.rows': 'Entries',
    'l.row_key': 'Row key',
    'l.row_note': 'Row note',
    'l.row_hidden': 'Hidden row column',
    'l.row_conditional': 'Conditional row note',
    'l.subrows': 'Nested row list',
    'l.sub_tag': 'Subitem tag',
  };

  const translate = (key: string): string => LABELS[key] ?? key;

  function recordSchema(): CompiledSchema {
    return {
      schemaId: 's_record_member_visibility',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_toggle', primitive: 'boolean', control: 'checkbox', labelKey: 'l.toggle' },
        {
          fieldId: 'f_record',
          primitive: 'record',
          labelKey: 'l.record',
          fields: [
            { fieldId: 'f_visible', primitive: 'string', control: 'text', labelKey: 'l.visible' },
            { fieldId: 'f_secret', primitive: 'string', control: 'text', labelKey: 'l.secret' },
            {
              fieldId: 'f_conditional',
              primitive: 'string',
              control: 'text',
              labelKey: 'l.conditional',
            },
            {
              fieldId: 'f_nested_record',
              primitive: 'record',
              labelKey: 'l.nested_record',
              fields: [
                {
                  fieldId: 'f_nested_leaf',
                  primitive: 'string',
                  control: 'text',
                  labelKey: 'l.nested_leaf',
                },
              ],
            },
            {
              fieldId: 'f_nested_rows',
              primitive: 'array',
              rowKey: { mode: 'natural', fieldId: 'f_nested_row_key' },
              labelKey: 'l.nested_rows',
              fields: [
                {
                  fieldId: 'f_nested_row_key',
                  primitive: 'string',
                  control: 'text',
                  labelKey: 'l.nested_row_key',
                },
                {
                  fieldId: 'f_nested_row_val',
                  primitive: 'string',
                  control: 'text',
                  labelKey: 'l.nested_row_val',
                },
              ],
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_conditional_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_conditional',
          evaluateOn: 'client',
          expr: { kind: 'path', path: 'f_toggle' },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_toggle', colSpan: 1 },
            { kind: 'field', fieldId: 'f_record', colSpan: 1 },
          ],
        },
      ],
    };
  }

  function rowsSchema(): CompiledSchema {
    return {
      schemaId: 's_rows_member_visibility',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_toggle', primitive: 'boolean', control: 'checkbox', labelKey: 'l.toggle' },
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          labelKey: 'l.rows',
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text', labelKey: 'l.row_key' },
            { fieldId: 'f_row_note', primitive: 'string', control: 'text', labelKey: 'l.row_note' },
            {
              fieldId: 'f_row_hidden',
              primitive: 'string',
              control: 'text',
              labelKey: 'l.row_hidden',
            },
            {
              fieldId: 'f_row_conditional',
              primitive: 'string',
              control: 'text',
              labelKey: 'l.row_conditional',
            },
            {
              fieldId: 'f_subrows',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              labelKey: 'l.subrows',
              fields: [
                {
                  fieldId: 'f_sub_tag',
                  primitive: 'string',
                  control: 'text',
                  labelKey: 'l.sub_tag',
                },
              ],
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_row_conditional_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_row_conditional',
          evaluateOn: 'client',
          expr: { kind: 'path', path: 'f_toggle' },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_toggle', colSpan: 1 },
            { kind: 'field', fieldId: 'f_rows', colSpan: 1 },
          ],
        },
      ],
    };
  }

  function ExportProbe({
    onRead,
  }: {
    readonly onRead: (exported: Readonly<Record<string, unknown>>) => void;
  }): ReactElement {
    const form = useForm();
    return (
      <button type="button" onClick={() => onRead(form.exportSubmission())}>
        Read export
      </button>
    );
  }

  function mountRecordForm(
    access: readonly AccessEntry[],
    values: WireRecord,
    onRead?: (exported: Readonly<Record<string, unknown>>) => void,
  ): HTMLElement {
    const schema = recordSchema();
    const { container } = render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={schema}
          initialValues={values}
          access={access}
          idPrefix="rec-vis"
          idFactory={seededIdFactory('rec-vis')}
        >
          <RenderedForm fields={schema.fields} translate={translate} />
          {onRead === undefined ? null : <ExportProbe onRead={onRead} />}
        </FormProvider>
      </FormCopyContext.Provider>,
    );
    return container;
  }

  it('omits hidden scalar, nested record, and nested repeating members inside a visible record', () => {
    let exported: Readonly<Record<string, unknown>> | undefined;
    const container = mountRecordForm(
      [
        { fieldId: 'f_toggle', access: 'read_write' },
        { fieldId: 'f_record', access: 'read_write' },
        { fieldId: 'f_visible', access: 'read_write' },
        { fieldId: 'f_secret', access: 'hidden' },
        { fieldId: 'f_conditional', access: 'read_write' },
        { fieldId: 'f_nested_record', access: 'hidden' },
        { fieldId: 'f_nested_leaf', access: 'read_write' },
        { fieldId: 'f_nested_rows', access: 'hidden' },
        { fieldId: 'f_nested_row_key', access: 'read_write' },
        { fieldId: 'f_nested_row_val', access: 'read_write' },
      ],
      {
        f_toggle: false,
        f_record: {
          f_visible: 'open-value',
          f_secret: 'SECRET-SCALAR',
          f_nested_record: { f_nested_leaf: 'SECRET-LEAF' },
          f_nested_rows: [{ f_nested_row_key: 'k1', f_nested_row_val: 'SECRET-ROW' }],
        },
      },
      (snapshot) => {
        exported = snapshot;
      },
    );

    expect(screen.queryByLabelText('Hidden scalar')).toBeNull();
    expect(screen.queryByText('Hidden scalar')).toBeNull();
    expect(screen.queryByText('Hidden nested record')).toBeNull();
    expect(screen.queryByLabelText('Nested leaf')).toBeNull();
    expect(screen.queryByText('Hidden repeating group')).toBeNull();
    expect(screen.queryByLabelText('Item value')).toBeNull();
    expect(container.querySelector('[data-record="f_nested_record"]')).toBeNull();
    expect(container.querySelector('[data-records="f_nested_rows"]')).toBeNull();
    expect(within(container).queryByDisplayValue('SECRET-SCALAR')).toBeNull();
    expect(within(container).queryByDisplayValue('SECRET-LEAF')).toBeNull();
    expect(within(container).queryByDisplayValue('SECRET-ROW')).toBeNull();

    const visibleInput = screen.getByRole('textbox', { name: 'Visible sibling' });
    expect(visibleInput).toHaveProperty('disabled', false);
    expect(visibleInput).toHaveProperty('readOnly', false);
    fireEvent.change(visibleInput, { target: { value: 'updated-open' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read export' }));
    expect(exported?.['f_record']).toEqual({ f_visible: 'updated-open' });
  });

  it('omits a conditionally hidden record member until its visible rule flips to PASS', () => {
    mountRecordForm(
      [
        { fieldId: 'f_toggle', access: 'read_write' },
        { fieldId: 'f_record', access: 'read_write' },
        { fieldId: 'f_visible', access: 'read_write' },
        { fieldId: 'f_secret', access: 'read_write' },
        { fieldId: 'f_conditional', access: 'read_write' },
        { fieldId: 'f_nested_record', access: 'read_write' },
        { fieldId: 'f_nested_leaf', access: 'read_write' },
        { fieldId: 'f_nested_rows', access: 'read_write' },
        { fieldId: 'f_nested_row_key', access: 'read_write' },
        { fieldId: 'f_nested_row_val', access: 'read_write' },
      ],
      { f_toggle: false, f_record: { f_visible: 'open' } },
    );

    expect(screen.queryByRole('textbox', { name: 'Conditional member' })).toBeNull();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Show conditional member' }));
    const conditionalInput = screen.getByRole('textbox', { name: 'Conditional member' });
    fireEvent.change(conditionalInput, { target: { value: 'now-visible' } });
    expect(conditionalInput).toHaveProperty('value', 'now-visible');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Show conditional member' }));
    expect(screen.queryByRole('textbox', { name: 'Conditional member' })).toBeNull();
  });

  it('omits field-wide, conditional, and per-row hidden row members while keeping nested list refusal intact', () => {
    const schema = rowsSchema();
    const { container } = render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={schema}
          initialValues={{
            f_toggle: false,
            f_rows: [
              {
                f_row_key: 'r1',
                f_row_note: 'visible-r1',
                f_row_hidden: 'SECRET-COL-1',
                f_row_conditional: 'cond-r1',
              },
              {
                f_row_key: 'r2',
                f_row_note: 'SECRET-ROW-2',
                f_row_hidden: 'SECRET-COL-2',
                f_row_conditional: 'cond-r2',
              },
            ],
          }}
          access={[
            { fieldId: 'f_toggle', access: 'read_write' },
            { fieldId: 'f_rows', access: 'read_write' },
            { fieldId: 'f_row_key', access: 'read_write' },
            { fieldId: 'f_row_note', access: 'read_write' },
            { fieldId: 'f_row_note', rowKey: 'r2', access: 'hidden' },
            { fieldId: 'f_row_hidden', access: 'hidden' },
            { fieldId: 'f_row_conditional', access: 'read_write' },
            { fieldId: 'f_subrows', access: 'read_write' },
            { fieldId: 'f_sub_tag', access: 'read_write' },
          ]}
          idPrefix="rows-vis"
          idFactory={seededIdFactory('rows-vis')}
        >
          <RenderedForm fields={schema.fields} translate={translate} />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    const row1 = container.querySelector<HTMLElement>('[data-row="r1"]');
    const row2 = container.querySelector<HTMLElement>('[data-row="r2"]');
    if (row1 === null || row2 === null) throw new Error('expected both repeating rows to mount');

    expect(screen.queryByLabelText('Hidden row column')).toBeNull();
    expect(screen.queryByLabelText('Conditional row note')).toBeNull();
    expect(within(container).queryByDisplayValue('SECRET-COL-1')).toBeNull();
    expect(within(container).queryByDisplayValue('SECRET-COL-2')).toBeNull();
    expect(within(container).queryByDisplayValue('SECRET-ROW-2')).toBeNull();

    // Row 1 keeps its note interactive; row 2 omits its per-row hidden note.
    const row1Note = within(row1).getByRole('textbox', { name: 'Row note' });
    fireEvent.change(row1Note, { target: { value: 'edited-r1' } });
    expect(row1Note).toHaveProperty('value', 'edited-r1');
    expect(within(row2).queryByRole('textbox', { name: 'Row note' })).toBeNull();
    expect(within(row2).queryByText('Row note')).toBeNull();

    // Nested repeating array inside each row still paints the localized refusal without throwing.
    expect(row1.querySelector('[data-nested-records="f_subrows"]')?.textContent).toBe(
      formCopy('en').nestedListRefused(),
    );
    expect(row2.querySelector('[data-nested-records="f_subrows"]')?.textContent).toBe(
      formCopy('en').nestedListRefused(),
    );

    // Flipping the conditional rule mounts the conditional member in both rows.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show conditional member' }));
    expect(within(row1).getByRole('textbox', { name: 'Conditional row note' })).toHaveProperty(
      'value',
      'cond-r1',
    );
    expect(within(row2).getByRole('textbox', { name: 'Conditional row note' })).toHaveProperty(
      'value',
      'cond-r2',
    );
  });

  it('omits the nested repeating-array refusal when the nested array is hidden by access or a visible rule', () => {
    const base = rowsSchema();
    const conditionalSubrowsSchema: CompiledSchema = {
      ...base,
      schemaId: 's_rows_nested_array_visibility',
      rules: [
        ...(base.rules ?? []),
        {
          ruleId: 'r_subrows_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_subrows',
          evaluateOn: 'client',
          expr: { kind: 'path', path: 'f_toggle' },
        },
      ],
    };
    const values: WireRecord = {
      f_toggle: false,
      f_rows: [
        { f_row_key: 'r1', f_row_note: 'n1' },
        { f_row_key: 'r2', f_row_note: 'n2' },
      ],
    };
    const allWritable: readonly AccessEntry[] = [
      { fieldId: 'f_toggle', access: 'read_write' },
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_row_key', access: 'read_write' },
      { fieldId: 'f_row_note', access: 'read_write' },
      { fieldId: 'f_row_hidden', access: 'read_write' },
      { fieldId: 'f_row_conditional', access: 'read_write' },
      { fieldId: 'f_subrows', access: 'read_write' },
      { fieldId: 'f_sub_tag', access: 'read_write' },
    ];

    // Hidden by access: neither data-nested-records nor the refusal sentence renders.
    const { container: hiddenByAccess, unmount } = render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={base}
          initialValues={{ ...values, f_toggle: true }}
          access={[
            ...allWritable.filter((entry) => entry.fieldId !== 'f_subrows'),
            { fieldId: 'f_subrows', access: 'hidden' },
          ]}
          idPrefix="subrows-access"
          idFactory={seededIdFactory('subrows-access')}
        >
          <RenderedForm fields={base.fields} translate={translate} />
        </FormProvider>
      </FormCopyContext.Provider>,
    );
    expect(hiddenByAccess.querySelector('[data-nested-records="f_subrows"]')).toBeNull();
    expect(hiddenByAccess.textContent).not.toContain(formCopy('en').nestedListRefused());
    unmount();

    // Hidden by failing visible rule: omitted until the rule flips to PASS, then mounts the refusal.
    const { container: conditional } = render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={conditionalSubrowsSchema}
          initialValues={values}
          access={allWritable}
          idPrefix="subrows-rule"
          idFactory={seededIdFactory('subrows-rule')}
        >
          <RenderedForm fields={conditionalSubrowsSchema.fields} translate={translate} />
        </FormProvider>
      </FormCopyContext.Provider>,
    );
    expect(conditional.querySelector('[data-nested-records="f_subrows"]')).toBeNull();
    expect(conditional.textContent).not.toContain(formCopy('en').nestedListRefused());

    fireEvent.click(screen.getByRole('checkbox', { name: 'Show conditional member' }));
    const refusals = conditional.querySelectorAll('[data-nested-records="f_subrows"]');
    expect(refusals).toHaveLength(2);
    for (const refusal of refusals) {
      expect(refusal.textContent).toBe(formCopy('en').nestedListRefused());
    }
  });

  it('mounts nested record and repeating-list containers when their visible rule flips from failing to passing', () => {
    const base = recordSchema();
    const conditionalContainers: CompiledSchema = {
      ...base,
      schemaId: 's_nested_containers_conditional_mount',
      rules: [
        {
          ruleId: 'r_nested_record_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_nested_record',
          evaluateOn: 'client',
          expr: { kind: 'path', path: 'f_toggle' },
        },
        {
          ruleId: 'r_nested_rows_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_nested_rows',
          evaluateOn: 'client',
          expr: { kind: 'path', path: 'f_toggle' },
        },
      ],
    };
    const { container } = render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={conditionalContainers}
          initialValues={{
            f_toggle: false,
            f_record: {
              f_visible: 'open',
              f_nested_record: { f_nested_leaf: 'leaf-value' },
              f_nested_rows: [{ f_nested_row_key: 'k1', f_nested_row_val: 'row-value' }],
            },
          }}
          access={[
            { fieldId: 'f_toggle', access: 'read_write' },
            { fieldId: 'f_record', access: 'read_write' },
            { fieldId: 'f_visible', access: 'read_write' },
            { fieldId: 'f_secret', access: 'read_write' },
            { fieldId: 'f_conditional', access: 'read_write' },
            { fieldId: 'f_nested_record', access: 'read_write' },
            { fieldId: 'f_nested_leaf', access: 'read_write' },
            { fieldId: 'f_nested_rows', access: 'read_write' },
            { fieldId: 'f_nested_row_key', access: 'read_write' },
            { fieldId: 'f_nested_row_val', access: 'read_write' },
          ]}
          idPrefix="nested-flip"
          idFactory={seededIdFactory('nested-flip')}
        >
          <RenderedForm fields={conditionalContainers.fields} translate={translate} />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    expect(container.querySelector('[data-record="f_nested_record"]')).toBeNull();
    expect(container.querySelector('[data-records="f_nested_rows"]')).toBeNull();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Show conditional member' }));

    expect(container.querySelector('[data-record="f_nested_record"]')).not.toBeNull();
    expect(container.querySelector('[data-records="f_nested_rows"]')).not.toBeNull();
    expect(screen.getByRole('textbox', { name: 'Nested leaf' })).toHaveProperty(
      'value',
      'leaf-value',
    );
    expect(screen.getByRole('textbox', { name: 'Item value' })).toHaveProperty(
      'value',
      'row-value',
    );
  });

  it('omits only the per-row hidden nested record inside a repeating row while keeping its sibling visible', () => {
    const nestedRecordInRowSchema: CompiledSchema = {
      schemaId: 's_row_nested_record_per_row_hidden',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          labelKey: 'l.rows',
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text', labelKey: 'l.row_key' },
            {
              fieldId: 'f_nested_record',
              primitive: 'record',
              labelKey: 'l.nested_record',
              fields: [
                {
                  fieldId: 'f_nested_leaf',
                  primitive: 'string',
                  control: 'text',
                  labelKey: 'l.nested_leaf',
                },
              ],
            },
          ],
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_rows', colSpan: 1 }],
    };

    const { container } = render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={nestedRecordInRowSchema}
          initialValues={{
            f_rows: [
              { f_row_key: 'r1', f_nested_record: { f_nested_leaf: 'SECRET-R1' } },
              { f_row_key: 'r2', f_nested_record: { f_nested_leaf: 'open-r2' } },
            ],
          }}
          access={[
            { fieldId: 'f_rows', access: 'read_write' },
            { fieldId: 'f_row_key', access: 'read_write' },
            { fieldId: 'f_nested_record', access: 'read_write' },
            { fieldId: 'f_nested_leaf', access: 'read_write' },
            { fieldId: 'f_nested_record', rowKey: 'r1', access: 'hidden' },
          ]}
          idPrefix="row-rec"
          idFactory={seededIdFactory('row-rec')}
        >
          <RenderedForm fields={nestedRecordInRowSchema.fields} translate={translate} />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    const row1 = container.querySelector<HTMLElement>('[data-row="r1"]');
    const row2 = container.querySelector<HTMLElement>('[data-row="r2"]');
    if (row1 === null || row2 === null) throw new Error('expected both rows to mount');

    expect(row1.querySelector('[data-record="f_nested_record"]')).toBeNull();
    expect(within(row1).queryByRole('textbox', { name: 'Nested leaf' })).toBeNull();
    expect(container.textContent).not.toContain('SECRET-R1');

    expect(row2.querySelector('[data-record="f_nested_record"]')).not.toBeNull();
    const row2Leaf = within(row2).getByRole('textbox', { name: 'Nested leaf' });
    expect(row2Leaf).toHaveProperty('value', 'open-r2');
    fireEvent.change(row2Leaf, { target: { value: 'edited-r2' } });
    expect(row2Leaf).toHaveProperty('value', 'edited-r2');
  });

  it('returns null when Control is rendered directly against a hidden binding', () => {
    const schema = recordSchema();
    const node = renderLayout({
      layout: [{ kind: 'field', nodeId: 'direct', fieldId: 'f_toggle', colSpan: 1, visible: true }],
      fields: schema.fields,
      translate,
    })[0];
    if (node?.kind !== 'field') throw new Error('expected direct control node');

    const { container } = render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={schema}
          initialValues={{ f_toggle: true }}
          access={[{ fieldId: 'f_toggle', access: 'hidden' }]}
          idPrefix="direct-hidden"
          idFactory={seededIdFactory('direct-hidden')}
        >
          <Control node={node} translate={translate} />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    expect(container.innerHTML).toBe('');
  });

  it('keeps untouched siblings isolated when editing inside a nested record or nested repeating list', () => {
    const schema: CompiledSchema = {
      schemaId: 'nested_member_render_isolation',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_outer',
          primitive: 'record',
          labelKey: 'l.outer',
          fields: [
            {
              fieldId: 'f_nested_record',
              primitive: 'record',
              labelKey: 'l.nested_record',
              fields: [
                { fieldId: 'f_nested_a', primitive: 'string', control: 'text', labelKey: 'l.a' },
                { fieldId: 'f_nested_b', primitive: 'string', control: 'text', labelKey: 'l.b' },
              ],
            },
            {
              fieldId: 'f_nested_rows',
              primitive: 'array',
              labelKey: 'l.nested_rows',
              rowKey: { mode: 'natural', fieldId: 'f_row_key' },
              fields: [
                { fieldId: 'f_row_key', primitive: 'string', control: 'text', labelKey: 'l.key' },
                { fieldId: 'f_row_val', primitive: 'string', control: 'text', labelKey: 'l.val' },
              ],
            },
          ],
        },
      ],
      rules: [],
      layout: [{ kind: 'field', fieldId: 'f_outer', colSpan: 1 }],
    };

    const labels: Readonly<Record<string, string>> = {
      'l.outer': 'Outer record',
      'l.nested_record': 'Nested record',
      'l.a': 'Nested A',
      'l.b': 'Nested B',
      'l.nested_rows': 'Nested list',
      'l.key': 'Row key',
      'l.val': 'Row value',
    };

    const renders = new Map<string, number>();
    function CountingText({
      controlId,
      field,
      value,
      setValue,
    }: ControlComponentProps): ReactElement {
      renders.set(field.bindingKey, (renders.get(field.bindingKey) ?? 0) + 1);
      return (
        <input
          id={controlId}
          type="text"
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => setValue(event.target.value)}
        />
      );
    }

    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={schema}
          initialValues={{
            f_outer: {
              f_nested_record: { f_nested_a: 'a1', f_nested_b: 'b1' },
              f_nested_rows: [
                { f_row_key: 'r1', f_row_val: 'v1' },
                { f_row_key: 'r2', f_row_val: 'v2' },
              ],
            },
          }}
          access={[
            { fieldId: 'f_outer', access: 'read_write' },
            { fieldId: 'f_nested_record', access: 'read_write' },
            { fieldId: 'f_nested_a', access: 'read_write' },
            { fieldId: 'f_nested_b', access: 'read_write' },
            { fieldId: 'f_nested_rows', access: 'read_write' },
            { fieldId: 'f_row_key', access: 'read_write' },
            { fieldId: 'f_row_val', access: 'read_write' },
          ]}
          idPrefix="iso"
          idFactory={seededIdFactory('iso')}
        >
          <RenderedForm
            fields={schema.fields}
            translate={(key) => labels[key] ?? key}
            components={{ text: CountingText }}
          />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    const beforeNestedA = renders.get('f_nested_a') ?? 0;
    const beforeNestedB = renders.get('f_nested_b') ?? 0;
    const beforeRow1Val = renders.get('f_row_val@string:r1') ?? 0;
    const beforeRow1Key = renders.get('f_row_key@string:r1') ?? 0;
    const beforeRow2Val = renders.get('f_row_val@string:r2') ?? 0;
    const beforeRow2Key = renders.get('f_row_key@string:r2') ?? 0;

    // Editing one nested record child re-renders only that control, not its untouched sibling.
    fireEvent.change(screen.getByRole('textbox', { name: 'Nested A' }), {
      target: { value: 'a2' },
    });
    expect(renders.get('f_nested_a')).toBeGreaterThan(beforeNestedA);
    expect(renders.get('f_nested_b')).toBe(beforeNestedB);
    expect(renders.get('f_row_val@string:r1')).toBe(beforeRow1Val);
    expect(renders.get('f_row_val@string:r2')).toBe(beforeRow2Val);

    // Editing one cell in a nested repeating list re-renders only that cell, not sibling cells or rows.
    const row1ValInput = screen.getByDisplayValue('v1');
    fireEvent.change(row1ValInput, { target: { value: 'v1-updated' } });
    expect(renders.get('f_row_val@string:r1')).toBeGreaterThan(beforeRow1Val);
    expect(renders.get('f_row_key@string:r1')).toBe(beforeRow1Key);
    expect(renders.get('f_row_val@string:r2')).toBe(beforeRow2Val);
    expect(renders.get('f_row_key@string:r2')).toBe(beforeRow2Key);
    expect(renders.get('f_nested_b')).toBe(beforeNestedB);
  });
});

describe('write_only diagnostic message non-disclosure', () => {
  it('never renders a session-written write_only password value in ErrorSummary or field error detail', async () => {
    const schema: CompiledSchema = {
      schemaId: 's_write_only_password_error',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_pin', primitive: 'string', control: 'password', labelKey: 'field.pin' },
      ],
      rules: [
        {
          ruleId: 'r_pin_min',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_pin',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.pin_echo',
          expr: {
            kind: 'compare',
            op: '>=',
            args: [
              { kind: 'call', op: 'len', args: [{ kind: 'path', path: 'f_pin' }] },
              { kind: 'literal', domain: 'integer', value: 12 },
            ],
          },
          params: { pin: { kind: 'path', path: 'f_pin' } },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'section.auth',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_pin', colSpan: 1 }],
        },
      ],
      messages: {
        'section.auth': {
          en: {
            source: 'Authentication',
            nodes: [{ kind: 'content', value: 'Authentication' }],
            locale: 'en',
          },
        },
        'field.pin': {
          en: {
            source: 'Access PIN',
            nodes: [{ kind: 'content', value: 'Access PIN' }],
            locale: 'en',
          },
        },
        'validate.pin_echo': {
          en: {
            source: 'The PIN reads {pin}',
            nodes: [
              { kind: 'content', value: 'The PIN reads ' },
              { kind: 'argument', name: 'pin' },
            ],
            locale: 'en',
          },
        },
      },
    };

    function Harness(): ReactElement {
      const translate = useFormatMessage('en');
      const form = useForm();
      return (
        <div>
          <ErrorSummary fields={schema.fields} translate={translate} />
          <RenderedForm fields={schema.fields} translate={translate} />
          <button
            type="button"
            onClick={() => {
              void form.handleSubmit(() => undefined);
            }}
          >
            Submit
          </button>
        </div>
      );
    }

    const { container } = render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={schema}
          initialValues={{}}
          access={[{ fieldId: 'f_pin', access: 'write_only' }]}
          idPrefix="wo-pin"
          idFactory={seededIdFactory('wo-pin')}
        >
          <Harness />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    const input = screen.getByLabelText('Access PIN');
    if (!(input instanceof HTMLInputElement)) throw new Error('expected password input');
    expect(input.type).toBe('password');

    const user = userEvent.setup();
    await user.type(input, 'PIN-9931');
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    // The blocking rule still fires, the input remains masked with the session-written value,
    // and neither ErrorSummary nor the inline error detail may print the secret in plain text.
    expect(input.value).toBe('PIN-9931');
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(container.textContent).not.toContain('PIN-9931');
  });
});

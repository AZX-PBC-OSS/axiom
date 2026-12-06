// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { act } from 'react';
import { FormProvider, fieldDomId, renderErrorSummary, useField } from '@azx-pbc/axiom-react';
import type { FieldProps, RenderTranslate } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * The accessibility relations a control needs, carried by the binding.
 *
 * A control that points at its failure by an id it invented is a control whose relation the
 * library cannot test. These cases assert the three relations exist on the binding, are stable
 * and distinct per binding, and that the announced summary names the element it is about.
 */

const TRANSLATE: RenderTranslate = (key) => key;

const SCHEMA: CompiledSchema = {
  schemaId: 'a11y_relations_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note' },
    {
      fieldId: 'f_description',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.description',
      descriptionKey: 'field.description.text',
    },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer', labelKey: 'field.qty' },
    { fieldId: 'f_locked', primitive: 'string', control: 'text', labelKey: 'field.locked' },
    { fieldId: 'f_off', primitive: 'string', control: 'text', labelKey: 'field.off' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_id' },
      fields: [
        { fieldId: 'f_row_id', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_qty', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_note_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
    {
      // `f_off` is enabled by its access alone, and this rule shuts it off. A disabled control
      // is announced as disabled; a read-only one is not (it stays focusable and copyable).
      ruleId: 'r_off_enabled',
      kind: 'enabled',
      scope: 'field',
      fieldId: 'f_off',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
    {
      ruleId: 'r_qty_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'rule.qty',
      expr: {
        kind: 'compare',
        op: '>',
        args: [
          { kind: 'path', path: 'f_qty' },
          { kind: 'literal', domain: 'integer', value: 1000 },
        ],
      },
    },
  ],
};

const ACCESS = [
  { fieldId: 'f_note', access: 'read_write' },
  { fieldId: 'f_description', access: 'read_write' },
  { fieldId: 'f_qty', access: 'read_write' },
  // `f_locked` is unmentioned, so it resolves to the fail-closed `read_only` default.
  { fieldId: 'f_off', access: 'read_write' },
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_id', access: 'read_write' },
  { fieldId: 'f_row_qty', access: 'read_write' },
] as const;

const VALUES: Readonly<Record<string, WireValue>> = {
  f_rows: [
    { f_row_id: 'r1', f_row_qty: 2 },
    { f_row_id: 'kitchen island', f_row_qty: 1 },
  ],
};

interface Log {
  readonly fields: Map<string, FieldProps>;
}

function FieldReader({
  log,
  fieldId,
  rowKey,
}: {
  readonly log: Log;
  readonly fieldId: string;
  readonly rowKey?: string;
}): ReactElement {
  const field = useField(fieldId, rowKey);
  log.fields.set(field.bindingKey, field);
  return <span data-testid={field.bindingKey} />;
}

function mount(children: (log: Log) => ReactElement): {
  fields: Map<string, FieldProps>;
  container: HTMLElement;
} {
  const log: Log = { fields: new Map<string, FieldProps>() };
  const { container } = render(
    <FormProvider
      compiled={SCHEMA}
      initialValues={VALUES}
      access={ACCESS}
      showErrors="touched"
      idPrefix="form"
    >
      {children(log)}
    </FormProvider>,
  );
  return { fields: log.fields, container };
}

describe('the binding’s accessibility relations', () => {
  it('names an error element for every binding and a description only where declared', () => {
    const { fields } = mount((log) => (
      <>
        <FieldReader log={log} fieldId="f_note" />
        <FieldReader log={log} fieldId="f_description" />
        <FieldReader log={log} fieldId="f_row_qty" rowKey="r1" />
      </>
    ));
    const note = fields.get('f_note');
    const description = fields.get('f_description');
    const rowKey = [...fields.keys()].find((key) => key.startsWith('f_row_qty@'));
    const row = rowKey === undefined ? undefined : fields.get(rowKey);

    // One prefix per session, settled by the provider: `idPrefix="form"` here.
    expect(note?.a11y.controlId).toBe('form-f_note');
    expect(note?.a11y.errorId).toBe('form-f_note@error');
    // `f_note` declares no description, so it names no description element: an id nothing
    // renders would be a dangling IDREF in every `aria-describedby` that used it.
    expect(note?.a11y.descriptionId).toBeUndefined();
    expect(description?.a11y.descriptionId).toBe('form-f_description@description');
    expect(description?.a11y.errorId).not.toBe(note?.a11y.errorId);
    // A row is its own binding and its own element, so the row's error id is the row's key'.
    expect(rowKey).toBeDefined();
    expect(row?.a11y.errorId).toBe(`${fieldDomId('form', String(rowKey))}@error`);
    expect(row?.a11y.errorId).not.toBe('form-f_note@error');
    expect(row?.a11y.descriptionId).toBeUndefined();
  });

  it('states an element id a natural row key with whitespace cannot break', () => {
    const { fields } = mount((log) => (
      <FieldReader log={log} fieldId="f_row_qty" rowKey="kitchen island" />
    ));
    const row = [...fields.values()][0];
    // `bindingKey` keeps the row's own text; the id is the same key, encoded.
    expect(row?.bindingKey).toBe('f_row_qty@string:kitchen island');
    expect(row?.a11y.controlId).not.toMatch(/\s/);
    expect(row?.a11y.controlId).toBe('form-f_row_qty%40string%3Akitchen%20island');
    // The relations are derived from the encoded id, so the error id agrees with the control.
    expect(row?.a11y.errorId).toBe(`${String(row?.a11y.controlId)}@error`);
  });

  it('does not advertise a deferred check as a control that is loading', () => {
    const { fields } = mount((log) => (
      <>
        <FieldReader log={log} fieldId="f_qty" />
        <FieldReader log={log} fieldId="f_note" />
      </>
    ));
    // The server-tier validate on f_qty is DEFERRED at client tier and nothing is in flight, so
    // the fact is reported as a deferred error rather than as a permanently busy control.
    expect(fields.get('f_qty')?.errors.map((error) => error.kind)).toContain('deferred');
    expect(fields.get('f_qty')?.a11y.busy).toBe(false);
    expect(fields.get('f_note')?.a11y.busy).toBe(false);
  });

  it('lets a control point aria-describedby at the element the error text renders into', () => {
    function Control(): ReactElement {
      const field = useField('f_note');
      return (
        <div>
          <label htmlFor={field.bindingKey}>Note</label>
          <input
            id={field.bindingKey}
            aria-required={field.a11y.required}
            aria-invalid={field.a11y.invalid}
            aria-describedby={field.showError ? field.a11y.errorId : field.a11y.descriptionId}
            aria-busy={field.a11y.busy}
            onBlur={field.onBlur}
          />
          <p id={field.a11y.descriptionId}>What this field is for</p>
          {field.showError ? (
            <p id={field.a11y.errorId} role="alert">
              {field.errors.map((error) => error.kind).join(', ')}
            </p>
          ) : null}
        </div>
      );
    }
    const { container } = render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={VALUES}
        access={ACCESS}
        showErrors="touched"
        idPrefix="form"
      >
        <Control />
      </FormProvider>,
    );
    const input = container.querySelector('input');
    // `onChange` reveals the failure once the control is visited; a blur is that visit.
    act(() => {
      if (input !== null) fireEvent.blur(input);
    });
    const describedBy = input?.getAttribute('aria-describedby');
    expect(describedBy).toBe('form-f_note@error');
    // The relation resolves: the id names the element that carries the failure, not a ghost.
    const errorElement = container.querySelector(`[id="${String(describedBy)}"]`);
    expect(errorElement?.textContent).toBe('required');
    expect(input?.getAttribute('aria-invalid')).toBe('true');
  });

  it('states the element each announced failure is about', () => {
    const summary = renderErrorSummary({
      errors: [
        // No explicit target: the field's control id under this session's prefix.
        { fieldId: 'f_note', message: 'Note is required' },
        // A row-scoped reason names its own row, so the caller supplies that binding's id.
        {
          fieldId: 'f_row_qty',
          targetId: fieldDomId('form', 'f_row_qty@string:r1'),
          message: 'Too small',
        },
        { message: 'This record is blocked' },
      ],
      fields: SCHEMA.fields,
      translate: TRANSLATE,
      idPrefix: 'form',
    });
    expect(summary?.items.map((item) => item.targetId)).toEqual([
      'form-f_note',
      'form-f_row_qty%40string%3Ar1',
      // A reason about the record points at the announcement itself.
      'error_summary',
    ]);

    // A host that renders the announcement passes the id it gave that element: pointing at
    // `error_summary` when the element is named something else is a link to nothing.
    const named = renderErrorSummary({
      errors: [{ message: 'This record is blocked' }],
      fields: SCHEMA.fields,
      translate: TRANSLATE,
      idPrefix: 'form',
      summaryId: 'form-error-summary',
    });
    expect(named?.items.map((item) => item.targetId)).toEqual(['form-error-summary']);
  });
});

describe('the binding ids across a write', () => {
  it('keeps both ids stable when the control writes', () => {
    function Control(): ReactElement {
      // `f_description` declares a description, so this pins both relations across a write.
      const field = useField('f_description');
      return (
        <button type="button" data-ids="" onClick={() => field.onChange('typed')}>
          {`${field.a11y.errorId}|${field.a11y.descriptionId ?? ''}`}
        </button>
      );
    }
    const { container } = render(
      <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS} idPrefix="form">
        <Control />
      </FormProvider>,
    );
    const button = container.querySelector('button');
    expect(button?.textContent).toBe('form-f_description@error|form-f_description@description');
    act(() => {
      button?.click();
    });
    expect(container.querySelector('button')?.textContent).toBe(
      'form-f_description@error|form-f_description@description',
    );
  });
});

describe('the relations a control paints', () => {
  it('associates the label with the control id and the description with its own element', () => {
    function Control(): ReactElement {
      const field = useField('f_description');
      const describedBy = field.showError ? field.a11y.errorId : field.a11y.descriptionId;
      return (
        <div>
          <label htmlFor={field.a11y.controlId}>Description field</label>
          <input id={field.a11y.controlId} aria-describedby={describedBy} />
          {field.showError ? (
            <p id={field.a11y.errorId} role="alert">
              {field.errors.length} failure(s)
            </p>
          ) : (
            <p id={field.a11y.descriptionId}>What this field is for</p>
          )}
        </div>
      );
    }
    const { container } = render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={VALUES}
        access={ACCESS}
        showErrors="touched"
        idPrefix="form"
      >
        <Control />
      </FormProvider>,
    );

    // The host labels by `controlId`, so the association resolves to this session's element.
    const input = screen.getByLabelText('Description field');
    expect(input.id).toBe('form-f_description');
    const describedBy = input.getAttribute('aria-describedby');
    expect(describedBy).toBe('form-f_description@description');
    // The relation is not a dangling IDREF: the element it names is the description.
    expect(document.getElementById(String(describedBy))?.textContent).toBe(
      'What this field is for',
    );
    expect(container.querySelectorAll('[id]')).toHaveLength(
      new Set([...container.querySelectorAll('[id]')].map((element) => element.id)).size,
    );
  });

  it('announces a read-only value with readOnly and a failed enabled rule with disabled', () => {
    function Control({ fieldId }: { readonly fieldId: string }): ReactElement {
      const field = useField(fieldId);
      return (
        <div>
          <label htmlFor={field.a11y.controlId}>{fieldId}</label>
          <input
            id={field.a11y.controlId}
            disabled={field.disabled}
            readOnly={field.readOnly}
            value={field.text}
            onChange={() => undefined}
          />
        </div>
      );
    }
    render(
      <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS} idPrefix="form">
        <Control fieldId="f_locked" />
        <Control fieldId="f_off" />
      </FormProvider>,
    );

    const locked = screen.getByLabelText('f_locked');
    const off = screen.getByLabelText('f_off');
    // A read-only value stays focusable and copyable, so it is not disabled.
    expect(locked).toBeInstanceOf(HTMLInputElement);
    expect((locked as HTMLInputElement).readOnly).toBe(true);
    expect((locked as HTMLInputElement).disabled).toBe(false);
    // A failed `enabled` rule disables the control instead.
    expect(off).toBeInstanceOf(HTMLInputElement);
    expect((off as HTMLInputElement).disabled).toBe(true);
    expect((off as HTMLInputElement).readOnly).toBe(false);
  });

  it('gives each row its own failure element, so no row announces its sibling’s reason', () => {
    const rowSchema: CompiledSchema = {
      schemaId: 'a11y_rows_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_item_key' },
          fields: [
            { fieldId: 'f_item_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_item_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_item_note_required',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_items',
          targetFieldId: 'f_item_note',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
    };
    const rowAccess = [
      { fieldId: 'f_items', access: 'read_write' },
      { fieldId: 'f_item_key', access: 'read_write' },
      { fieldId: 'f_item_note', access: 'read_write' },
    ] as const;

    function RowControl({ rowKey }: { readonly rowKey: string }): ReactElement {
      const field = useField('f_item_note', rowKey);
      return (
        <div>
          <label htmlFor={field.a11y.controlId}>{`Note ${rowKey}`}</label>
          <input
            id={field.a11y.controlId}
            aria-describedby={field.showError ? field.a11y.errorId : undefined}
            aria-invalid={field.a11y.invalid}
            onBlur={field.onBlur}
          />
          {field.showError ? (
            <p id={field.a11y.errorId} role="alert">
              {`${rowKey} is required`}
            </p>
          ) : null}
        </div>
      );
    }

    render(
      <FormProvider
        compiled={rowSchema}
        initialValues={{ f_items: [{ f_item_key: 'r1' }, { f_item_key: 'r2' }] }}
        access={rowAccess}
        showErrors="touched"
        idPrefix="form"
      >
        <RowControl rowKey="r1" />
        <RowControl rowKey="r2" />
      </FormProvider>,
    );

    const first = screen.getByLabelText('Note r1');
    const second = screen.getByLabelText('Note r2');
    expect(first.id).not.toBe(second.id);

    // A blur is the visit `onChange` waits for, so both rows reveal their own failure.
    act(() => {
      fireEvent.blur(first);
      fireEvent.blur(second);
    });

    const firstDescribed = first.getAttribute('aria-describedby');
    const secondDescribed = second.getAttribute('aria-describedby');
    expect(firstDescribed).toBe('form-f_item_note%40string%3Ar1@error');
    expect(secondDescribed).toBe('form-f_item_note%40string%3Ar2@error');
    expect(document.getElementById(String(firstDescribed))?.textContent).toBe('r1 is required');
    expect(document.getElementById(String(secondDescribed))?.textContent).toBe('r2 is required');
  });
});

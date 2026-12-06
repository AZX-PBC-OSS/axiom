// @vitest-environment jsdom
/**
 * Release-readiness contract tests: the eight behaviours asserted as the contract a control
 * author reads rather than as the implementation that happened to ship.
 */
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledField,
  CompiledMessage,
  CompiledSchema,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  useField,
  useFormatMessage,
  useForm,
  useFormState,
} from '@azx-pbc/axiom-react';
import type { FieldProps, FormHandle, FormSummary } from '@azx-pbc/axiom-react';

afterEach(cleanup);

function plain(source: string): CompiledMessage {
  return { source, nodes: [{ kind: 'content', value: source }], locale: 'en' };
}

const ROWS: CompiledField = {
  fieldId: 'f_rows',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_row_key' },
  fields: [
    { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
    { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
  ],
};

const SCHEMA: CompiledSchema = {
  schemaId: 'release_readiness_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note' },
    {
      fieldId: 'f_description',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.note',
      descriptionKey: 'field.note.description',
    },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ROWS,
  ],
  rules: [
    {
      ruleId: 'r_note_bad',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.note',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_note' },
          { kind: 'literal', domain: 'string', value: 'ok' },
        ],
      },
    },
    {
      ruleId: 'r_qty_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.qty',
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
  messages: {
    'field.note': { en: plain('Note') },
    'field.note.description': { en: plain('A note') },
    'validate.note': { en: plain('Must be ok') },
    'validate.qty': { en: plain('Too many') },
  },
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_note', access: 'read_write' },
  { fieldId: 'f_description', access: 'read_write' },
  { fieldId: 'f_qty', access: 'read_write' },
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
];

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly summary: FormSummary[];
  readonly handle: FormHandle[];
}

function createLog(): Log {
  return { fields: new Map(), summary: [], handle: [] };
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
  return (
    <span
      data-testid={field.bindingKey}
      aria-invalid={field.a11y.invalid}
      aria-describedby={field.a11y.descriptionId}
    />
  );
}

function SummaryReader({ log }: { readonly log: Log }): ReactElement {
  log.summary.push(useFormState());
  return <span data-testid="summary" />;
}

function HandleReader({ log }: { readonly log: Log }): ReactElement {
  log.handle.push(useForm());
  return <span data-testid="handle" />;
}

function mount(children: ReactElement, values: Readonly<Record<string, WireValue>> = {}): void {
  render(
    <FormProvider
      compiled={SCHEMA}
      initialValues={{ f_qty: 5, f_note: 'bad', ...values }}
      access={ACCESS}
      showErrors="touched"
      idPrefix="form"
    >
      {children}
    </FormProvider>,
  );
}

describe('release readiness contracts', () => {
  it('P1: a duplicate natural row key is a field error, not a throw out of onChange', () => {
    const log = createLog();
    mount(<FieldReader log={log} fieldId="f_row_key" rowKey="r1" />, {
      f_rows: [
        { f_row_key: 'r0', f_row_value: 'zero' },
        { f_row_key: 'r1', f_row_value: 'one' },
      ],
    });
    const field = log.fields.get('f_row_key@string:r1');
    expect(() => {
      act(() => {
        field?.setValue('r0');
      });
    }).not.toThrow();
    const after = log.fields.get('f_row_key@string:r1');
    expect(after?.errors.map((error) => error.kind)).toContain('row-key');
    expect(after?.a11y.invalid).toBe(true);
  });

  it('P2: busy is false at rest and true while the submission that settles it is in flight', async () => {
    const log = createLog();
    mount(
      <>
        <FieldReader log={log} fieldId="f_qty" />
        <SummaryReader log={log} />
        <HandleReader log={log} />
      </>,
      { f_note: 'ok' },
    );
    expect(log.fields.get('f_qty')?.a11y.busy).toBe(false);

    let settle: (() => void) | undefined;
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = log.handle[0]?.handleSubmit(
        () =>
          new Promise<void>((resolve) => {
            settle = resolve;
          }),
      );
    });
    expect(settle).toBeDefined();
    expect(log.summary.at(-1)?.isSubmitting).toBe(true);
    expect(log.fields.get('f_qty')?.a11y.busy).toBe(true);
    await act(async () => {
      settle?.();
      await pending;
    });
    expect(log.fields.get('f_qty')?.a11y.busy).toBe(false);
  });

  it('P3: descriptionId exists only for a binding that declares a description', () => {
    const log = createLog();
    mount(
      <>
        <FieldReader log={log} fieldId="f_note" />
        <FieldReader log={log} fieldId="f_description" />
      </>,
    );
    expect(log.fields.get('f_note')?.a11y.descriptionId).toBeUndefined();
    expect(log.fields.get('f_description')?.a11y.descriptionId).toBe(
      'form-f_description@description',
    );
  });

  it('P6: a key an option loader returned degrades to the key instead of throwing', () => {
    function MessageReader(): ReactElement {
      const format = useFormatMessage();
      return <span data-testid="message">{format('option.from.the.server')}</span>;
    }
    mount(<MessageReader />);
    expect(document.querySelector('[data-testid="message"]')?.textContent).toBe(
      'option.from.the.server',
    );
  });

  it('P7: onChange does not accuse an untouched control, and reveals once it changes', () => {
    const log = createLog();
    mount(<FieldReader log={log} fieldId="f_note" />);
    expect(log.fields.get('f_note')?.showError).toBe(false);
    // A deliberate write of the value the record already holds is a change of provenance, not
    // a visit, so the policy waits for the value to move.
    act(() => {
      log.fields.get('f_note')?.onChange('worse');
    });
    expect(log.fields.get('f_note')?.showError).toBe(true);
  });

  it('P1: a later write the session accepts clears the refused-entry error', () => {
    const log = createLog();
    mount(<FieldReader log={log} fieldId="f_row_key" rowKey="r1" />, {
      f_rows: [
        { f_row_key: 'r0', f_row_value: 'zero' },
        { f_row_key: 'r1', f_row_value: 'one' },
      ],
    });
    act(() => {
      log.fields.get('f_row_key@string:r1')?.setValue('r0');
    });
    expect(log.fields.get('f_row_key@string:r1')?.errors.map((error) => error.kind)).toContain(
      'row-key',
    );
    // A write the session accepts — here the key the row already holds — answers the refusal.
    act(() => {
      log.fields.get('f_row_key@string:r1')?.setValue('r1');
    });
    expect(log.fields.get('f_row_key@string:r1')?.errors).toEqual([]);
    expect(log.fields.get('f_row_key@string:r1')?.a11y.invalid).toBe(false);
  });
});

/** One array field whose requirement a rule states, so the test reads the contract not the DOM. */
function arraySchema(rule: NonNullable<CompiledSchema['rules']>[number]): CompiledSchema {
  return {
    schemaId: 'release_readiness_array_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [ROWS],
    rules: [rule],
  };
}

const ARRAY_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
];

function mountArray(compiled: CompiledSchema, log: Log): void {
  render(
    <FormProvider compiled={compiled} initialValues={{ f_rows: [] }} access={ARRAY_ACCESS}>
      <FieldReader log={log} fieldId="f_rows" />
      <SummaryReader log={log} />
    </FormProvider>,
  );
}

describe('P4: an empty array and the requirement a control author means', () => {
  it('satisfies a `required` rule: an empty list is a present value', () => {
    const log = createLog();
    mountArray(
      arraySchema({
        ruleId: 'r_rows_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_rows',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      }),
      log,
    );
    expect(log.fields.get('f_rows')?.errors).toEqual([]);
    expect(log.fields.get('f_rows')?.invalid).toBe(false);
    expect(log.summary.at(-1)?.verdict).toBe('SUBMIT');
  });

  it('needs a `validate` expression to demand at least one row', () => {
    const log = createLog();
    mountArray(
      arraySchema({
        ruleId: 'r_rows_nonempty',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_rows',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.rows_nonempty',
        expr: {
          kind: 'compare',
          op: '>',
          args: [
            { kind: 'call', op: 'len', args: [{ kind: 'path', path: 'f_rows' }] },
            { kind: 'literal', domain: 'integer', value: 0 },
          ],
        },
      }),
      log,
    );
    expect(log.fields.get('f_rows')?.errors.map((error) => error.kind)).toContain('validate');
    expect(log.fields.get('f_rows')?.invalid).toBe(true);
    expect(log.summary.at(-1)?.verdict).not.toBe('SUBMIT');
  });
});

// @vitest-environment jsdom
import { FormProvider, useForm } from '@azx-pbc/axiom-react';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ErrorSummary, RenderedForm } from '@azx-pbc/axiom-web';

/**
 * The states a control announces beyond its visible text.
 *
 * Each case mounts the same DOM adapter the example serves, and asserts the fact a screen
 * reader reads: a record row is a named group inside a counted list, a refused submit always
 * states why, a static value keeps the relations its input would carry, a masked value says it
 * is withheld, and a loading option domain is announced and not usable yet.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const ROWS: CompiledSchema = {
  schemaId: 's_row_groups',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      labelKey: 'l.rows',
      rowKey: { mode: 'natural', fieldId: 'f_row_id' },
      fields: [
        { fieldId: 'f_row_id', primitive: 'string', control: 'text', labelKey: 'l.row_id' },
        { fieldId: 'f_row_value', primitive: 'string', control: 'text', labelKey: 'l.row_value' },
      ],
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_rows', colSpan: 1 }],
    },
  ],
  messages: {
    'l.rows': { en: message('Measures') },
    'l.row_id': { en: message('Measure id') },
    'l.row_value': { en: message('Measure value') },
    'l.section': { en: message('Record') },
  },
};

const ROW_ACCESS = [
  { fieldId: 'f_rows', access: 'read_write' as const },
  { fieldId: 'f_row_id', access: 'read_write' as const },
  { fieldId: 'f_row_value', access: 'read_write' as const },
];

function Rows(): ReactElement {
  return (
    <FormProvider
      compiled={ROWS}
      initialValues={{
        f_rows: [
          { f_row_id: 'kitchen', f_row_value: '2.5' },
          { f_row_id: 'garage', f_row_value: '4' },
        ],
      }}
      access={ROW_ACCESS}
    >
      <RenderedForm
        fields={ROWS.fields}
        translate={(key) => (key === 'l.rows' ? 'Measures' : key)}
      />
    </FormProvider>
  );
}

describe('a repeating row', () => {
  it('is a named group inside a counted list, so sibling rows are told apart', () => {
    render(<Rows />);
    const records = document.querySelector('[data-records="f_rows"]');
    if (!(records instanceof HTMLElement)) throw new Error('no record list painted');

    // The count is announced because the rows are list items of one list, and the fieldset's
    // legend already names the field the list belongs to.
    expect(within(records).getAllByRole('listitem')).toHaveLength(2);
    expect(within(records).getByRole('list')).not.toBeNull();

    // Two rows state two distinct names, and each control inside is reached through its row.
    const first = within(records).getByRole('group', { name: 'Row 1: kitchen' });
    const second = within(records).getByRole('group', { name: 'Row 2: garage' });
    expect(first).not.toBe(second);
    expect(within(first).getByLabelText('l.row_value')).not.toBe(
      within(second).getByLabelText('l.row_value'),
    );
  });
});

const SCREEN: CompiledSchema = {
  schemaId: 's_blocking_screen',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text', labelKey: 'l.a' }],
  rules: [
    {
      ruleId: 'r_screen',
      kind: 'screen',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.screen',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_a', colSpan: 1 }],
    },
  ],
  messages: {
    'l.a': { en: message('A') },
    'l.section': { en: message('Record') },
    'm.screen': { en: message('A review is needed') },
  },
};

function Submit(): ReactElement {
  const form = useForm();
  // `handleSubmit` performs the submit and returns the promise it settles when the invalid arm
  // has run; the control only starts it.
  return (
    <button
      type="button"
      onClick={() => {
        void form.handleSubmit(() => undefined);
      }}
    >
      Submit
    </button>
  );
}

describe('a submit a blocking screen refuses', () => {
  it('announces the screen and moves focus to the announcement', async () => {
    render(
      <FormProvider
        compiled={SCREEN}
        initialValues={{}}
        access={[{ fieldId: 'f_a', access: 'read_write' }]}
      >
        <ErrorSummary fields={SCREEN.fields} translate={(key) => key} />
        <RenderedForm fields={SCREEN.fields} translate={(key) => key} />
        <Submit />
      </FormProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const summary = await screen.findByRole('alert');
    // The summary states the screen's declared message, not its rule id.
    expect(summary.textContent).toContain('m.screen');
    await waitFor(() => expect(document.activeElement).toBe(summary));
  });
});

const MASKED: CompiledSchema = {
  schemaId: 's_masked_withheld',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'text', labelKey: 'l.secret' }],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_secret', colSpan: 1 }],
    },
  ],
  messages: {
    'l.secret': { en: message('Account number') },
    'l.section': { en: message('Details') },
  },
};

describe('a masked value', () => {
  it('announces that the value exists and is withheld, not only its bullets', () => {
    render(
      <FormProvider
        compiled={MASKED}
        initialValues={{ f_secret: 's3cret-account' }}
        overlay={{ accessVersion: 1, defaultAccess: 'masked', rules: [] }}
        maskedDisplay={{ f_secret: '•••• 1234' }}
      >
        <RenderedForm fields={MASKED.fields} translate={(key) => key} />
      </FormProvider>,
    );

    const shown = document.querySelector('[data-binding="f_secret"] output');
    if (!(shown instanceof HTMLElement)) throw new Error('no static value painted');
    expect(shown.textContent).toContain('•••• 1234');
    // The withholding is programmatic: a screen reader hears why, not just bullets.
    const withheld = shown.querySelector('[data-withheld]');
    expect(withheld?.textContent?.trim()).toBe('The server did not send this value.');
    expect(document.body.textContent ?? '').not.toContain('s3cret');
  });
});

const STATIC_FAILING: CompiledSchema = {
  schemaId: 's_static_failing',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_service',
      primitive: 'string',
      control: 'select',
      labelKey: 'l.service',
      options: [{ code: 'a', labelKey: 'l.a' }],
    },
  ],
  rules: [
    {
      ruleId: 'r_service_unavailable',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_service',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'l.service_unavailable',
      expr: {
        kind: 'compare',
        op: '!=',
        args: [
          { kind: 'path', path: 'f_service' },
          { kind: 'literal', domain: 'string', value: 'a' },
        ],
      },
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_service', colSpan: 1 }],
    },
  ],
  messages: {
    'l.service': { en: message('Service') },
    'l.a': { en: message('A') },
    'l.service_unavailable': { en: message('This service is not available') },
    'l.section': { en: message('Record') },
  },
};

describe('a value painted as static text', () => {
  it('keeps the failure relation its input would have carried', async () => {
    // A value the client may not write is painted as static text. Its failure is still a decided
    // one: the value is readable, so a `validate` over it decides and the sentence travels with
    // the output. A missing required value would be the server's handoff instead, because nobody
    // on this device can fill it (`RULES-2.1.1`, `RULES-2.1.5`).
    render(
      <FormProvider
        compiled={STATIC_FAILING}
        initialValues={{ f_service: 'a' }}
        access={[{ fieldId: 'f_service', access: 'read_only' }]}
      >
        <RenderedForm fields={STATIC_FAILING.fields} translate={(key) => key} />
        <Submit />
      </FormProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => {
      const shown = document.querySelector('[data-binding="f_service"] output');
      expect(shown?.getAttribute('aria-invalid')).toBe('true');
    });

    const shown = document.querySelector('[data-binding="f_service"] output');
    const describedBy = shown?.getAttribute('aria-describedby');
    expect(describedBy).not.toBeNull();
    // The relation resolves to the sentence that states the failure.
    expect(document.getElementById(String(describedBy))?.textContent).toContain(
      'service_unavailable',
    );
  });
});

const PENDING_OPTIONS: CompiledSchema = {
  schemaId: 's_pending_options',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_slot',
      primitive: 'string',
      control: 'select',
      labelKey: 'l.slot',
      optionSource: { kind: 'host', sourceId: 's_slot' },
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_slot', colSpan: 1 }],
    },
  ],
  messages: {
    'l.slot': { en: message('Slot') },
    'l.section': { en: message('Record') },
  },
};

describe('a picker whose options are loading', () => {
  it('states that it is busy and does not offer a selection until a page arrives', async () => {
    render(
      <FormProvider
        compiled={PENDING_OPTIONS}
        initialValues={{}}
        access={[{ fieldId: 'f_slot', access: 'read_write' }]}
        optionSources={{ s_slot: () => new Promise<never>(() => undefined) }}
      >
        <RenderedForm fields={PENDING_OPTIONS.fields} translate={(key) => key} />
      </FormProvider>,
    );

    const select = await waitFor(() => {
      const painted = document.querySelector<HTMLSelectElement>('[data-binding="f_slot"] select');
      if (painted === null) throw new Error('no picker painted');
      return painted;
    });
    await waitFor(() => expect(select.disabled).toBe(true));
    expect(select.getAttribute('aria-busy')).toBe('true');
    // A status region states the load, rather than a silent empty select.
    const status = document.querySelector('[data-options-status]');
    expect(status?.getAttribute('role')).toBe('status');
    expect(status?.textContent).toBe('Loading options…');
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compilePreview, createEmptySchema } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { StudioPreview } from '../preview-pane.js';
import { addFieldFor } from '../editor/commands.js';
import { TRAY_ITEMS } from '../editor/tray-items.js';
import type { TrayFieldItem, TrayItemId } from '../editor/tray-items.js';
import { openSession } from '../studio/session.js';
import { StudioCopyContext, studioCopy } from '../copy.js';

/**
 * The preview's validation loop and every authored control it paints.
 *
 * A preview is the only place an author meets their own form before publishing, so a failing
 * check that paints nowhere is a defect. These cases mount the real pane over a real draft and
 * assert what a reader sees and what a control writes: the announced alert, the inline failure
 * beside its control, the test submission's focus, all eighteen tray shapes, and the tone each
 * callout declares.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

const ENGLISH: Pick<AuthoringDocument, 'exprVersion' | 'locales' | 'defaultLocale'> = {
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
};

/** One document mounted as the live preview, with the record the case starts from. */
function mount(
  document: AuthoringDocument,
  initialValues: Readonly<Record<string, WireValue>> = {},
  onValueChange: (fieldId: string, value: WireValue | undefined) => void = () => undefined,
): HTMLElement {
  const draft = compilePreview(document);
  if (!draft.ok) {
    throw new Error(`the fixture produced no preview: ${JSON.stringify(draft.diagnostics)}`);
  }
  const { container } = render(
    <StudioPreview
      document={document}
      initialValues={initialValues}
      locale="en"
      onValueChange={onValueChange}
      preview={draft}
    />,
  );
  return container;
}

/** The one alert the preview announces its blockers in. */
function alertBox(): HTMLElement {
  return screen.getByRole('alert');
}

describe('the preview’s announced blockers', () => {
  const checked = {
    schemaId: 'preview_checks',
    schemaVersion: 1,
    ...ENGLISH,
    fields: [
      {
        fieldId: 'f_quantity',
        primitive: 'integer',
        control: 'integer',
        labelKey: 'field.f_quantity',
      },
      {
        fieldId: 'f_meta',
        primitive: 'record',
        labelKey: 'field.f_meta',
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'field.f_code' },
        ],
      },
      { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'layout.section',
        children: [
          { kind: 'field', fieldId: 'f_quantity' },
          { kind: 'field', fieldId: 'f_meta' },
          { kind: 'field', fieldId: 'f_note' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_quantity',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_quantity',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'rule.r_quantity',
        expr: 'f_quantity >= 1',
      },
      {
        ruleId: 'r_code_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_code',
        evaluateOn: 'client',
        messageKey: 'rule.r_code_required',
        expr: 'true',
      },
      {
        ruleId: 'r_note_closed',
        kind: 'validate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'rule.r_note_closed',
        expr: 'false',
      },
    ],
    messages: {
      'field.f_quantity': { en: 'Quantity' },
      'field.f_meta': { en: 'Meta' },
      'field.f_code': { en: 'Code' },
      'field.f_note': { en: 'Note' },
      'layout.section': { en: 'Requests' },
      'rule.r_quantity': { en: 'The quantity must be at least one.' },
      'rule.r_code_required': { en: 'Give the code before sending.' },
      'rule.r_note_closed': { en: 'This record is closed for new notes.' },
    },
  } satisfies AuthoringDocument;

  it('lists every blocker with its label and message, and links the label to its control', () => {
    mount(checked);
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '0' } });

    const alert = alertBox();
    expect(within(alert).getByText('Quantity')).toBeDefined();
    expect(within(alert).getByText('The quantity must be at least one.')).toBeDefined();
    // A record-scoped reason and a nested member's requirement appear in the same list.
    expect(within(alert).getByText('This record is closed for new notes.')).toBeDefined();
    expect(within(alert).getByText('Code')).toBeDefined();

    fireEvent.click(within(alert).getByText('Quantity'));
    expect(document.activeElement).toBe(screen.getByLabelText('Quantity'));

    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    // The other two still block, so the box remains and only this field's reason is gone.
    expect(screen.queryByText('The quantity must be at least one.')).toBeNull();
    expect(within(alertBox()).queryByText('Quantity')).toBeNull();
  });

  it('uses the preview locale for host-supplied validation under different Studio chrome', () => {
    const fixture = requiredFixture();
    const draft = compilePreview(fixture);
    if (!draft.ok) throw new Error('the required fixture produced no preview');
    render(
      <StudioCopyContext.Provider value={studioCopy('es')}>
        <StudioPreview
          document={fixture}
          initialValues={{}}
          locale="en"
          onValueChange={() => undefined}
          preview={draft}
        />
      </StudioCopyContext.Provider>,
    );

    // The draft is English even though the surrounding Studio page is Spanish. The reference
    // form catalogue belongs to the rendered form, not to that outer chrome.
    expect(within(alertBox()).getByText('Quantity is required')).toBeDefined();
    expect(screen.getByLabelText('Quantity').getAttribute('aria-describedby')).toContain('@error');
  });

  it('clears the alert as soon as the last blocking reason is answered', () => {
    mount(quantityCheckFixture(), {});
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '0' } });
    expect(alertBox()).toBeDefined();

    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('names a nested record member by its own label, not by its identifier', () => {
    mount(checked, { f_quantity: 2 });
    const alert = alertBox();
    expect(within(alert).getByText('Code')).toBeDefined();
    expect(within(alert).getByText('Give the code before sending.')).toBeDefined();
    expect(within(alert).queryByText('f_code')).toBeNull();
  });

  it('links a row media blocker to the capture control in that row', () => {
    mount(
      {
        schemaId: 'preview_row_media',
        schemaVersion: 1,
        ...ENGLISH,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            labelKey: 'field.f_rows',
            rowKey: { mode: 'natural', fieldId: 'f_key' },
            fields: [
              { fieldId: 'f_key', primitive: 'string', control: 'text', labelKey: 'field.f_key' },
              {
                fieldId: 'f_attachment',
                primitive: 'media_ref',
                control: 'media_capture',
                accept: ['image/png'],
                labelKey: 'field.f_attachment',
              },
            ],
          },
        ],
        layout: [{ kind: 'field', fieldId: 'f_rows' }],
        messages: {
          'field.f_rows': { en: 'Jobs' },
          'field.f_key': { en: 'Job' },
          'field.f_attachment': { en: 'Attachment' },
        },
      },
      {
        f_rows: [
          {
            f_key: 'job-1',
            f_attachment: {
              id: 'm_1',
              sha256: '1'.repeat(64),
              mime: 'image/png',
              byteSize: 100,
              tags: [],
              status: 'CAPTURED',
            },
          },
          {
            f_key: 'job-2',
            f_attachment: {
              id: 'm_2',
              sha256: '2'.repeat(64),
              mime: 'image/jpeg',
              byteSize: 100,
              tags: [],
              status: 'CAPTURED',
            },
          },
        ],
      },
    );

    const alert = alertBox();
    expect(alert.textContent).toContain('Attachment');
    const captures = screen.getAllByLabelText('Attachment');
    expect(captures).toHaveLength(2);
    fireEvent.click(within(alert).getByRole('button'));
    expect(document.activeElement).toBe(captures[1]);

    fireEvent.click(screen.getByRole('button', { name: 'Test submit' }));
    expect(document.activeElement).toBe(captures[1]);
  });

  it('states a submission gate’s own message in the same alert', () => {
    mount(gateFixture(), { f_budget: 2000 });
    // The gate item names no binding, so its sentence is painted as text rather than as a link.
    expect(within(alertBox()).getByText('Approval is needed above the limit.')).toBeDefined();
  });

  it('states a screen and its authored reasons in the same alert', () => {
    mount(
      {
        schemaId: 'preview_screen',
        schemaVersion: 1,
        ...ENGLISH,
        fields: [
          {
            fieldId: 'f_count',
            primitive: 'integer',
            control: 'integer',
            labelKey: 'field.f_count',
          },
        ],
        layout: [{ kind: 'field', fieldId: 'f_count' }],
        primaryScreenId: 'r_review',
        rules: [
          {
            ruleId: 'r_review',
            kind: 'screen',
            scope: 'record',
            evaluateOn: 'client',
            severity: 'block',
            messageKey: 'screen.review',
            expr: 'false',
            referWhen: 'false',
            reasons: [
              {
                code: 'REVIEW_COUNT',
                when: 'true',
                messageKey: 'screen.review.count',
                params: { count: 'f_count' },
              },
            ],
          },
        ],
        messages: {
          'field.f_count': { en: 'Count' },
          'screen.review': { en: 'This record needs review.' },
          'screen.review.count': { en: 'Count {count} needs a second look.' },
        },
      },
      { f_count: 2 },
    );

    const alert = alertBox();
    expect(within(alert).getByText('This record needs review.')).toBeDefined();
    expect(within(alert).getByText('Count 2 needs a second look.')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Test submit' }));
    expect(document.activeElement).toBe(alert);
  });

  it('paints a field failure inline with aria-invalid and a blocking severity', () => {
    const container = mount(checked, { f_quantity: 0 });
    const quantity = screen.getByLabelText('Quantity');
    expect(quantity.getAttribute('aria-invalid')).toBe('true');
    expect(container.querySelector('[data-preview-issues]')).not.toBeNull();
    const binding = container.querySelector<HTMLElement>('[data-preview-binding="f_quantity"]');
    if (binding === null) throw new Error('the quantity control painted nothing');
    const inline = within(binding).getByText('The quantity must be at least one.');
    expect(inline.getAttribute('data-severity')).toBe('block');
  });

  it('renders a warning beside its control without marking the control invalid', () => {
    mount(warnFixture(), { f_note: 'a long answer' });
    const inline = screen.getByText('A long note delays the review.');
    expect(inline.getAttribute('data-severity')).toBe('warn');
    expect(screen.getByLabelText('Note').getAttribute('aria-invalid')).toBe('false');
  });

  it('paints the failures of a host-owned control rather than dropping them', () => {
    const container = mount(hostControlFixture(), {});
    const host = container.querySelector('[data-preview-host-control="f_flag"]');
    expect(host).not.toBeNull();
    expect(host?.textContent).toContain('Give the flag a value.');
    expect(host?.querySelector('[data-severity="block"]')).not.toBeNull();
    const errorId = `${host?.id ?? ''}@error`;
    expect(document.getElementById(errorId)?.textContent).toContain('Give the flag a value.');
    expect(host?.getAttribute('aria-describedby')?.split(' ')).toContain(errorId);
  });
});

describe('the preview’s test submission', () => {
  it('moves focus to the first invalid control when a field blocks', () => {
    mount(requiredFixture(), {});
    // A requirement the draft wrote no sentence for still names the field separately, so its
    // label is the focus link and the host's catalogue supplies the sentence beside it.
    const alert = alertBox();
    const label = within(alert).getByRole('button', { name: 'Quantity' });
    expect(within(alert).getByText('Quantity is required')).toBeDefined();
    fireEvent.click(label);
    expect(document.activeElement).toBe(screen.getByLabelText('Quantity'));

    fireEvent.click(screen.getByRole('button', { name: 'Test submit' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Quantity'));
  });

  it('moves focus to the announced alert when only the record blocks', () => {
    mount(requiredFixture({ record: true }), { f_quantity: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Test submit' }));
    expect(document.activeElement).toBe(alertBox());
  });

  it('uses the alert when the first invalid control is collapsed', () => {
    const fixture = requiredFixture();
    mount({
      ...fixture,
      layout: fixture.layout.map((node) =>
        node['kind'] === 'section' ? { ...node, collapsible: true, defaultExpanded: false } : node,
      ),
    });

    const alert = alertBox();
    fireEvent.click(within(alert).getByRole('button', { name: 'Quantity' }));
    expect(document.activeElement).toBe(alert);

    fireEvent.click(screen.getByRole('button', { name: 'Test submit' }));
    expect(document.activeElement).toBe(alert);
  });

  it('confirms a record that can be submitted as it stands', () => {
    mount(requiredFixture(), { f_quantity: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Test submit' }));
    expect(screen.getByText('The form can be submitted as it stands.')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the preview’s authored controls', () => {
  it('keeps a natural-key row and its focused input mounted while that key is typed', async () => {
    const user = userEvent.setup();
    const written = new Map<string, WireValue | undefined>();
    const container = mount(
      {
        schemaId: 'preview_row_identity',
        schemaVersion: 1,
        ...ENGLISH,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            labelKey: 'field.f_rows',
            rowKey: { mode: 'natural', fieldId: 'f_key' },
            fields: [
              { fieldId: 'f_key', primitive: 'string', control: 'text', labelKey: 'field.f_key' },
            ],
          },
        ],
        layout: [{ kind: 'field', fieldId: 'f_rows' }],
        messages: {
          'field.f_rows': { en: 'Jobs' },
          'field.f_key': { en: 'Job' },
        },
      },
      { f_rows: [{ f_key: 'job-1' }] },
      (fieldId, value) => written.set(fieldId, value),
    );

    const row = within(container).getByRole('listitem');
    const keyInput = within(row).getByLabelText('Job');

    // Each keystroke rewrites the row's committed key; the mounted row and input must not move.
    await user.type(keyInput, 'abc');

    expect(within(container).getByRole('listitem')).toBe(row);
    expect(within(row).getByLabelText('Job')).toBe(keyInput);
    expect(document.activeElement).toBe(keyInput);
    expect(keyInput).toHaveProperty('value', 'job-1abc');
    // The whole committed array reached the host with the renamed row.
    expect(written.get('f_rows')).toEqual([{ f_key: 'job-1abc' }]);
  });

  it('keeps an inline required failure span mounted across a natural-key rename', async () => {
    const user = userEvent.setup();
    const container = mount(
      {
        schemaId: 'preview_row_required_span',
        schemaVersion: 1,
        ...ENGLISH,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            labelKey: 'field.f_rows',
            rowKey: { mode: 'natural', fieldId: 'f_key' },
            fields: [
              { fieldId: 'f_key', primitive: 'string', control: 'text', labelKey: 'field.f_key' },
              {
                fieldId: 'f_note',
                primitive: 'string',
                control: 'text',
                labelKey: 'field.f_note',
              },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'r_note_required',
            kind: 'required',
            scope: 'item',
            fieldId: 'f_rows',
            targetFieldId: 'f_note',
            evaluateOn: 'client',
            messageKey: 'rule.note_required',
            expr: 'true',
          },
        ],
        layout: [{ kind: 'field', fieldId: 'f_rows' }],
        messages: {
          'field.f_rows': { en: 'Jobs' },
          'field.f_key': { en: 'Job' },
          'field.f_note': { en: 'Note' },
          'rule.note_required': { en: 'Note is required.' },
        },
      },
      { f_rows: [{ f_key: 'job-1', f_note: null }] },
    );

    const rowsList = within(container).getByRole('list', { name: 'Jobs' });
    const row = within(rowsList).getByRole('listitem');
    const failureBefore = within(row).getByText('Note is required.');
    const keyInput = within(row).getByLabelText('Job');

    await user.type(keyInput, 'a');

    expect(within(row).getByText('Note is required.')).toBe(failureBefore);
  });

  it('paints every tray question shape as an interactive control and writes through it', () => {
    const fieldItems = TRAY_ITEMS.filter((item): item is TrayFieldItem => item.kind === 'field');
    const session = openSession(
      createEmptySchema({ schemaId: 'tray_shapes', defaultLocale: 'en', locales: ['en'] }),
    );
    const fieldIds = new Map<TrayItemId, string>();
    for (const item of fieldItems) {
      const added = addFieldFor(item, session.getState().document, undefined);
      for (const command of added.commands) {
        const outcome = session.dispatch(command);
        expect(outcome.ok, `${item.id} was refused: ${JSON.stringify(outcome)}`).toBe(true);
      }
      fieldIds.set(item.id, added.fieldId);
    }
    const document = session.getState().document;
    const written = new Map<string, WireValue | undefined>();
    const container = mount(document, {}, (fieldId, value) => written.set(fieldId, value));

    // Every tile declared a control the pane can paint, and none fell through to the host.
    for (const item of fieldItems) {
      const binding = bindingOf(container, fieldIds.get(item.id));
      expect(binding, `${item.id} painted nothing`).not.toBeNull();
      expect(
        binding?.querySelector('[data-preview-host-control]') ?? null,
        `${item.id} fell through to a host control`,
      ).toBeNull();
      expect(
        binding?.querySelector('input, select, textarea, button, output'),
        `${item.id} rendered no interactive element`,
      ).not.toBeNull();
      const multiple = binding?.querySelector('select[multiple]');
      if (multiple !== undefined && multiple !== null) {
        expect(
          multiple.querySelectorAll('option').length,
          `${item.id} rendered an empty multi-select`,
        ).toBeGreaterThan(0);
      }
    }

    // Each shape answers its own interaction, and no interaction is lost to a refused write.
    for (const item of fieldItems) {
      const fieldId = fieldIds.get(item.id);
      if (fieldId === undefined) throw new Error(`no field for ${item.id}`);
      const binding = bindingOf(container, fieldId);
      if (binding === null) throw new Error(`no binding for ${item.id}`);
      interact(item.id, binding);
      expect(written.get(fieldId), `${item.id} wrote no value`).not.toBeUndefined();
    }
    expect(container.textContent).not.toContain(studioCopy('en').form.writeRefused());
  });

  it('writes the declared integer codes chosen in a multi-select', async () => {
    const user = userEvent.setup();
    const written = new Map<string, WireValue | undefined>();
    mount(
      {
        schemaId: 'preview_numeric_choices',
        schemaVersion: 1,
        ...ENGLISH,
        fields: [
          {
            fieldId: 'f_scores',
            primitive: 'array',
            items: { primitive: 'integer' },
            control: 'multiselect',
            labelKey: 'field.f_scores',
            options: [
              { code: 1, labelKey: 'option.one' },
              { code: 2, labelKey: 'option.two' },
            ],
          },
        ],
        layout: [{ kind: 'field', fieldId: 'f_scores' }],
        messages: {
          'field.f_scores': { en: 'Scores' },
          'option.one': { en: 'One' },
          'option.two': { en: 'Two' },
        },
      },
      {},
      (fieldId, value) => written.set(fieldId, value),
    );

    await user.selectOptions(screen.getByLabelText('Scores'), '2');

    expect(written.get('f_scores')).toEqual([2]);
    expect(screen.queryByText(studioCopy('en').form.writeRefused())).toBeNull();
  });

  it('writes the duration value a selected option code names', async () => {
    const user = userEvent.setup();
    const written = new Map<string, WireValue | undefined>();
    mount(
      {
        schemaId: 'preview_duration_choice',
        schemaVersion: 1,
        ...ENGLISH,
        fields: [
          {
            fieldId: 'f_wait',
            primitive: 'duration',
            control: 'select',
            unit: 'hours',
            labelKey: 'field.f_wait',
            options: [
              { code: 1, labelKey: 'option.one_hour' },
              { code: 2, labelKey: 'option.two_hours' },
            ],
          },
        ],
        layout: [{ kind: 'field', fieldId: 'f_wait' }],
        messages: {
          'field.f_wait': { en: 'Wait' },
          'option.one_hour': { en: 'One hour' },
          'option.two_hours': { en: 'Two hours' },
        },
      },
      {},
      (fieldId, value) => written.set(fieldId, value),
    );

    await user.selectOptions(screen.getByLabelText('Wait'), '2');

    expect(screen.getByLabelText('Wait')).toHaveProperty('value', '2');
    expect(written.get('f_wait')).toEqual({ amount: 2, unit: 'hours' });
    expect(screen.queryByText(studioCopy('en').form.writeRefused())).toBeNull();
  });

  it('binds a signature to a covered member of a nested record', () => {
    const container = mount(
      {
        schemaId: 'preview_nested_signature',
        schemaVersion: 1,
        ...ENGLISH,
        fields: [
          {
            fieldId: 'f_details',
            primitive: 'record',
            labelKey: 'field.f_details',
            fields: [
              {
                fieldId: 'f_street',
                primitive: 'string',
                control: 'text',
                labelKey: 'field.f_street',
              },
            ],
          },
          {
            fieldId: 'f_signature',
            primitive: 'signature_ref',
            control: 'signature_capture',
            covers: ['f_street'],
            labelKey: 'field.f_signature',
          },
        ],
        layout: [
          { kind: 'field', fieldId: 'f_details' },
          { kind: 'field', fieldId: 'f_signature' },
        ],
        rules: [
          {
            ruleId: 'r_verify_signature',
            kind: 'validate',
            scope: 'record',
            evaluateOn: 'client',
            severity: 'block',
            messageKey: 'rule.r_verify_signature',
            expr: 'digest([f_details.f_street], context.schema_version) == f_signature.dataHash',
          },
        ],
        messages: {
          'field.f_details': { en: 'Details' },
          'field.f_street': { en: 'Street' },
          'field.f_signature': { en: 'Signature' },
          'rule.r_verify_signature': { en: 'The signature does not bind this record.' },
        },
      },
      { f_details: { f_street: 'Main St' } },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign Signature' }));

    expect(screen.queryByText('The signature does not bind this record.')).toBeNull();
    expect(container.querySelector('[data-preview-ready="true"]')).not.toBeNull();
  });

  it('does not capture a signature while one of its covered values is absent', () => {
    const written = new Map<string, WireValue | undefined>();
    const container = mount(signatureFixture(), {}, (fieldId, value) =>
      written.set(fieldId, value),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign Signature' }));

    expect(
      container.querySelector('[data-preview-binding="f_signature"] output')?.textContent,
    ).toBe('\u2014');
    expect(written.has('f_signature')).toBe(false);
    expect(container.textContent).toContain(studioCopy('en').form.writeRefused());
  });

  it('captures a media type admitted by an extension-only declaration', () => {
    const container = mount({
      schemaId: 'preview_media_extension',
      schemaVersion: 1,
      ...ENGLISH,
      fields: [
        {
          fieldId: 'f_photo',
          primitive: 'media_ref',
          control: 'media_capture',
          accept: ['.png'],
          labelKey: 'field.f_photo',
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_photo' }],
      messages: { 'field.f_photo': { en: 'Photo' } },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Attach file' }));

    expect(container.querySelector('[data-preview-binding="f_photo"] output')?.textContent).toBe(
      studioCopy('en').form.mediaTypeName('image/png'),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('announces a refused write instead of throwing out of the control', () => {
    // A computed value is the writer's, so the binding refuses a user write. The control must
    // say so beside itself rather than letting WriteRefusedError escape a DOM handler.
    const container = mount(computedFixture());
    const control = screen.getByLabelText('Total');
    expect(() => {
      fireEvent.change(control, { target: { value: '10' } });
    }).not.toThrow();
    expect(container.textContent).toContain(studioCopy('en').form.writeRefused());
  });

  it('signs the record as it stands, reports it, and clears the captured signature', () => {
    const written = new Map<string, WireValue | undefined>();
    const container = mount(signatureFixture(), { f_reference: 'A-14' }, (fieldId, value) =>
      written.set(fieldId, value),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sign Signature' }));

    const output = container.querySelector('[data-preview-binding="f_signature"] output');
    expect(output?.textContent).toContain('Signed');
    expect(output?.textContent).toContain('1');
    // The signature the engine accepted binds the coverage its declaration states, and the draft
    // the studio captures holds it: a write the capture never hears is a form that loses it.
    expect(written.get('f_signature')).toMatchObject({
      status: 'SIGNED',
      coveredTargets: [{ fieldId: 'f_reference' }],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Clear Signature' }));
    expect(
      container.querySelector('[data-preview-binding="f_signature"] output')?.textContent,
    ).toBe('\u2014');
    expect(written.get('f_signature')).toBeUndefined();
  });
});

describe('the preview’s callouts', () => {
  it('paints each declared tone on the note it belongs to', () => {
    const container = mount(calloutFixture());
    const tones = [...container.querySelectorAll('[data-studio-preview] aside[role="note"]')].map(
      (note) => note.getAttribute('data-tone'),
    );
    expect(tones).toEqual(['info', 'warning', 'danger', 'success']);
  });
});

/** One binding's wrapper, by the field the tile minted. */
function bindingOf(container: HTMLElement, fieldId: string | undefined): HTMLElement | null {
  if (fieldId === undefined) return null;
  return container.querySelector(`[data-preview-binding="${fieldId}"]`);
}

/** The interaction one tray shape answers: a value, a choice, a capture or a scan. */
function interact(id: TrayItemId, binding: HTMLElement): void {
  switch (id) {
    case 'short_text':
    case 'long_text':
      typeInto(binding, 'hello');
      return;
    case 'number':
      typeInto(binding, '12.5');
      return;
    case 'whole_number':
      typeInto(binding, '3');
      return;
    case 'percentage':
      typeInto(binding, '12.5');
      return;
    case 'money':
      typeInto(binding, '12.34');
      return;
    case 'date':
      typeInto(binding, '2026-05-01');
      return;
    case 'date_time':
      // A datetime-local input normalises the entry to the canonical instant, so the control's
      // own text is the assertion's business elsewhere: writing the value is what is proved here.
      fireEvent.change(requiredInput(binding), { target: { value: '2026-05-01T10:00' } });
      return;
    case 'rating':
      choose(binding, '3');
      return;
    case 'single_choice':
      choose(binding, 'option_1');
      return;
    case 'time_window':
      choose(binding, 'slot_morning');
      return;
    case 'yes_no':
      fireEvent.click(requiredInput(binding));
      return;
    case 'multiple_choice':
      chooseMany(binding, 'option_1');
      return;
    case 'list_text':
      typeInto(binding, 'first');
      fireEvent.click(within(binding).getByRole('button', { name: 'Add' }));
      expect(binding.textContent).toContain('first');
      return;
    case 'photo':
    case 'audio_recording':
      fireEvent.click(within(binding).getByRole('button', { name: 'Attach file' }));
      expect(binding.querySelector('output')?.textContent).not.toBe('\u2014');
      return;
    case 'photos':
      fireEvent.click(within(binding).getByRole('button', { name: 'Attach file' }));
      expect(binding.querySelector('ul[data-preview-media-list] li')).not.toBeNull();
      return;
    case 'barcode':
      fireEvent.click(within(binding).getByRole('button', { name: /^Scan barcode/ }));
      expect(requiredInput(binding)).toHaveProperty('value', 'TRF-2026-0142');
      return;
    case 'table':
    case 'section':
    case 'group':
    case 'page':
      throw new Error(`${id} is a layout tile, not a question`);
  }
}

/** The one control a shape expects inside its binding. */
function requiredInput(binding: HTMLElement): HTMLInputElement {
  const input = binding.querySelector('input');
  if (input === null) throw new Error('the binding painted no input');
  return input;
}

/** Typing into the first input or textarea a binding paints. */
function typeInto(binding: HTMLElement, value: string): void {
  const control = binding.querySelector('input, textarea');
  if (control === null) throw new Error('the binding painted no text control');
  fireEvent.change(control, { target: { value } });
  expect((control as HTMLInputElement).value).toBe(value);
}

/** Choosing one option of a single-choice control. */
function choose(binding: HTMLElement, value: string): void {
  const select = binding.querySelector('select');
  if (select === null) throw new Error('the binding painted no select');
  fireEvent.change(select, { target: { value } });
  expect((select as HTMLSelectElement).value).toBe(value);
}

/** Selecting one option of a multi-select, which a DOM change alone does not perform. */
function chooseMany(binding: HTMLElement, value: string): void {
  const select = binding.querySelector<HTMLSelectElement>('select');
  if (select === null) throw new Error('the binding painted no select');
  const option = select.querySelector<HTMLOptionElement>(`option[value="${value}"]`);
  if (option === null) throw new Error(`the select offers no ${value}`);
  option.selected = true;
  fireEvent.change(select);
  expect([...select.selectedOptions].map((entry) => entry.value)).toEqual([value]);
}

/** A form with a required quantity and, for one case, a record-scoped reason as well. */
function requiredFixture(options: { readonly record?: boolean } = {}): AuthoringDocument {
  return {
    schemaId: 'preview_required',
    schemaVersion: 1,
    ...ENGLISH,
    fields: [
      {
        fieldId: 'f_quantity',
        primitive: 'integer',
        control: 'integer',
        labelKey: 'field.f_quantity',
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'layout.section',
        children: [{ kind: 'field', fieldId: 'f_quantity' }],
      },
    ],
    rules: [
      {
        ruleId: 'r_quantity_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_quantity',
        evaluateOn: 'client',
        expr: 'true',
      },
      ...(options.record === true
        ? [
            {
              ruleId: 'r_record_closed',
              kind: 'validate' as const,
              scope: 'record' as const,
              evaluateOn: 'client' as const,
              severity: 'block' as const,
              messageKey: 'rule.r_record_closed',
              expr: 'false',
            },
          ]
        : []),
    ],
    messages: {
      'field.f_quantity': { en: 'Quantity' },
      'layout.section': { en: 'Request' },
      ...(options.record === true
        ? { 'rule.r_record_closed': { en: 'This record is closed.' } }
        : {}),
    },
  };
}

/** A warning-severity check: painted, but never an invalid control. */
function warnFixture(): AuthoringDocument {
  return {
    schemaId: 'preview_warning',
    schemaVersion: 1,
    ...ENGLISH,
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'textarea', labelKey: 'field.f_note' },
    ],
    layout: [{ kind: 'field', fieldId: 'f_note' }],
    rules: [
      {
        ruleId: 'r_long_note',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        evaluateOn: 'client',
        severity: 'warn',
        messageKey: 'rule.r_long_note',
        expr: 'len(f_note) <= 5',
      },
    ],
    messages: {
      'field.f_note': { en: 'Note' },
      'rule.r_long_note': { en: 'A long note delays the review.' },
    },
  };
}

/** A control the pane does not paint, with a rule that fails on it. */
function hostControlFixture(): AuthoringDocument {
  return {
    schemaId: 'preview_host_control',
    schemaVersion: 1,
    ...ENGLISH,
    fields: [
      { fieldId: 'f_flag', primitive: 'string', control: 'checkbox', labelKey: 'field.f_flag' },
    ],
    layout: [{ kind: 'field', fieldId: 'f_flag' }],
    rules: [
      {
        ruleId: 'r_flag_present',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_flag',
        evaluateOn: 'client',
        messageKey: 'rule.r_flag_present',
        expr: 'true',
      },
    ],
    messages: {
      'field.f_flag': { en: 'Flag' },
      'rule.r_flag_present': { en: 'Give the flag a value.' },
    },
  };
}

/** A value a writer owns, so a control that edits it is refused the write. */
function computedFixture(): AuthoringDocument {
  return {
    schemaId: 'preview_computed',
    schemaVersion: 1,
    ...ENGLISH,
    fields: [
      { fieldId: 'f_input', primitive: 'integer', control: 'integer', labelKey: 'field.f_input' },
      { fieldId: 'f_total', primitive: 'integer', control: 'integer', labelKey: 'field.f_total' },
    ],
    layout: [
      { kind: 'field', fieldId: 'f_input' },
      { kind: 'field', fieldId: 'f_total' },
    ],
    rules: [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'f_input + 2',
      },
    ],
    messages: {
      'field.f_input': { en: 'Input' },
      'field.f_total': { en: 'Total' },
    },
  };
}

/** A signature over one question, and the question it binds. */
function signatureFixture(): AuthoringDocument {
  return {
    schemaId: 'preview_signature',
    schemaVersion: 1,
    ...ENGLISH,
    fields: [
      {
        fieldId: 'f_reference',
        primitive: 'string',
        control: 'text',
        labelKey: 'field.f_reference',
      },
      {
        fieldId: 'f_signature',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_reference'],
        labelKey: 'field.f_signature',
      },
    ],
    layout: [
      { kind: 'field', fieldId: 'f_reference' },
      { kind: 'field', fieldId: 'f_signature' },
    ],
    messages: {
      'field.f_reference': { en: 'Reference' },
      'field.f_signature': { en: 'Signature' },
    },
  };
}

/** One callout per tone the layout declares. */
function calloutFixture(): AuthoringDocument {
  return {
    schemaId: 'preview_callouts',
    schemaVersion: 1,
    ...ENGLISH,
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' }],
    layout: [
      { kind: 'field', fieldId: 'f_note' },
      { kind: 'callout', tone: 'info', textKey: 'callout.info' },
      { kind: 'callout', tone: 'warning', textKey: 'callout.warning' },
      { kind: 'callout', tone: 'danger', textKey: 'callout.danger' },
      { kind: 'callout', tone: 'success', textKey: 'callout.success' },
    ],
    messages: {
      'field.f_note': { en: 'Note' },
      'callout.info': { en: 'Information' },
      'callout.warning': { en: 'Take care' },
      'callout.danger': { en: 'Stop here' },
      'callout.success': { en: 'All good' },
    },
  };
}

/** The quoting fixture the repository already proves, whose gate blocks above its limit. */
function gateFixture(): AuthoringDocument {
  return {
    schemaId: 'preview_gate',
    schemaVersion: 1,
    ...ENGLISH,
    fields: [
      { fieldId: 'f_budget', primitive: 'integer', control: 'integer', labelKey: 'field.f_budget' },
    ],
    layout: [{ kind: 'field', fieldId: 'f_budget' }],
    rules: [
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'rule.r_gate',
        expr: 'f_budget <= 1000',
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_budget',
              expr: 'f_budget <= 1000',
              messageKey: 'gate.i_budget',
            },
          ],
        },
      },
    ],
    primaryGateId: 'r_gate',
    messages: {
      'field.f_budget': { en: 'Budget' },
      'rule.r_gate': { en: 'This request needs approval.' },
      'gate.i_budget': { en: 'Approval is needed above the limit.' },
    },
  };
}

/** One field and one check, so clearing the check can be observed on its own. */
function quantityCheckFixture(): AuthoringDocument {
  return {
    schemaId: 'preview_quantity_check',
    schemaVersion: 1,
    ...ENGLISH,
    fields: [
      {
        fieldId: 'f_quantity',
        primitive: 'integer',
        control: 'integer',
        labelKey: 'field.f_quantity',
      },
    ],
    layout: [{ kind: 'field', fieldId: 'f_quantity' }],
    rules: [
      {
        ruleId: 'r_quantity',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_quantity',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'rule.r_quantity',
        expr: 'f_quantity >= 1',
      },
    ],
    messages: {
      'field.f_quantity': { en: 'Quantity' },
      'rule.r_quantity': { en: 'The quantity must be at least one.' },
    },
  };
}

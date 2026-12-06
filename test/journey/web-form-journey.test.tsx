// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  FormProvider,
  fieldDomId,
  seededIdFactory,
  useField,
  useForm,
  useFormState,
} from '@azx-pbc/axiom-react';
import type { AccessOverlay, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { ControlComponentProps, FormCopy } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * One real journey through the published doors: an authored document is compiled, the
 * reference web renderer paints it, a person fills it, is refused, repairs the values and
 * submits, and the host receives the record and the verdict the document promised.
 *
 * Nothing here imports the store, the engine or a compiler internal. Every assertion is a
 * label, a role, an `aria-*` relation, visible text, or the two facts a host receives: the
 * exported record and `verdict`.
 */

const ID_PREFIX = 'journey';

const MESSAGES: Record<string, { readonly en: string }> = {
  'form.title': { en: 'Field service order' },
  'layout.details': { en: 'Order details' },
  'layout.lines': { en: 'Line items' },
  'field.reference': { en: 'Reference' },
  'field.budget': { en: 'Budget' },
  'field.area': { en: 'Area' },
  'field.start': { en: 'Start date' },
  'field.category': { en: 'Category' },
  'field.has_extra': { en: 'Add an additional requirement' },
  'field.extra_note': { en: 'Additional note' },
  'field.lines': { en: 'Line items' },
  'field.qty': { en: 'Quantity' },
  'field.unit_price': { en: 'Unit price' },
  'field.line_total': { en: 'Line total' },
  'field.grand_total': { en: 'Grand total' },
  'option.category.alpha': { en: 'Alpha' },
  'option.category.beta': { en: 'Beta' },
  'option.category.gamma': { en: 'Gamma' },
  'validate.reference_required': { en: 'REFERENCE_REQUIRED: Enter a reference.' },
  'validate.reference_min': {
    en: 'TEXT_MIN_LENGTH: Enter at least 3 characters for the reference.',
  },
  'validate.budget_required': { en: 'BUDGET_REQUIRED: Enter a budget.' },
  'validate.area_required': { en: 'AREA_REQUIRED: Enter an amount of area.' },
  'validate.area_min': { en: 'QUANTITY_MINIMUM: Enter at least 1 of the measured area.' },
  'validate.start_required': { en: 'START_REQUIRED: Choose a start date.' },
  'validate.start_min': { en: 'DATE_MINIMUM: Choose a start date on or after 2026-01-01.' },
  'validate.category_required': { en: 'CATEGORY_REQUIRED: Choose a category.' },
  'validate.extra_required': { en: 'EXTRA_REQUIRED: Describe the additional requirement.' },
  'validate.qty_required': { en: 'LINE_QUANTITY_REQUIRED: Every line needs a quantity.' },
  'validate.unit_price_required': { en: 'LINE_PRICE_REQUIRED: Every line needs a unit price.' },
  'validate.lines_complete': {
    en: 'LINE_ITEMS_INCOMPLETE: Every line needs a quantity and a unit price.',
  },
  'validate.total_target': {
    en: 'TOTAL_TARGET: The line total must come to exactly AUD 350.00; adjust a unit price or quantity.',
  },
  'gate.order': { en: 'The order is not ready to submit.' },
  'gate.required': { en: 'A required value is missing.' },
  'gate.values': { en: 'A value is outside its declared bound or the total misses its target.' },
  'gate.lines': { en: 'A line is incomplete.' },
};

function translate(key: string): string {
  return MESSAGES[key]?.en ?? key;
}

const DOCUMENT = {
  schemaId: 's_field_service_order',
  schemaVersion: 1,
  exprVersion: 1,
  titleKey: 'form.title',
  primaryGateId: 'r_gate_order',
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_reference',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.reference',
      required: true,
      requiredMessageKey: 'validate.reference_required',
      minLength: 3,
      minLengthMessageKey: 'validate.reference_min',
    },
    {
      fieldId: 'f_budget',
      primitive: 'money',
      control: 'money',
      currency: 'AUD',
      scale: 2,
      labelKey: 'field.budget',
      required: true,
      requiredMessageKey: 'validate.budget_required',
    },
    {
      fieldId: 'f_area',
      primitive: 'quantity',
      control: 'quantity',
      units: ['sqm', 'lm'],
      scale: 2,
      labelKey: 'field.area',
      required: true,
      requiredMessageKey: 'validate.area_required',
    },
    {
      fieldId: 'f_start',
      primitive: 'date',
      control: 'date',
      labelKey: 'field.start',
      required: true,
      requiredMessageKey: 'validate.start_required',
      minimum: '2026-01-01',
      minimumMessageKey: 'validate.start_min',
    },
    {
      fieldId: 'f_category',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.category',
      required: true,
      requiredMessageKey: 'validate.category_required',
      options: [
        { code: 'alpha', labelKey: 'option.category.alpha' },
        { code: 'beta', labelKey: 'option.category.beta' },
        { code: 'gamma', labelKey: 'option.category.gamma' },
      ],
    },
    {
      fieldId: 'f_has_extra',
      primitive: 'boolean',
      control: 'switch',
      labelKey: 'field.has_extra',
    },
    {
      fieldId: 'f_extra_note',
      primitive: 'string',
      control: 'textarea',
      labelKey: 'field.extra_note',
      onHide: 'exclude',
    },
    {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      minItems: 1,
      labelKey: 'field.lines',
      fields: [
        {
          fieldId: 'f_qty',
          primitive: 'quantity',
          control: 'quantity',
          units: ['each'],
          scale: 0,
          labelKey: 'field.qty',
          required: true,
          requiredMessageKey: 'validate.qty_required',
        },
        {
          fieldId: 'f_unit_price',
          primitive: 'money',
          control: 'money',
          currency: 'AUD',
          scale: 2,
          labelKey: 'field.unit_price',
          required: true,
          requiredMessageKey: 'validate.unit_price_required',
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
      fieldId: 'f_grand_total',
      primitive: 'money',
      control: 'money',
      currency: 'AUD',
      scale: 2,
      labelKey: 'field.grand_total',
    },
  ],
  rules: [
    {
      ruleId: 'r_extra_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_extra_note',
      evaluateOn: 'client',
      expr: 'present(f_has_extra) and f_has_extra == true',
    },
    {
      ruleId: 'r_extra_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_extra_note',
      evaluateOn: 'client',
      messageKey: 'validate.extra_required',
      expr: 'present(f_has_extra) and f_has_extra == true',
    },
    {
      ruleId: 'r_area_minimum',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_area',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.area_min',
      expr: 'to_decimal(f_area.value) >= decimal "1"',
    },
    {
      ruleId: 'r_line_total',
      kind: 'compute',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_total',
      evaluateOn: 'client',
      expr: 'money_from_minor(to_decimal($it.f_qty.value) * money_minor($it.f_unit_price), "AUD", 2, "half_up")',
    },
    {
      ruleId: 'r_grand_total',
      kind: 'compute',
      scope: 'record',
      fieldId: 'f_grand_total',
      evaluateOn: 'client',
      expr: 'sum(l in f_lines: l.f_line_total)',
    },
    {
      ruleId: 'r_total_target',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_grand_total',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.total_target',
      expr: 'f_grand_total == money "350.00" "AUD"',
    },
    {
      ruleId: 'r_lines_complete',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.lines_complete',
      expr: 'len(f_lines) > 0 and all(l in f_lines: present(l.f_qty) and present(l.f_unit_price))',
    },
    {
      ruleId: 'r_gate_order',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'gate.order',
      expr: 'true',
      gate: {
        hard: true,
        items: [
          {
            itemId: 'g_required',
            messageKey: 'gate.required',
            expr: 'rule_ok("r_f_reference_required") and rule_ok("r_f_budget_required") and rule_ok("r_f_area_required") and rule_ok("r_f_start_required") and rule_ok("r_f_category_required") and rule_ok("r_extra_required")',
          },
          {
            itemId: 'g_values',
            messageKey: 'gate.values',
            expr: 'rule_ok("r_f_reference_min_length") and rule_ok("r_area_minimum") and rule_ok("r_f_start_minimum") and rule_ok("r_total_target")',
          },
          { itemId: 'g_lines', messageKey: 'gate.lines', expr: 'rule_ok("r_lines_complete")' },
        ],
      },
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.details',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_reference', colSpan: 1 },
        { kind: 'field', fieldId: 'f_budget', colSpan: 1 },
        { kind: 'field', fieldId: 'f_area', colSpan: 1 },
        { kind: 'field', fieldId: 'f_start', colSpan: 1 },
        { kind: 'field', fieldId: 'f_category', colSpan: 1 },
        { kind: 'field', fieldId: 'f_has_extra', colSpan: 1 },
        { kind: 'field', fieldId: 'f_extra_note', colSpan: 1 },
      ],
    },
    {
      kind: 'section',
      titleKey: 'layout.lines',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_lines', colSpan: 1 },
        { kind: 'field', fieldId: 'f_grand_total', colSpan: 1 },
      ],
    },
  ],
  messages: MESSAGES,
};

const COMPILED = compile(JSON.stringify(DOCUMENT), { target: 'client' });
if (!COMPILED.ok) {
  throw new Error(
    `the journey document did not compile: ${COMPILED.diagnostics
      .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
      .join('; ')}`,
  );
}
const SCHEMA: CompiledSchema = COMPILED.schema;

const OPEN_ACCESS: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };
const REVOKE_NOTE: AccessOverlay = {
  accessVersion: 2,
  defaultAccess: 'read_write',
  rules: [{ kind: 'exact', match: 'f_extra_note', access: 'read_only' }],
};

const BASE_COPY = formCopy('en');
/** The host adds the stable buffer reason code to the sentence, so a reader sees the repair. */
const COPY: FormCopy = {
  ...BASE_COPY,
  buffer: (reason, params) => `${reason}: ${BASE_COPY.buffer(reason, params)}`,
};

/** A managed control: it keeps a draft, writes on blur, and refuses rather than throws. */
function ManagedNote({
  controlId,
  errorId,
  value,
  setValue,
  error,
  required,
  readOnly,
}: ControlComponentProps): ReactElement {
  const [draft, setDraft] = useState(typeof value === 'string' ? value : '');
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const refusalId = `${controlId}-refusal`;
  const describedBy = [
    error === undefined ? undefined : errorId,
    refusal === undefined ? undefined : refusalId,
  ]
    .filter((id) => id !== undefined)
    .join(' ');
  const commit = (): void => {
    if (readOnly) {
      setRefusal('ACCESS_READ_ONLY: The note was not saved.');
      return;
    }
    setValue(draft === '' ? null : draft);
    setRefusal(undefined);
  };
  return (
    <div data-testid="managed-note">
      <input
        id={controlId}
        type="text"
        aria-label="Managed note"
        aria-required={required}
        aria-invalid={error !== undefined || refusal !== undefined}
        {...(describedBy === '' ? {} : { 'aria-describedby': describedBy })}
        readOnly={readOnly}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          setRefusal(undefined);
        }}
        onBlur={commit}
      />
      {error === undefined ? null : <p data-testid="managed-note-error">{error.kind}</p>}
      {refusal === undefined ? null : (
        <p id={refusalId} data-testid="managed-note-refusal">
          {refusal}
        </p>
      )}
    </div>
  );
}

interface SubmissionCapture {
  values?: Readonly<Record<string, unknown>>;
}

/** The host's own chrome: a submit button, the verdict, and the note the record holds. */
function Host({
  submission,
  onRevoke,
}: {
  readonly submission: SubmissionCapture;
  readonly onRevoke: () => void;
}): ReactElement {
  const form = useForm();
  const summary = useFormState();
  const note = useField('f_extra_note');
  const handled = useRef(0);
  useEffect(() => {
    if (summary.submitCount === handled.current) return;
    handled.current = summary.submitCount;
    if (summary.verdict === 'SUBMIT') return;
    const key = summary.firstErrorBindingKey;
    if (key !== undefined) document.getElementById(fieldDomId(ID_PREFIX, key))?.focus();
  }, [summary]);
  return (
    <>
      <output data-testid="verdict">{summary.verdict}</output>
      <output data-testid="note-value">{typeof note.value === 'string' ? note.value : ''}</output>
      <button
        type="button"
        onClick={() => {
          void form.handleSubmit((values) => {
            submission.values = values;
          });
        }}
      >
        Submit order
      </button>
      <button type="button" onClick={onRevoke}>
        Revoke note write
      </button>
    </>
  );
}

interface MountOptions {
  readonly initialValues?: Readonly<Record<string, WireValue>>;
  readonly showErrors?: 'always' | 'submit';
}

/** The host re-renders the live access prop, which is the documented way to revoke a write. */
function Journey({
  submission,
  initialValues,
  showErrors,
}: {
  readonly submission: SubmissionCapture;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly showErrors: 'always' | 'submit';
}): ReactElement {
  const [overlay, setOverlay] = useState<AccessOverlay>(OPEN_ACCESS);
  return (
    <FormProvider
      compiled={SCHEMA}
      initialValues={initialValues}
      overlay={overlay}
      idPrefix={ID_PREFIX}
      idFactory={seededIdFactory(ID_PREFIX)}
      showErrors={showErrors}
      env={{ recordDate: '2026-11-25' }}
    >
      <Host submission={submission} onRevoke={() => setOverlay(REVOKE_NOTE)} />
      <RenderedForm
        fields={SCHEMA.fields}
        translate={translate}
        components={{ textarea: ManagedNote }}
      />
    </FormProvider>
  );
}

function mount({
  initialValues = {},
  showErrors = 'submit',
}: MountOptions = {}): SubmissionCapture {
  const submission: SubmissionCapture = {};
  render(
    <FormCopyContext.Provider value={COPY}>
      <Journey submission={submission} initialValues={initialValues} showErrors={showErrors} />
    </FormCopyContext.Provider>,
  );
  return submission;
}

function enter(element: HTMLElement, text: string): void {
  fireEvent.change(element, { target: { value: text } });
  fireEvent.blur(element);
}

function rows(): readonly HTMLElement[] {
  return within(screen.getByRole('group', { name: 'Line items' })).getAllByRole('listitem');
}

function outputText(label: RegExp): string {
  return screen.getByLabelText(label).textContent ?? '';
}

const ROW = (qty: string, minor: string): Record<string, WireValue> => ({
  f_qty: { value: qty, unit: 'each' },
  f_unit_price: { minor, currency: 'AUD', scale: 2 },
});

describe('a person completes a compiled order form', () => {
  it('renders every default control, the custom slot, and no announcement yet', () => {
    mount({ initialValues: { f_has_extra: true } });
    expect(screen.getByLabelText(/^Reference/)).toBeTruthy();
    expect(screen.getByLabelText(/^Budget/)).toBeTruthy();
    expect(screen.getByLabelText('Area, amount')).toBeTruthy();
    expect(screen.getByLabelText(/^Start date/)).toBeTruthy();
    expect(screen.getByLabelText(/^Category/)).toBeTruthy();
    expect(screen.getByLabelText(/^Add an additional requirement/)).toBeTruthy();
    expect(screen.getAllByText('Line items').length).toBeGreaterThan(0);
    expect(screen.getByTestId('managed-note')).toBeTruthy();
    // Nothing is invalid and nothing is announced before a submit.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0);
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
  });

  it('blocks an empty submit, paints the required errors, and focuses the first invalid control', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Submit order' }));
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
    const required: readonly [RegExp, string][] = [
      // The artifact's own sentence is painted, not the host's generic one: each field
      // declares `requiredMessageKey`, and the control must honour it.
      [/^Reference/, 'REFERENCE_REQUIRED: Enter a reference.'],
      [/^Budget/, 'BUDGET_REQUIRED: Enter a budget.'],
      [/Area, amount/, 'AREA_REQUIRED: Enter an amount of area.'],
      [/^Start date/, 'START_REQUIRED: Choose a start date.'],
      [/^Category/, 'CATEGORY_REQUIRED: Choose a category.'],
    ];
    for (const [label, message] of required) {
      const control = screen.getByLabelText(label);
      expect(control.getAttribute('aria-invalid'), label.source).toBe('true');
      const described = (control.getAttribute('aria-describedby') ?? '').split(/\s+/);
      const text = described.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
      expect(text, label.source).toContain(message);
    }
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^Reference/)));
  });

  it('states a distinct code and repair for each bad value', () => {
    mount({ showErrors: 'always' });
    enter(screen.getByLabelText(/^Reference/), 'ab');
    expect(screen.getByText(/TEXT_MIN_LENGTH/).textContent).toContain('at least 3 characters');

    enter(screen.getByLabelText(/^Budget/), '12.345');
    expect(screen.getByText(/buffer\.money\.scale_exceeded/).textContent).toContain(
      'at most 2 decimal places',
    );

    enter(screen.getByLabelText('Area, amount'), '0.5');
    expect(screen.getByText(/QUANTITY_MINIMUM/).textContent).toContain('at least 1');

    enter(screen.getByLabelText(/^Start date/), '2025-12-31');
    expect(screen.getByText(/DATE_MINIMUM/).textContent).toContain('on or after 2026-01-01');
  });

  it('makes the revealed note required and removes both field and error when hidden', () => {
    mount();
    expect(screen.queryByLabelText('Managed note')).toBeNull();
    fireEvent.click(screen.getByLabelText(/^Add an additional requirement/));
    expect(screen.getByLabelText('Managed note')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Submit order' }));
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
    expect(screen.getByTestId('managed-note-error').textContent).toBe('required');
    expect(screen.getByText('EXTRA_REQUIRED: Describe the additional requirement.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/^Add an additional requirement/));
    expect(screen.queryByLabelText('Managed note')).toBeNull();
    expect(screen.queryByText('EXTRA_REQUIRED: Describe the additional requirement.')).toBeNull();
  });

  it('computes a line total, falls the grand total back on removal, and names an incomplete row', async () => {
    mount({ initialValues: { f_lines: [ROW('1', '10000')] } });
    expect(outputText(/^Grand total/)).toBe('$100.00');
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    const second = rows()[1];
    if (second === undefined) throw new Error('the second row did not appear');
    expect(within(second).getByRole('group', { name: /^Row 2/ })).toBeTruthy();
    enter(within(second).getByLabelText('Quantity, amount'), '2');
    enter(within(second).getByLabelText(/^Unit price/), '50.00');
    await waitFor(() =>
      expect(within(second).getByLabelText(/^Line total/).textContent).toBe('$100.00'),
    );
    expect(outputText(/^Grand total/)).toBe('$200.00');
    fireEvent.click(within(second).getByRole('button', { name: /Remove row/ }));
    expect(rows()).toHaveLength(1);
    expect(outputText(/^Grand total/)).toBe('$100.00');

    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit order' }));
    const incomplete = rows()[1];
    if (incomplete === undefined) throw new Error('the incomplete row did not appear');
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
    const blockedRow = within(incomplete).getByRole('group', { name: /^Row 2/ });
    expect(
      within(blockedRow).getByText('LINE_QUANTITY_REQUIRED: Every line needs a quantity.'),
    ).toBeTruthy();
  });

  it('fixes every value, submits through the form, and exports the promised record', async () => {
    const submission = mount({ initialValues: { f_lines: [] } });
    enter(screen.getByLabelText(/^Reference/), 'REF-1');
    enter(screen.getByLabelText(/^Budget/), '500.00');
    enter(screen.getByLabelText('Area, amount'), '2');
    enter(screen.getByLabelText(/^Start date/), '2026-02-01');
    fireEvent.change(screen.getByLabelText(/^Category/), { target: { value: 'alpha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    const line = rows()[0];
    if (line === undefined) throw new Error('the line did not appear');
    enter(within(line).getByLabelText('Quantity, amount'), '2');
    enter(within(line).getByLabelText(/^Unit price/), '175.00');
    await waitFor(() => expect(outputText(/^Grand total/)).toBe('$350.00'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit order' }));
    await waitFor(() => expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT'));
    expect(submission.values).toEqual({
      f_reference: 'REF-1',
      f_budget: { minor: '50000', currency: 'AUD', scale: 2 },
      f_area: { value: '2', unit: 'sqm' },
      f_start: '2026-02-01',
      f_category: 'alpha',
      f_lines: [
        {
          f_qty: { value: '2', unit: 'each' },
          f_unit_price: { minor: '17500', currency: 'AUD', scale: 2 },
          f_line_total: { minor: '35000', currency: 'AUD', scale: 2 },
        },
      ],
      f_grand_total: { minor: '35000', currency: 'AUD', scale: 2 },
    });
  });

  it('writes the managed draft on blur, then refuses a revoked write without throwing', () => {
    mount({ initialValues: { f_has_extra: true }, showErrors: 'always' });
    const note = screen.getByLabelText('Managed note');
    expect(screen.getByTestId('managed-note-error').textContent).toBe('required');
    enter(note, 'Use the side gate');
    expect(screen.getByTestId('note-value').textContent).toBe('Use the side gate');
    expect(screen.queryByTestId('managed-note-error')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke note write' }));
    const revoked = screen.getByLabelText('Managed note');
    if (!(revoked instanceof HTMLInputElement))
      throw new Error('the custom control is not an input');
    expect(revoked.readOnly).toBe(true);
    enter(revoked, 'Changed after revoke');
    expect(screen.getByTestId('managed-note-refusal').textContent).toContain('ACCESS_READ_ONLY');
    expect(screen.getByTestId('note-value').textContent).toBe('Use the side gate');
  });
});

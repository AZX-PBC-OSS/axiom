// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type { CompiledField, CompiledRule, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';
import { FormProvider, fieldErrorId, seededIdFactory } from '@azx-pbc/axiom-react';
import { RenderedForm } from '@azx-pbc/axiom-web';
import type { ControlComponentProps } from '@azx-pbc/axiom-web';
import { message } from './compiled-message.js';

afterEach(cleanup);

/**
 * A host component replaces one default entry.
 *
 * The slot owns the markup and the ids: the adapter still paints the label, the hint and the
 * failure, and hands the component the same controlled facts the default entry reads. The test
 * uses a plain text input in place of the date picker and proves the wire value and the error
 * both survive the substitution.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

const FIELD: CompiledField = {
  fieldId: 'f_visit',
  primitive: 'date',
  control: 'date',
  labelKey: 'l.visit',
};

const REQUIRED: CompiledRule = {
  ruleId: 'r_visit_required',
  kind: 'required',
  scope: 'field',
  fieldId: 'f_visit',
  evaluateOn: 'client',
  expr: TRUE,
};

const SCHEMA: CompiledSchema = {
  schemaId: 'custom_slot',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [FIELD],
  rules: [REQUIRED],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_visit', colSpan: 1 }],
    },
  ],
  messages: {
    'l.visit': { en: message('Visit date') },
    'l.section': { en: message('Details') },
  },
};

const ADDRESS_FIELD: CompiledField = {
  fieldId: 'f_address',
  primitive: 'address',
  control: 'address',
  labelKey: 'l.address',
};

const ADDRESS_SCHEMA: CompiledSchema = {
  schemaId: 'custom_slot_address',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [ADDRESS_FIELD],
  rules: [],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_address', colSpan: 1 }],
    },
  ],
  messages: {
    'l.address': { en: message('Home address') },
    'l.section': { en: message('Details') },
  },
};

function CustomDate({
  controlId,
  errorId,
  required,
  value,
  setValue,
}: ControlComponentProps): ReactElement {
  return (
    <input
      id={controlId}
      type="text"
      aria-label="Custom date"
      aria-required={required}
      aria-describedby={errorId}
      value={typeof value === 'string' ? value : ''}
      onChange={(event) => setValue(event.target.value)}
    />
  );
}

function CustomBoolean({
  controlId,
  value,
  setValue,
  disabled,
  readOnly,
  mayWrite,
}: ControlComponentProps): ReactElement {
  return (
    <input
      id={controlId}
      type="checkbox"
      data-may-write={String(mayWrite)}
      checked={value === true}
      disabled={disabled}
      readOnly={readOnly}
      onChange={(event) => setValue(event.target.checked)}
    />
  );
}

/** A host address control that paints its own group caption, as a real design system would. */
function CustomAddress({ controlId, required }: ControlComponentProps): ReactElement {
  return (
    <fieldset id={controlId} data-custom-address="">
      <legend>Where the visit happened</legend>
      <input aria-label="Street" aria-required={required} />
    </fieldset>
  );
}

function booleanSchema(control: 'checkbox' | 'switch'): CompiledSchema {
  return {
    schemaId: `custom_slot_${control}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_agree',
        primitive: 'boolean',
        control,
        labelKey: 'l.visit',
      },
    ],
    rules: [
      {
        ruleId: 'r_agree_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_agree',
        evaluateOn: 'client',
        expr: TRUE,
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_agree', colSpan: 1 }],
      },
    ],
    ...(SCHEMA.messages === undefined ? {} : { messages: SCHEMA.messages }),
  };
}

describe('a host control slot', () => {
  it('renders the host component, writes its value and keeps the failure', () => {
    const { container } = render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_visit: null }}
        access={[{ fieldId: 'f_visit', access: 'read_write' }]}
        showErrors="always"
        idPrefix="slot"
      >
        <RenderedForm
          fields={SCHEMA.fields}
          translate={(key) => key}
          components={{ date: CustomDate }}
        />
      </FormProvider>,
    );
    const input = container.querySelector<HTMLInputElement>('#slot-f_visit');
    if (input === null) throw new Error('the slot painted no input');
    expect(input.getAttribute('aria-label')).toBe('Custom date');
    expect(input.getAttribute('aria-describedby')).toContain(fieldErrorId('slot', 'f_visit'));
    expect(container.querySelector(`[id="${fieldErrorId('slot', 'f_visit')}"]`)).not.toBeNull();
    fireEvent.change(input, { target: { value: '2026-09-01' } });
    expect(input.value).toBe('2026-09-01');
    // A control that paints no caption of its own keeps the adapter's label.
    expect(container.querySelector('label[for="slot-f_visit"]')?.textContent).toBe(
      'l.visit * required',
    );
  });

  it('leaves the group caption to a custom address control that paints its own legend', () => {
    const { container } = render(
      <FormProvider
        compiled={ADDRESS_SCHEMA}
        initialValues={{ f_address: null }}
        access={[{ fieldId: 'f_address', access: 'read_write' }]}
        showErrors="always"
        idPrefix="slot"
      >
        <RenderedForm
          fields={ADDRESS_SCHEMA.fields}
          translate={(key) => key}
          components={{ address: CustomAddress }}
        />
      </FormProvider>,
    );
    expect(container.querySelector('[data-custom-address]')).not.toBeNull();
    expect(container.querySelector('#slot-f_address legend')?.textContent).toBe(
      'Where the visit happened',
    );
    // The host control owns the caption, so a second `<label for>` would both duplicate it and
    // point at a fieldset, which is not labelable.
    expect(container.querySelector('label[for="slot-f_address"]')).toBeNull();
    expect(container.querySelector('label.ax-label')).toBeNull();
  });

  it('retains the accessible outer label for a custom address control when not writable and not readOnly', () => {
    const disabledAddressSchema: CompiledSchema = {
      ...ADDRESS_SCHEMA,
      schemaId: 'custom_slot_disabled_address',
      rules: [
        {
          ruleId: 'r_address_disabled',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_address',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    };
    function CustomAddressReadout({
      controlId,
      mayWrite,
      readOnly,
    }: ControlComponentProps): ReactElement {
      return (
        <output id={controlId} data-may-write={String(mayWrite)} data-read-only={String(readOnly)}>
          1 Test Street
        </output>
      );
    }
    const { container } = render(
      <FormProvider
        compiled={disabledAddressSchema}
        initialValues={{ f_address: null }}
        access={[{ fieldId: 'f_address', access: 'read_write' }]}
        showErrors="always"
        idPrefix="slot-disabled-addr"
      >
        <RenderedForm
          fields={disabledAddressSchema.fields}
          translate={(key) => key}
          components={{ address: CustomAddressReadout }}
        />
      </FormProvider>,
    );
    const output = container.querySelector('#slot-disabled-addr-f_address');
    expect(output?.getAttribute('data-may-write')).toBe('false');
    expect(output?.getAttribute('data-read-only')).toBe('false');
    const label = container.querySelector('label[for="slot-disabled-addr-f_address"]');
    expect(label?.textContent).toBe('l.address');
  });

  it('keeps the host component for a redacted value the access answer permits writing', () => {
    const { container } = render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{}}
        access={[{ fieldId: 'f_visit', access: 'read_write' }]}
        redacted={[{ fieldId: 'f_visit' }]}
        showErrors="always"
        idPrefix="slot"
      >
        <RenderedForm
          fields={SCHEMA.fields}
          translate={(key) => key}
          components={{ date: CustomDate }}
        />
      </FormProvider>,
    );
    const input = container.querySelector<HTMLInputElement>('#slot-f_visit');
    if (input === null) throw new Error('the redacted writable slot painted no input');
    // Redaction removes the server's value, not the host's chosen affordance for the write the
    // overlay still permits. The required mark is the server's handoff, not this reader's gap.
    expect(input.getAttribute('aria-label')).toBe('Custom date');
    expect(input.getAttribute('aria-required')).toBe('false');
    expect(container.querySelector('[data-deferred-note]')).not.toBeNull();
  });

  it('keeps a stored write-only value in its custom blind-write slot without disclosing it', () => {
    const { container } = render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_visit: '2026-08-31' }}
        access={[{ fieldId: 'f_visit', access: 'write_only' }]}
        redacted={[{ fieldId: 'f_visit' }]}
        showErrors="always"
        idPrefix="slot"
      >
        <RenderedForm
          fields={SCHEMA.fields}
          translate={(key) => key}
          components={{ date: CustomDate }}
        />
      </FormProvider>,
    );
    const input = container.querySelector<HTMLInputElement>('#slot-f_visit');
    if (input === null) throw new Error('the stored write-only value lost its custom slot');
    expect(input.value).toBe('');
    expect(container.textContent).not.toContain('2026-08-31');
    expect(container.querySelector('[data-deferred-note]')).not.toBeNull();

    fireEvent.change(input, { target: { value: '2026-09-02' } });

    expect(container.querySelector('#slot-f_visit')).toBe(input);
    expect(input.value).toBe('2026-09-02');
    expect(container.querySelector('[data-deferred-note]')).toBeNull();
  });

  it.each(['checkbox', 'switch'] as const)(
    'paints the field label associated with controlId for a replaced %s slot',
    (control) => {
      const schema = booleanSchema(control);
      const { container } = render(
        <FormProvider
          compiled={schema}
          initialValues={{ f_agree: false }}
          access={[{ fieldId: 'f_agree', access: 'read_write' }]}
          showErrors="always"
          idPrefix="slot"
        >
          <RenderedForm
            fields={schema.fields}
            translate={(key) => key}
            components={{ [control]: CustomBoolean }}
          />
        </FormProvider>,
      );
      const input = container.querySelector<HTMLInputElement>('#slot-f_agree');
      if (input === null) throw new Error(`the ${control} slot painted no input`);
      const label = container.querySelector<HTMLLabelElement>('label[for="slot-f_agree"]');
      if (label === null) throw new Error(`the ${control} slot painted no associated label`);
      expect(label.textContent).toBe('l.visit * required');
      expect(input.getAttribute('data-may-write')).toBe('true');
      fireEvent.click(input);
      expect(input.checked).toBe(true);
    },
  );

  it('exposes trySetValue so a custom control can observe refusals without throwing', () => {
    let refusalCode: string | undefined;
    function CustomSignature({
      controlId,
      mayWrite,
      trySetValue,
    }: ControlComponentProps): ReactElement {
      return (
        <button
          id={controlId}
          type="button"
          data-may-write={String(mayWrite)}
          onClick={() => {
            const outcome = trySetValue({ id: 'sig_1', status: 'CAPTURED' });
            refusalCode = outcome.outcome === 'refused' ? outcome.code : undefined;
          }}
        >
          Try sign
        </button>
      );
    }
    const sigSchema: CompiledSchema = {
      schemaId: 'custom_slot_signature',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          labelKey: 'l.visit',
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_sig', colSpan: 1 }],
        },
      ],
      ...(SCHEMA.messages === undefined ? {} : { messages: SCHEMA.messages }),
    };
    const { container } = render(
      <FormProvider
        compiled={sigSchema}
        initialValues={{ f_sig: null }}
        access={[{ fieldId: 'f_sig', access: 'read_write' }]}
        showErrors="always"
        idPrefix="slot"
      >
        <RenderedForm
          fields={sigSchema.fields}
          translate={(key) => key}
          components={{ signature_capture: CustomSignature }}
        />
      </FormProvider>,
    );
    const button = container.querySelector<HTMLButtonElement>('#slot-f_sig');
    if (button === null) throw new Error('the signature slot painted no button');
    expect(button.getAttribute('data-may-write')).toBe('false');
    expect(() => fireEvent.click(button)).not.toThrow();
    expect(refusalCode).toBe('ACCESS_DENIED');
  });

  it('tells a slot that a refused setValue is a refusal rather than a landed write', () => {
    let outcome: 'returned' | 'threw' = 'threw';
    function CustomSignature({
      controlId,
      mayWrite,
      setValue,
    }: ControlComponentProps): ReactElement {
      return (
        <button
          id={controlId}
          type="button"
          data-may-write={String(mayWrite)}
          onClick={() => {
            try {
              // A `signature_ref` is written by the host's ceremony, never by a user write, so
              // the binding refuses this; the slot's own `setValue` must not hide that.
              setValue({ id: 'sig_1', status: 'CAPTURED' });
              outcome = 'returned';
            } catch {
              outcome = 'threw';
            }
          }}
        >
          Sign
        </button>
      );
    }
    const schema: CompiledSchema = {
      schemaId: 'custom_slot_refused_write',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          labelKey: 'l.visit',
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_sig', colSpan: 1 }],
        },
      ],
      ...(SCHEMA.messages === undefined ? {} : { messages: SCHEMA.messages }),
    };
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_sig: null }}
        access={[{ fieldId: 'f_sig', access: 'read_write' }]}
        showErrors="always"
        idPrefix="slotrefused"
        idFactory={seededIdFactory('slotrefused')}
      >
        <RenderedForm
          fields={schema.fields}
          translate={(key) => key}
          components={{ signature_capture: CustomSignature }}
        />
      </FormProvider>,
    );
    const button = container.querySelector<HTMLButtonElement>('#slotrefused-f_sig');
    if (button === null) throw new Error('the signature slot painted no button');
    expect(button.getAttribute('data-may-write')).toBe('false');
    fireEvent.click(button);
    expect(outcome).toBe('threw');
  });
});

/** One call per render of the slot, so one control's repaint is observable. */
const onPaint = vi.fn();

function CountedText(props: ControlComponentProps): ReactElement {
  onPaint();
  return (
    <input
      id={props.controlId}
      type="text"
      value={typeof props.value === 'string' ? props.value : ''}
      onChange={(event) => props.setValue(event.target.value)}
    />
  );
}

/** A flat document of `count` text fields, with no compiler in the way. */
function wideSchema(count: number): CompiledSchema {
  const fields: CompiledField[] = Array.from({ length: count }, (_unused, index) => ({
    fieldId: `f_${String(index)}`,
    primitive: 'string',
    control: 'text',
    labelKey: 'l.value',
  }));
  return {
    schemaId: 'render_repaint_scope',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    layout: [
      {
        kind: 'section',
        titleKey: 'l.value',
        columns: 1,
        children: fields.map((field) => ({
          kind: 'field' as const,
          fieldId: field.fieldId,
          colSpan: 1,
        })),
      },
    ],
    messages: { 'l.value': { en: message('Value') } },
    locales: ['en'],
    defaultLocale: 'en',
  };
}

describe('a keystroke in a long form', () => {
  it('repaints one binding rather than the tree', () => {
    const schema = wideSchema(500);
    onPaint.mockClear();
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={Object.fromEntries(schema.fields.map((field) => [field.fieldId, '1']))}
        access={schema.fields.map((field) => ({
          fieldId: field.fieldId,
          access: 'read_write' as const,
        }))}
        idPrefix="wide"
        idFactory={seededIdFactory('wide')}
      >
        <RenderedForm
          fields={schema.fields}
          translate={(key) => key}
          components={{ text: CountedText }}
        />
      </FormProvider>,
    );
    expect(onPaint).toHaveBeenCalledTimes(500);
    onPaint.mockClear();

    const first = container.querySelector<HTMLInputElement>('#wide-f_0');
    if (first === null) throw new Error('no first control');
    fireEvent.change(first, { target: { value: '2' } });

    // The layout is built once and each control subscribes to its own binding: a long form does
    // not spend a reader's frame repainting controls whose values did not change.
    expect(onPaint).toHaveBeenCalledTimes(1);
    expect(first.value).toBe('2');
  });
});

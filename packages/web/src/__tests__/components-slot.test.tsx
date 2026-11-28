// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import type {
  CompiledField,
  CompiledMessage,
  CompiledRule,
  CompiledSchema,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, fieldErrorId } from '@azx-pbc/axiom-react';
import { RenderedForm } from '@azx-pbc/axiom-web';
import type { ControlComponentProps } from '@azx-pbc/axiom-web';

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

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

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
});

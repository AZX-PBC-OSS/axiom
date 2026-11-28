// @vitest-environment jsdom
import { FormProvider, useForm } from '@azx-pbc/axiom-react';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * A buffered entry announces that a submission is settling it.
 *
 * `BufferedEntry` builds its own attributes instead of spreading the shared ones every other
 * affordance uses, so it was the one control that stayed silent while `isSubmitting` was true.
 * A screen-reader user typing a money amount into a form whose server-tier checks are in flight
 * has no way to know the value is pending without this attribute.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const DOCUMENT: CompiledSchema = {
  schemaId: 'theme_buffered_busy',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_amount',
      primitive: 'money',
      control: 'money',
      currency: 'USD',
      scale: 2,
      labelKey: 'l.amount',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_amount', colSpan: 1 }],
    },
  ],
  rules: [
    {
      ruleId: 'r_amount_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      evaluateOn: 'server',
      severity: 'block',
      messageKey: 'm.amount_check',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
  ],
  messages: {
    'l.amount': { en: message('Amount') },
    'l.section': { en: message('Payment') },
    'm.amount_check': { en: message('The amount is being checked') },
  },
};

let settle: (() => void) | undefined;
let run: Promise<void> = Promise.resolve();

function Submit(): ReactElement {
  const form = useForm();
  return (
    <button
      type="button"
      onClick={() => {
        run = form.handleSubmit(
          () =>
            new Promise<void>((resolve) => {
              settle = resolve;
            }),
        );
      }}
    >
      Submit
    </button>
  );
}

describe('a buffered entry during a submission', () => {
  it('states aria-busy while the value is pending, and clears it after', async () => {
    render(
      <FormProvider
        compiled={DOCUMENT}
        initialValues={{ f_amount: null }}
        access={[{ fieldId: 'f_amount', access: 'read_write' }]}
        idPrefix="busy"
      >
        <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
        <Submit />
      </FormProvider>,
    );
    const input = document.querySelector('[data-binding="f_amount"] input');
    if (!(input instanceof HTMLInputElement)) throw new Error('no buffered input');
    expect(input.getAttribute('aria-busy')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(input.getAttribute('aria-busy')).toBe('true'));

    await act(async () => {
      settle?.();
      await run;
    });
    await waitFor(() => expect(input.getAttribute('aria-busy')).toBeNull());
  });
});

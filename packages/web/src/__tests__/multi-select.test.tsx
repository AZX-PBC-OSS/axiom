// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useForm } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * A multi-pick is a checkbox group.
 *
 * A native `<select multiple>` needs Ctrl/Cmd-click on desktop and has no usable affordance on
 * iOS. The group keeps the same binding, writes the options in declaration order rather than the
 * order the user ticked them, and carries the field's description and failure relations.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const DOCUMENT: CompiledSchema = {
  schemaId: 'shared_multi_select',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_channels',
      primitive: 'array',
      control: 'multiselect',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
      labelKey: 'l.channels',
      descriptionKey: 'l.channels_hint',
      options: [
        { code: 'email', labelKey: 'l.email' },
        { code: 'phone', labelKey: 'l.phone' },
        { code: 'sms', labelKey: 'l.sms' },
      ],
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_channels', colSpan: 1 }],
    },
  ],
  messages: {
    'l.section': { en: message('Contact') },
    'l.channels': { en: message('Contact channels') },
    'l.channels_hint': { en: message('Choose every channel we may use.') },
    'l.email': { en: message('Email') },
    'l.phone': { en: message('Phone') },
    'l.sms': { en: message('SMS') },
  },
};

const ACCESS = [{ fieldId: 'f_channels', access: 'read_write' as const }];

function mount(): { readonly handle: () => FormHandle } {
  let handle: FormHandle | undefined;
  function Capture(): ReactElement {
    handle = useForm();
    return <span />;
  }
  render(
    <FormProvider
      compiled={DOCUMENT}
      initialValues={{}}
      access={ACCESS}
      idPrefix="multi"
      idFactory={seededIdFactory('multi')}
    >
      <Capture />
      <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
    </FormProvider>,
  );
  return {
    handle: () => {
      if (handle === undefined) throw new Error('the handle never rendered');
      return handle;
    },
  };
}

function boxes(): readonly HTMLInputElement[] {
  return [
    ...document.querySelectorAll<HTMLInputElement>(
      '[data-binding="f_channels"] fieldset.ax-checklist input[type="checkbox"]',
    ),
  ];
}

describe('a multi-pick checkbox group', () => {
  it('writes the options in declaration order, not the click order', () => {
    const form = mount();
    const [email, phone, sms] = boxes();
    if (email === undefined || phone === undefined || sms === undefined) {
      throw new Error('the checkbox group did not render every option');
    }

    // Phone first, then email: the stored array is still declaration order.
    fireEvent.click(phone);
    fireEvent.click(email);
    expect(form.handle().getValues()['f_channels']).toEqual(['email', 'phone']);

    fireEvent.click(sms);
    expect(form.handle().getValues()['f_channels']).toEqual(['email', 'phone', 'sms']);
    fireEvent.click(email);
    expect(form.handle().getValues()['f_channels']).toEqual(['phone', 'sms']);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('keeps every box keyboard operable and described by the field', () => {
    mount();
    const [first] = boxes();
    if (first === undefined) throw new Error('the group has no first box');
    expect(first.tabIndex).toBe(0);

    // A native checkbox toggles on Space/Enter; jsdom does not run the UA default action, so
    // the activation is the click the browser dispatches for that key.
    first.focus();
    expect(document.activeElement).toBe(first);
    act(() => {
      fireEvent.click(first);
    });
    expect(first.checked).toBe(true);

    const describedBy = first.getAttribute('aria-describedby') ?? '';
    expect(describedBy).toContain('@description');
    expect(first.getAttribute('aria-required')).not.toBeNull();
  });

  it('writes the same array the session exposes as its value', () => {
    const form = mount();
    const [email] = boxes();
    if (email === undefined) throw new Error('the group has no email box');
    fireEvent.click(email);
    const value: WireValue | undefined = form.handle().getValues()['f_channels'];
    expect(value).toEqual(['email']);
  });
});

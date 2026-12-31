// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useForm } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { FormCopyContext, HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { SignatureCaptureRequest } from '@azx-pbc/axiom-web';
import { message } from './compiled-message.js';

/**
 * The sign action follows the binding's write answer.
 *
 * A signature is read-only as a value — the host signs the record — but the *action* is a write,
 * so a viewer whose access is `read_only` must not be offered it. The button used to render
 * whenever the host supplied a capture action, telling a viewer they could sign a record the
 * session would refuse.
 */

afterEach(cleanup);

const DOCUMENT: CompiledSchema = {
  schemaId: 'theme_signature_action',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'l.signature',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_signature', colSpan: 1 }],
    },
  ],
  messages: {
    'l.signature': { en: message('Signature') },
    'l.section': { en: message('Sign-off') },
  },
};

const SIGNATURE = {
  id: 'sig_1',
  mediaRefId: 'media_1',
  signerRole: 'APPLICANT',
  signedAt: '2026-09-01T09:00:00.000Z',
  schemaVersion: 1,
  coveredTargets: [{ fieldId: 'f_signature' }],
  dataHash: '0000000000000000000000000000000000000000000000000000000000000000',
  status: 'SIGNED',
};

function surface(access: 'read_write' | 'read_only'): ReactElement {
  return (
    <HostActionsContext.Provider value={{ captureSignature: async () => undefined }}>
      <FormProvider
        compiled={DOCUMENT}
        initialValues={{ f_signature: SIGNATURE }}
        access={[{ fieldId: 'f_signature', access }]}
        idPrefix={`signature-${access}`}
      >
        <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
      </FormProvider>
    </HostActionsContext.Provider>
  );
}

describe('a signature binding', () => {
  it('offers the sign action to a writer', () => {
    render(surface('read_write'));
    expect(document.querySelector('[data-binding="f_signature"] button')).not.toBeNull();
  });

  it('hides the sign action from a read-only viewer', () => {
    render(surface('read_only'));
    expect(document.querySelector('[data-binding="f_signature"] output')).not.toBeNull();
    expect(document.querySelector('[data-binding="f_signature"] button')).toBeNull();
  });

  it('says why a page with no signer cannot sign here', () => {
    // No `HostActions` provider at all: the reference host has no signer, which is the offline
    // build. The control offers no action, so the only thing that can tell the reader the
    // capability is missing is a sentence beside the value.
    render(
      <FormProvider
        compiled={DOCUMENT}
        initialValues={{ f_signature: SIGNATURE }}
        access={[{ fieldId: 'f_signature', access: 'read_write' }]}
        idPrefix="signature-nohost"
      >
        <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
      </FormProvider>,
    );
    const hint = document.querySelector('[data-binding="f_signature"] .ax-hint');
    expect(hint?.textContent ?? '').not.toBe('');
    expect(document.querySelector('[data-binding="f_signature"] button')).toBeNull();
  });

  it('suppresses duplicate clicks while a signature capture is in flight', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const captureSignature = vi.fn(
      (_fieldId: string, _request?: SignatureCaptureRequest) => pending.promise,
    );
    render(
      <HostActionsContext.Provider value={{ captureSignature }}>
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_signature: SIGNATURE }}
          access={[{ fieldId: 'f_signature', access: 'read_write' }]}
          idPrefix="sig-inflight"
          idFactory={seededIdFactory('sig-inflight')}
        >
          <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const button = screen.getByRole('button') as HTMLButtonElement;
    act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(captureSignature).toHaveBeenCalledTimes(1);
    expect(captureSignature).toHaveBeenCalledWith('f_signature', {
      label: 'l.signature',
      signal: expect.any(AbortSignal),
    });
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');

    pending.resolve(undefined);
    await waitFor(() => {
      expect(button.disabled).toBe(false);
    });
    expect(button.getAttribute('aria-busy')).toBeNull();
  });

  it.each(['resolve', 'reject'] as const)(
    'ignores a stale %s settlement after reset()',
    async (mode) => {
      const pending = Promise.withResolvers<string | undefined>();
      let handle: FormHandle | undefined;
      function Bridge(): null {
        handle = useForm();
        return null;
      }
      render(
        <HostActionsContext.Provider value={{ captureSignature: () => pending.promise }}>
          <FormProvider
            compiled={DOCUMENT}
            initialValues={{ f_signature: SIGNATURE }}
            access={[{ fieldId: 'f_signature', access: 'read_write' }]}
            idPrefix={`sig-reset-${mode}`}
            idFactory={seededIdFactory(`sig-reset-${mode}`)}
          >
            <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
            <Bridge />
          </FormProvider>
        </HostActionsContext.Provider>,
      );
      const button = screen.getByRole('button') as HTMLButtonElement;
      fireEvent.click(button);
      expect(button.disabled).toBe(true);

      act(() => {
        handle?.reset({ f_signature: SIGNATURE });
      });
      expect(button.disabled).toBe(false);

      await act(async () => {
        if (mode === 'resolve') {
          pending.resolve('Stale signer failure');
          await pending.promise;
        } else {
          pending.reject(new Error('Stale signer error'));
          await pending.promise.catch(() => undefined);
        }
      });

      expect(screen.queryByRole('alert')).toBeNull();
      expect(button.disabled).toBe(false);
    },
  );

  it.each(['resolve', 'reject'] as const)(
    'ignores a stale %s settlement after unmount',
    async (mode) => {
      const pending = Promise.withResolvers<string | undefined>();
      function ToggleableSignature(): ReactElement {
        const [shown, setShown] = useState(true);
        return (
          <HostActionsContext.Provider value={{ captureSignature: () => pending.promise }}>
            <FormProvider
              compiled={DOCUMENT}
              initialValues={{ f_signature: SIGNATURE }}
              access={[{ fieldId: 'f_signature', access: 'read_write' }]}
              idPrefix={`sig-unmount-${mode}`}
              idFactory={seededIdFactory(`sig-unmount-${mode}`)}
            >
              <button type="button" onClick={() => setShown(false)}>
                Hide
              </button>
              {shown ? <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} /> : null}
            </FormProvider>
          </HostActionsContext.Provider>
        );
      }
      render(<ToggleableSignature />);
      fireEvent.click(screen.getByRole('button', { name: /Sign/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Hide' }));

      await act(async () => {
        if (mode === 'resolve') {
          pending.resolve('Late failure');
          await pending.promise;
        } else {
          pending.reject(new Error('Late error'));
          await pending.promise.catch(() => undefined);
        }
      });

      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it('forwards rowKey for a repeating-row signature capture', async () => {
    const repeated: CompiledSchema = {
      schemaId: 'signature_row_key',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_signoffs',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_signer_id' },
          labelKey: 'l.signoffs',
          fields: [
            { fieldId: 'f_signer_id', primitive: 'string', control: 'text', labelKey: 'l.signer' },
            {
              fieldId: 'f_signature',
              primitive: 'signature_ref',
              control: 'signature_capture',
              labelKey: 'l.signature',
            },
          ],
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_signoffs', colSpan: 1 }],
        },
      ],
      messages: DOCUMENT.messages ?? {},
    };
    const captureSignature = vi.fn(async () => undefined);
    render(
      <HostActionsContext.Provider value={{ captureSignature }}>
        <FormProvider
          compiled={repeated}
          initialValues={{
            f_signoffs: [
              { f_signer_id: 'row-alpha', f_signature: SIGNATURE },
              { f_signer_id: 'row-beta', f_signature: SIGNATURE },
            ],
          }}
          access={[
            { fieldId: 'f_signoffs', access: 'read_write' },
            { fieldId: 'f_signer_id', access: 'read_write' },
            { fieldId: 'f_signature', access: 'read_write' },
          ]}
          idPrefix="sig-rows"
          idFactory={seededIdFactory('sig-rows')}
        >
          <RenderedForm fields={repeated.fields} translate={(key) => key} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const buttons = screen.getAllByRole('button', { name: /Sign/ });
    expect(buttons).toHaveLength(2);
    const secondButton = buttons[1];
    if (secondButton === undefined) throw new Error('expected two signature buttons');
    fireEvent.click(secondButton);
    await waitFor(() => {
      expect(captureSignature).toHaveBeenCalledWith('f_signature', {
        label: 'l.signature',
        rowKey: 'row-beta',
        signal: expect.any(AbortSignal),
      });
    });
  });

  it('formats a signature_ref field in a summary card via copy.signed without leaking id', () => {
    const withSummary: CompiledSchema = {
      ...DOCUMENT,
      schemaId: 'signature_summary_card',
      layout: [
        {
          kind: 'summary_card',
          titleKey: 'l.section',
          fields: ['f_signature'],
        },
      ],
    };
    const deCopy = formCopy('de');
    render(
      <FormCopyContext.Provider value={deCopy}>
        <FormProvider
          compiled={withSummary}
          initialValues={{ f_signature: SIGNATURE }}
          access={[{ fieldId: 'f_signature', access: 'read_only' }]}
          idPrefix="sig-summary"
          idFactory={seededIdFactory('sig-summary')}
        >
          <RenderedForm fields={withSummary.fields} translate={(key) => key} />
        </FormProvider>
      </FormCopyContext.Provider>,
    );
    const cell = document.querySelector('[data-summary] dd');
    expect(cell?.textContent).toBe(deCopy.signed('2026-09-01T09:00:00.000Z', 1));
    expect(cell?.textContent).not.toContain('sig_1');
  });

  it('restores focus to the sign trigger when a pending ceremony settles, without stealing moved focus', async () => {
    const first = Promise.withResolvers<string | undefined>();
    const second = Promise.withResolvers<string | undefined>();
    const captureSignature = vi
      .fn<() => Promise<string | undefined>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    render(
      <HostActionsContext.Provider value={{ captureSignature }}>
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_signature: SIGNATURE }}
          access={[{ fieldId: 'f_signature', access: 'read_write' }]}
          idPrefix="sig-focus"
          idFactory={seededIdFactory('sig-focus')}
        >
          <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
          <button type="button">Other control</button>
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const trigger = screen.getByRole('button', { name: /Sign/ });
    const other = screen.getByRole('button', { name: 'Other control' });

    // First ceremony: focus strands on the page itself while the trigger is disabled, and settling
    // returns it to the trigger. Browsers drop focus when a focused button is disabled; jsdom does
    // not, so blur the trigger the way `unavailable-options.test.tsx` does to strand it.
    trigger.focus();
    fireEvent.click(trigger);
    expect(trigger).toHaveProperty('disabled', true);
    trigger.blur();
    expect(document.activeElement).toBe(document.body);
    await act(async () => {
      first.resolve(undefined);
      await first.promise;
    });
    expect(trigger).toHaveProperty('disabled', false);
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    // Second ceremony: the reader moves focus elsewhere while pending; settling must not steal it.
    fireEvent.click(trigger);
    expect(trigger).toHaveProperty('disabled', true);
    other.focus();
    expect(document.activeElement).toBe(other);
    await act(async () => {
      second.resolve(undefined);
      await second.promise;
    });
    expect(trigger).toHaveProperty('disabled', false);
    expect(document.activeElement).toBe(other);
  });
});

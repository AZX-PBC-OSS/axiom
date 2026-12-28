// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useForm } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HostActionsContext } from '@azx-pbc/axiom-web';
import { admitFixture } from '@azx-pbc/example-shared/fixtures';
import { RenderedForm } from '@azx-pbc/axiom-web';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import type {
  AccessEntry,
  CompiledField,
  CompiledSchema,
  FieldAccess,
} from '@azx-pbc/axiom-runtime';
import { signatureCaptureWith, visitFields } from '../form-support';
import { chromeFor } from '../host-copy';
import { captureServedSignature } from '../served';

/**
 * The host's sign action, where a browser can see it and where it can be refused.
 *
 * A `signature_capture` control is a value the user may not write (`[ACCESS-1.2.4]`): the host
 * signs and the page adopts the answer. These cases hold the two halves — a page with a signer
 * offers the action, a page without one offers only the value — and the transport's refusals,
 * which must reach the caller as a tagged answer rather than an exception.
 */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const requestInfo = (): ReturnType<typeof admitFixture> => {
  const source = FIXTURES.find((fixture) => fixture.name === 'request-info');
  if (source === undefined) throw new Error('no request-info fixture');
  return admitFixture(source);
};

/** Every declared field granted `access`, or the one override a case states. */
function accessOf(
  fields: readonly CompiledField[],
  override: (fieldId: string) => FieldAccess = () => 'read_write',
): readonly AccessEntry[] {
  const entries: AccessEntry[] = [];
  visitFields(fields, (field) => {
    entries.push({ fieldId: field.fieldId, access: override(field.fieldId) });
  });
  return entries;
}

const SIGNATURE = {
  id: 'sig_captured_1',
  mediaRefId: 'm_captured_1',
  signerRole: 'RESPONDENT',
  signedAt: '2026-09-12T10:00:00.000Z',
  schemaVersion: 1,
  coveredTargets: [{ fieldId: 'f_visit_rating' }],
  dataHash: 'a'.repeat(64),
  status: 'SIGNED',
} as const;

describe('a captured signature control', () => {
  it('offers the host action and adopts nothing itself', async () => {
    const capture = vi.fn(async () => undefined);
    const fixture = requestInfo();
    if (fixture.kind !== 'ready') throw new Error('request-info was not admitted');
    render(
      <HostActionsContext.Provider value={{ captureSignature: capture }}>
        <FormProvider
          compiled={fixture.artifact}
          initialValues={{ f_visit_rating: 5, f_signature: SIGNATURE }}
          idFactory={seededIdFactory('request-info')}
          access={accessOf(fixture.artifact.fields)}
        >
          <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    // The value is painted read-only, so no keystroke can claim a signature.
    expect(document.querySelector('[data-readonly="f_signature"]')).not.toBeNull();
    expect(
      document.querySelector(
        '[data-binding="f_signature"] input, [data-binding="f_signature"] textarea',
      ),
    ).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Sign field.signature' }));
    // The renderer passes the label it painted, so the host's capture ceremony names the field.
    await vi.waitFor(() =>
      expect(capture).toHaveBeenCalledWith('f_signature', {
        label: 'field.signature',
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it('paints the failure the host reports, and keeps the value it had', async () => {
    // The signer refusing is a state the page shows: a capture that produced nothing must not
    // look like one that produced a signature.
    const fixture = requestInfo();
    if (fixture.kind !== 'ready') throw new Error('request-info was not admitted');
    render(
      <HostActionsContext.Provider
        value={{ captureSignature: async () => 'the signer was unreachable' }}
      >
        <FormProvider
          compiled={fixture.artifact}
          initialValues={{ f_visit_rating: 5, f_signature: SIGNATURE }}
          idFactory={seededIdFactory('request-info')}
          access={accessOf(fixture.artifact.fields)}
        >
          <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const before = document.querySelector('[data-readonly="f_signature"]')?.textContent;
    fireEvent.click(screen.getByRole('button', { name: 'Sign field.signature' }));
    const alert = await screen.findByRole('alert');
    const paragraphs = alert.querySelectorAll('p');
    expect(paragraphs[0]?.textContent).toBe('No signature was captured.');
    expect(paragraphs[1]?.textContent).toBe('the signer was unreachable');
    expect(document.querySelector('[data-readonly="f_signature"]')?.textContent).toBe(before);
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('the signer went away'))],
    [
      'throws before answering',
      () => {
        throw new Error('the signer crashed');
      },
    ],
  ])('paints a capture whose action %s, rather than rejecting unhandled', async (_name, answer) => {
    const fixture = requestInfo();
    if (fixture.kind !== 'ready') throw new Error('request-info was not admitted');
    render(
      <HostActionsContext.Provider value={{ captureSignature: answer }}>
        <FormProvider
          compiled={fixture.artifact}
          initialValues={{ f_visit_rating: 5, f_signature: SIGNATURE }}
          idFactory={seededIdFactory('request-info')}
          access={accessOf(fixture.artifact.fields)}
        >
          <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sign field.signature' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('No signature was captured');
  });

  it('hides the action when the signature binding is read-only', () => {
    const fixture = requestInfo();
    if (fixture.kind !== 'ready') throw new Error('request-info was not admitted');
    render(
      <HostActionsContext.Provider value={{ captureSignature: async () => undefined }}>
        <FormProvider
          compiled={fixture.artifact}
          initialValues={{ f_visit_rating: 5, f_signature: SIGNATURE }}
          idFactory={seededIdFactory('request-info')}
          access={accessOf(fixture.artifact.fields, (fieldId) =>
            fieldId === 'f_signature' ? 'read_only' : 'read_write',
          )}
        >
          <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    expect(document.querySelector('[data-readonly="f_signature"]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign field.signature' })).toBeNull();
  });

  it('hides the action when the signature binding is hidden', () => {
    const fixture = requestInfo();
    if (fixture.kind !== 'ready') throw new Error('request-info was not admitted');
    render(
      <HostActionsContext.Provider value={{ captureSignature: async () => undefined }}>
        <FormProvider
          compiled={fixture.artifact}
          initialValues={{ f_visit_rating: 5, f_signature: SIGNATURE }}
          idFactory={seededIdFactory('request-info')}
          access={accessOf(fixture.artifact.fields, (fieldId) =>
            fieldId === 'f_signature' ? 'hidden' : 'read_write',
          )}
        >
          <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    expect(document.querySelector('[data-binding="f_signature"]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign field.signature' })).toBeNull();
  });

  it('offers no action on a page with no signer', () => {
    const fixture = requestInfo();
    if (fixture.kind !== 'ready') throw new Error('request-info was not admitted');
    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={{ f_visit_rating: 5, f_signature: SIGNATURE }}
        idFactory={seededIdFactory('request-info')}
        access={accessOf(fixture.artifact.fields)}
      >
        <RenderedForm fields={fixture.artifact.fields} translate={(key) => key} />
      </FormProvider>,
    );
    expect(document.querySelector('[data-readonly="f_signature"]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign field.signature' })).toBeNull();
  });
});

describe('the capture transport', () => {
  it.each([
    ['the signer cannot be reached', () => Promise.reject(new Error('connection refused'))],
    ['the signer answers a status', () => Promise.resolve(new Response(null, { status: 503 }))],
    [
      'the signer answers no signature',
      () => Promise.resolve(new Response(JSON.stringify({ signature: null }))),
    ],
  ])('%s: a tagged failure, never a throw', async (_name, answer) => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(answer));
    const outcome = await captureServedSignature('request-info', { f_visit_rating: 5 });
    expect(outcome.kind).toBe('failed');
  });

  it.each([
    ['without a caller signal', (): AbortSignal | undefined => undefined],
    ['with a caller signal', (): AbortSignal | undefined => new AbortController().signal],
  ])('bounds a stalled signer request %s at the request deadline', async (_name, callerSignal) => {
    const requestSignals: (AbortSignal | undefined)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((_input, init) => {
        const signal = init?.signal ?? undefined;
        requestSignals.push(signal);
        return new Promise<Response>((_resolve, reject) => {
          if (signal === undefined) return;
          if (signal.aborted) {
            reject(new DOMException('the signer request was aborted', 'AbortError'));
            return;
          }
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('the signer request was aborted', 'AbortError')),
            { once: true },
          );
        });
      }),
    );
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));
    const caller = callerSignal();

    const outcome = await captureServedSignature(
      'request-info',
      { f_visit_rating: 5 },
      'default',
      undefined,
      'en',
      caller,
    );

    expect(outcome).toEqual({ kind: 'failed', detail: chromeFor('en').signatureUnreachable });
    expect(requestSignals).toHaveLength(1);
    expect(requestSignals[0]).toBeInstanceOf(AbortSignal);
    expect(requestSignals[0]?.aborted).toBe(true);
    expect(caller?.aborted ?? false).toBe(false);
  });

  it('sends the values and nothing else, and returns the signature', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
      );
    vi.stubGlobal('fetch', fetchMock);
    const outcome = await captureServedSignature('request-info', { f_visit_rating: 5 });
    expect(outcome).toEqual({ kind: 'captured', signature: SIGNATURE });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe('/api/fixtures/request-info/signature');
    expect(JSON.parse(String(init?.body))).toEqual({ values: { f_visit_rating: 5 } });
  });

  it('writes a captured signature to the repeating row the request names', async () => {
    const base = requestInfo();
    if (base.kind !== 'ready') throw new Error('request-info was not admitted');
    const artifact: CompiledSchema = {
      ...base.artifact,
      schemaId: 'signature_row_capture',
      fields: [
        {
          fieldId: 'f_signoffs',
          primitive: 'array',
          labelKey: 'l.signoffs',
          rowKey: { mode: 'natural', fieldId: 'f_signer_id' },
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
      layout: [],
    };
    const fixture = { ...base, name: 'signature-row', artifact };
    let capturedForm: FormHandle | undefined;
    function CaptureHandle(): null {
      capturedForm = useForm();
      return null;
    }
    render(
      <FormProvider
        compiled={artifact}
        initialValues={{ f_signoffs: [{ f_signer_id: 'row-alpha' }] }}
        idFactory={seededIdFactory('signature-row-capture')}
        access={accessOf(artifact.fields)}
      >
        <CaptureHandle />
      </FormProvider>,
    );
    if (capturedForm === undefined) throw new Error('form handle not mounted');
    const form = capturedForm;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() =>
        Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
      ),
    );
    const capture = signatureCaptureWith(form, fixture, 'default', async () => ({ id: 'm_row_1' }));

    expect(
      await capture('f_signature', { label: 'Signature', rowKey: 'row-alpha' }),
    ).toBeUndefined();
    expect(form.getValues()).toEqual({
      f_signoffs: [{ f_signer_id: 'row-alpha', f_signature: SIGNATURE }],
    });
  });

  it('maps HTTP status refusals and transport faults to localized human copy without raw status numbers', async () => {
    const cases = [
      {
        status: 503,
        expectedEn: chromeFor('en').signatureUnavailable,
        expectedEs: chromeFor('es').signatureUnavailable,
      },
      {
        status: 403,
        expectedEn: chromeFor('en').signatureNotAllowed,
        expectedEs: chromeFor('es').signatureNotAllowed,
      },
      {
        status: 422,
        expectedEn: chromeFor('en').signatureRefused,
        expectedEs: chromeFor('es').signatureRefused,
      },
    ] as const;

    for (const testCase of cases) {
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: testCase.status }))),
      );
      const en = await captureServedSignature(
        'request-info',
        { f_visit_rating: 5 },
        'default',
        undefined,
        'en',
      );
      expect(en).toEqual({ kind: 'failed', detail: testCase.expectedEn });
      if (en.kind === 'failed') {
        expect(en.detail).not.toContain(String(testCase.status));
        expect(en.detail.toLowerCase()).not.toContain('the signer answered');
      }

      const es = await captureServedSignature(
        'request-info',
        { f_visit_rating: 5 },
        'default',
        undefined,
        'es',
      );
      expect(es).toEqual({ kind: 'failed', detail: testCase.expectedEs });
      if (es.kind === 'failed') {
        expect(es.detail).not.toContain(String(testCase.status));
      }
    }
  });

  it('localizes missing-reference and stale-record signature refusals in French and across all 9 locales', async () => {
    const fixture = requestInfo();
    if (fixture.kind !== 'ready') throw new Error('request-info was not admitted');

    // Every non-English locale provides its own translations for every signature refusal sentence.
    const en = chromeFor('en');
    for (const locale of ['es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh'] as const) {
      const copy = chromeFor(locale);
      expect(copy.signatureMissingReference, `${locale}.signatureMissingReference`).not.toBe(
        en.signatureMissingReference,
      );
      expect(copy.signatureStaleRecord, `${locale}.signatureStaleRecord`).not.toBe(
        en.signatureStaleRecord,
      );
      expect(copy.signatureUndeclaredField, `${locale}.signatureUndeclaredField`).not.toBe(
        en.signatureUndeclaredField,
      );
      expect(copy.signatureWriteRefused, `${locale}.signatureWriteRefused`).not.toBe(
        en.signatureWriteRefused,
      );
      expect(copy.signatureInvalidPayload, `${locale}.signatureInvalidPayload`).not.toBe(
        en.signatureInvalidPayload,
      );
    }

    let capturedForm: FormHandle | undefined;
    function CaptureHandle(): null {
      capturedForm = useForm();
      return null;
    }

    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={{ f_visit_rating: 5, f_signature: SIGNATURE }}
        idFactory={seededIdFactory('request-info-fr')}
        access={accessOf(fixture.artifact.fields)}
      >
        <CaptureHandle />
      </FormProvider>,
    );
    if (capturedForm === undefined) throw new Error('form handle not mounted');
    const form = capturedForm;

    const missingRefCapture = signatureCaptureWith(
      form,
      fixture,
      'default',
      async () => ({ mime: 'image/png' }),
      'fr',
    );
    expect(await missingRefCapture('f_signature')).toBe(chromeFor('fr').signatureMissingReference);

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => {
        // Mutate the visible answer while the server is signing so the record goes stale.
        form.setValue('f_visit_rating', 3);
        return Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE })));
      }),
    );
    const staleCapture = signatureCaptureWith(
      form,
      fixture,
      'default',
      async () => ({ id: 'm_fr_1' }),
      'fr',
    );
    expect(await staleCapture('f_signature')).toBe(chromeFor('fr').signatureStaleRecord);

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() =>
        Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
      ),
    );
    const undeclaredCapture = signatureCaptureWith(
      form,
      fixture,
      'default',
      async () => ({ id: 'm_es_1' }),
      'es',
    );
    expect(await undeclaredCapture('f_not_declared')).toBe(
      chromeFor('es').signatureUndeclaredField,
    );

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() =>
        Promise.resolve(new Response(JSON.stringify({ signature: { bogus: true } }))),
      ),
    );
    const invalidPayloadCapture = signatureCaptureWith(
      form,
      fixture,
      'default',
      async () => ({ id: 'm_es_2' }),
      'es',
    );
    expect(await invalidPayloadCapture('f_signature')).toBe(
      chromeFor('es').signatureInvalidPayload,
    );
  });

  it('forwards the capture request signal to captureImage and short-circuits when aborted', async () => {
    const fixture = requestInfo();
    if (fixture.kind !== 'ready') throw new Error('request-info fixture did not admit');
    let capturedForm: FormHandle | undefined;
    function CaptureHandle(): null {
      capturedForm = useForm();
      return null;
    }
    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={{ f_visit_rating: 5 }}
        idFactory={seededIdFactory('request-info-abort')}
        access={accessOf(fixture.artifact.fields)}
      >
        <CaptureHandle />
      </FormProvider>,
    );
    if (capturedForm === undefined) throw new Error('form handle not mounted');

    const controller = new AbortController();
    const received: { fieldId: string; signal: AbortSignal | undefined }[] = [];
    const capture = signatureCaptureWith(
      capturedForm,
      fixture,
      'default',
      async (fieldId, request) => {
        received.push({ fieldId, signal: request?.signal });
        return undefined;
      },
    );
    expect(await capture('f_signature', { label: 'Signature', signal: controller.signal })).toBe(
      undefined,
    );
    expect(received).toEqual([{ fieldId: 'f_signature', signal: controller.signal }]);

    controller.abort();
    expect(await capture('f_signature', { label: 'Signature', signal: controller.signal })).toBe(
      undefined,
    );
    expect(received).toHaveLength(1);
  });

  it('skips the signer request and leaves the form unchanged when aborted while captureImage is pending', async () => {
    const fixture = requestInfo();
    if (fixture.kind !== 'ready') throw new Error('request-info fixture did not admit');
    let capturedForm: FormHandle | undefined;
    function CaptureHandle(): null {
      capturedForm = useForm();
      return null;
    }
    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={{ f_visit_rating: 5 }}
        idFactory={seededIdFactory('request-info-abort-pending-image')}
        access={accessOf(fixture.artifact.fields)}
      >
        <CaptureHandle />
      </FormProvider>,
    );
    if (capturedForm === undefined) throw new Error('form handle not mounted');
    const form = capturedForm;

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
      );
    vi.stubGlobal('fetch', fetchMock);

    const controller = new AbortController();
    const imageStarted = Promise.withResolvers<void>();
    const imageAnswer = Promise.withResolvers<{ readonly id: string } | undefined>();
    const capture = signatureCaptureWith(form, fixture, 'default', () => {
      imageStarted.resolve();
      return imageAnswer.promise;
    });

    const pending = capture('f_signature', { label: 'Signature', signal: controller.signal });
    await imageStarted.promise;
    controller.abort();
    imageAnswer.resolve({ id: 'm_aborted_after_start' });

    expect(await pending).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(form.getValues()['f_signature']).toBeUndefined();
  });

  it('forwards the request signal to the signer transport and ignores an in-flight abort', async () => {
    const fixture = requestInfo();
    if (fixture.kind !== 'ready') throw new Error('request-info fixture did not admit');
    let capturedForm: FormHandle | undefined;
    function CaptureHandle(): null {
      capturedForm = useForm();
      return null;
    }
    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={{ f_visit_rating: 5 }}
        idFactory={seededIdFactory('request-info-abort-inflight-signer')}
        access={accessOf(fixture.artifact.fields)}
      >
        <CaptureHandle />
      </FormProvider>,
    );
    if (capturedForm === undefined) throw new Error('form handle not mounted');
    const form = capturedForm;

    const fetchStarted = Promise.withResolvers<void>();
    let requestSignal: AbortSignal | undefined;
    let rejectRequest: ((reason?: unknown) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((_input, init) => {
        requestSignal = init?.signal ?? undefined;
        fetchStarted.resolve();
        return new Promise<Response>((_resolve, reject) => {
          rejectRequest = reject;
          requestSignal?.addEventListener(
            'abort',
            () => {
              reject(new DOMException('the signer request was aborted', 'AbortError'));
            },
            { once: true },
          );
        });
      }),
    );

    const controller = new AbortController();
    const capture = signatureCaptureWith(form, fixture, 'default', async () => ({
      id: 'm_inflight_1',
    }));

    const pending = capture('f_signature', { label: 'Signature', signal: controller.signal });
    await fetchStarted.promise;
    controller.abort();
    const aborted = requestSignal?.aborted === true;
    if (!aborted) {
      // Let a broken path settle without turning the assertion into a timeout.
      rejectRequest?.(new DOMException('the test ended the request', 'AbortError'));
    }

    expect(await pending).toBeUndefined();
    expect(requestSignal).toBeInstanceOf(AbortSignal);
    expect(aborted).toBe(true);
    expect(form.getValues()['f_signature']).toBeUndefined();
  });
});

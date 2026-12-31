// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { FormProvider, seededIdFactory, useForm } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import { transformSync } from '@babel/core';
import reactCompiler from 'babel-plugin-react-compiler';
import type { LoggerEvent } from 'babel-plugin-react-compiler';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HostActionsContext } from '@azx-pbc/axiom-web';
import { admitFixture, evaluateAdmitted } from '@azx-pbc/example-shared/fixtures';
import { RenderedForm } from '@azx-pbc/axiom-web';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import type { FixtureSource } from '@azx-pbc/example-shared/fixtures';
import { useConfirmationStage } from '@azx-pbc/example-shared/configurator';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledField,
  CompiledSchema,
  FieldAccess,
} from '@azx-pbc/axiom-runtime';
import { useEffect } from 'react';
import type { ReactElement } from 'react';
import { readDraft } from '../draft';
import { signatureCaptureWith, visitFields } from '../form-support';
import { chromeFor } from '../host-copy';
import { captureServedSignature } from '../served';
import type { ServedRecord } from '../served';
import type { ShownReport } from '../view-types';
import { SubmitPanel, Workspace } from '../workspace';
import { clearHostState } from './open-fixture';
import { markServed } from './served-api';

/**
 * The capture bridge's refusal, held for the one case that needs the host action itself to
 * reject. The served flow maps every transport fault to a tagged answer, so a rejecting capture
 * promise is reachable in a test only at the bridge, whose contract is a plain promise.
 */
const captureBridgeFailure = vi.hoisted(() => ({ current: undefined as unknown }));

/**
 * A producer that throws before returning its capture promise, held for the one case that needs the
 * action invocation itself to fail synchronously. The production producer is async, so a rejecting
 * promise is already covered above; this pins the settlement against a future producer that throws.
 */
const captureInvocationFailure = vi.hoisted(() => ({ current: undefined as Error | undefined }));

vi.mock('../form-support', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../form-support')>();
  return {
    ...actual,
    signatureCaptureWith: (...args: Parameters<typeof actual.signatureCaptureWith>) => {
      const capture = actual.signatureCaptureWith(...args);
      return (...captureArgs: Parameters<typeof capture>): ReturnType<typeof capture> => {
        if (captureInvocationFailure.current !== undefined) {
          throw captureInvocationFailure.current;
        }
        return capture(...captureArgs);
      };
    },
  };
});

vi.mock('../capture-host', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../capture-host')>();
  return {
    ...actual,
    useCaptureHost(
      ...args: Parameters<typeof actual.useCaptureHost>
    ): ReturnType<typeof actual.useCaptureHost> {
      const host = actual.useCaptureHost(...args);
      return {
        ...host,
        signature: (...bridge: Parameters<typeof host.signature>) =>
          captureBridgeFailure.current !== undefined
            ? Promise.reject(captureBridgeFailure.current)
            : host.signature(...bridge),
      };
    },
  };
});

/**
 * The host's sign action, where a browser can see it and where it can be refused.
 *
 * A `signature_capture` control is a value the user may not write (`[ACCESS-1.2.4]`): the host
 * signs and the page adopts the answer. These cases hold the two halves — a page with a signer
 * offers the action, a page without one offers only the value — and the transport's refusals,
 * which must reach the caller as a tagged answer rather than an exception.
 */

const originalGetContext = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);
const originalToBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob');

function restoreOwnProperty(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor === undefined) {
    Reflect.deleteProperty(target, key);
    return;
  }
  Object.defineProperty(target, key, descriptor);
}

function installCanvasStub(): void {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => ({
      setTransform: () => undefined,
      clearRect: () => undefined,
      fillRect: () => undefined,
      fillText: () => undefined,
      drawImage: () => undefined,
      beginPath: () => undefined,
      moveTo: () => undefined,
      lineTo: () => undefined,
      stroke: () => undefined,
      closePath: () => undefined,
      arc: () => undefined,
      fill: () => undefined,
      fillStyle: '',
      strokeStyle: '',
      font: '',
      textAlign: 'start',
      textBaseline: 'alphabetic',
    }),
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
    configurable: true,
    value: (callback: BlobCallback) => callback(new Blob(['signature'], { type: 'image/png' })),
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  captureBridgeFailure.current = undefined;
  captureInvocationFailure.current = undefined;
  document.querySelector('meta[name="axiom-api"]')?.remove();
  clearHostState(['pending-signatures']);
  restoreOwnProperty(HTMLCanvasElement.prototype, 'getContext', originalGetContext);
  restoreOwnProperty(HTMLCanvasElement.prototype, 'toBlob', originalToBlob);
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

  it('returns unreachable without sending a request when the caller signal is already aborted', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    controller.abort();

    const outcome = await captureServedSignature(
      'request-info',
      { f_visit_rating: 5 },
      'default',
      undefined,
      'en',
      controller.signal,
    );

    expect(outcome).toEqual({ kind: 'failed', detail: chromeFor('en').signatureUnreachable });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('releases an unread refusal body without waiting for it when the signer answers a status', async () => {
    const cancelled = Promise.withResolvers<void>();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{}'));
      },
      cancel() {
        cancelled.resolve();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => Promise.resolve(new Response(body, { status: 403 }))),
    );

    const outcome = await captureServedSignature('request-info', { f_visit_rating: 5 }, 'default');

    expect(outcome).toEqual({ kind: 'failed', detail: chromeFor('en').signatureNotAllowed });
    await cancelled.promise;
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

  it('aborts a stalled session request promptly when the caller cancels capture', async () => {
    markServed();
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
        idFactory={seededIdFactory('request-info-abort-inflight-session')}
        access={accessOf(fixture.artifact.fields)}
      >
        <CaptureHandle />
      </FormProvider>,
    );
    if (capturedForm === undefined) throw new Error('form handle not mounted');
    const form = capturedForm;

    const sessionStarted = Promise.withResolvers<void>();
    const requestedUrls: string[] = [];
    let sessionSignal: AbortSignal | undefined;
    let endSession: (() => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((input, init) => {
        const url = requestUrl(input);
        requestedUrls.push(url);
        if (url.endsWith('/session')) {
          sessionSignal = init?.signal ?? undefined;
          sessionStarted.resolve();
          return new Promise<Response>((_resolve, reject) => {
            const onAbort = (): void => {
              reject(new DOMException('the session request was aborted', 'AbortError'));
            };
            if (sessionSignal?.aborted) {
              onAbort();
              return;
            }
            endSession = () => {
              sessionSignal?.removeEventListener('abort', onAbort);
              reject(new DOMException('the test ended the request', 'AbortError'));
            };
            sessionSignal?.addEventListener('abort', onAbort, { once: true });
          });
        }
        return Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE })));
      }),
    );

    const controller = new AbortController();
    const capture = signatureCaptureWith(form, fixture, 'default', async () => ({
      id: 'm_inflight_session_1',
    }));

    const pending = capture('f_signature', { label: 'Signature', signal: controller.signal });
    await sessionStarted.promise;
    controller.abort();
    const aborted = sessionSignal?.aborted === true;
    if (!aborted) {
      // Let a broken path settle without waiting for the 15 s request deadline.
      endSession?.();
    }

    expect(await pending).toBeUndefined();
    expect(sessionSignal).toBeInstanceOf(AbortSignal);
    expect(aborted).toBe(true);
    expect(requestedUrls).toEqual(['/api/session']);
    expect(form.getValues()['f_signature']).toBeUndefined();
  });

  it('skips the signer request when the caller cancels while the session answer is resolving', async () => {
    markServed();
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
        idFactory={seededIdFactory('request-info-abort-session-body')}
        access={accessOf(fixture.artifact.fields)}
      >
        <CaptureHandle />
      </FormProvider>,
    );
    if (capturedForm === undefined) throw new Error('form handle not mounted');
    const form = capturedForm;

    const sessionStarted = Promise.withResolvers<void>();
    const releaseSessionBody = Promise.withResolvers<void>();
    const requestedUrls: string[] = [];
    let sessionSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((input, init) => {
        const url = requestUrl(input);
        requestedUrls.push(url);
        if (url.endsWith('/session')) {
          sessionSignal = init?.signal ?? undefined;
          sessionStarted.resolve();
          const body = new ReadableStream<Uint8Array>({
            start(stream) {
              void releaseSessionBody.promise.then(() => {
                stream.enqueue(new TextEncoder().encode(JSON.stringify({ principal: 'default' })));
                stream.close();
              });
            },
          });
          return Promise.resolve(new Response(body));
        }
        return Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE })));
      }),
    );

    const controller = new AbortController();
    const capture = signatureCaptureWith(form, fixture, 'default', async () => ({
      id: 'm_after_session_1',
    }));

    const pending = capture('f_signature', { label: 'Signature', signal: controller.signal });
    await sessionStarted.promise;
    controller.abort();
    releaseSessionBody.resolve();

    expect(await pending).toBeUndefined();
    expect(sessionSignal).toBeInstanceOf(AbortSignal);
    expect(sessionSignal?.aborted).toBe(true);
    expect(requestedUrls).toEqual(['/api/session']);
    expect(form.getValues()['f_signature']).toBeUndefined();
  });
});

describe('the capture submission lifecycle guard', () => {
  function mountSignableForm(seed: string): {
    readonly form: FormHandle;
    readonly fixture: Extract<ReturnType<typeof admitFixture>, { kind: 'ready' }>;
  } {
    const fixture = requestInfo();
    if (fixture.kind !== 'ready') throw new Error('request-info did not admit');
    let capturedForm: FormHandle | undefined;
    function CaptureHandle(): null {
      capturedForm = useForm();
      return null;
    }
    render(
      <FormProvider
        compiled={fixture.artifact}
        initialValues={{ f_visit_rating: 5 }}
        idFactory={seededIdFactory(seed)}
        access={accessOf(fixture.artifact.fields)}
      >
        <CaptureHandle />
      </FormProvider>,
    );
    if (capturedForm === undefined) throw new Error('form handle not mounted');
    return { form: capturedForm, fixture };
  }

  it('declines capture before the image when the record is already submitting', async () => {
    const { form, fixture } = mountSignableForm('request-info-guard-entry');
    let imageCalls = 0;
    const capture = signatureCaptureWith(
      form,
      fixture,
      'default',
      async () => {
        imageCalls += 1;
        return { id: 'm_guard_entry' };
      },
      'en',
      () => false,
    );
    expect(await capture('f_signature')).toBe(chromeFor('en').signatureWhileSubmitting);
    expect(imageCalls).toBe(0);
    expect(form.getValues()['f_signature']).toBeUndefined();
  });

  it('drops the captured image and skips the signer when a submission starts mid-capture', async () => {
    const { form, fixture } = mountSignableForm('request-info-guard-image');
    let editable = true;
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
    );
    vi.stubGlobal('fetch', fetchMock);
    const capture = signatureCaptureWith(
      form,
      fixture,
      'default',
      async () => {
        editable = false;
        return { id: 'm_guard_image' };
      },
      'en',
      () => editable,
    );
    expect(await capture('f_signature')).toBe(chromeFor('en').signatureSubmissionStarted);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(form.getValues()['f_signature']).toBeUndefined();
  });

  it('never writes the signature when the record seals while the signer answers', async () => {
    const { form, fixture } = mountSignableForm('request-info-guard-write');
    let editable = true;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => {
        editable = false;
        return Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE })));
      }),
    );
    const capture = signatureCaptureWith(
      form,
      fixture,
      'default',
      async () => ({ id: 'm_guard_write' }),
      'en',
      () => editable,
    );
    expect(await capture('f_signature')).toBe(chromeFor('en').signatureSubmissionStarted);
    expect(form.getValues()['f_signature']).toBeUndefined();
  });
});

const PENDING_SIGNATURE_ARTIFACT = {
  schemaId: 's_pending_signatures',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_signature_a',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'field.signature_a',
    },
    {
      fieldId: 'f_signature_b',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'field.signature_b',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'form.title',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_signature_a', colSpan: 1 },
        { kind: 'field', fieldId: 'f_signature_b', colSpan: 1 },
      ],
    },
  ],
} as const;

const PENDING_SIGNATURE_SOURCE: FixtureSource = {
  name: 'pending-signatures',
  artifact: PENDING_SIGNATURE_ARTIFACT,
  pin: {
    name: 'pending-signatures',
    artifactCanonicalSha256: canonicalHash(PENDING_SIGNATURE_ARTIFACT),
    datasets: [],
  },
  vector: {
    input: { values: {} },
    env: { tier: 'client' },
    expectedReport: {},
  },
  tables: undefined,
};

const CAPTURED_MEDIA = {
  id: 'm_captured_sig',
  sha256: 'a'.repeat(64),
  mime: 'image/png',
  byteSize: 512,
  tags: [],
  status: 'CAPTURED',
};

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function servedPendingRecord(): ServedRecord {
  return {
    values: {},
    context: {},
    env: { tier: 'client' },
    overlay: {
      accessVersion: 1,
      defaultAccess: 'read_only',
      rules: PENDING_SIGNATURE_ARTIFACT.fields.map((field) => ({
        kind: 'exact',
        match: field.fieldId,
        access: 'read_write',
      })),
    },
    redacted: [],
    withheld: [],
  };
}

function workspaceFetch(
  signer: (call: number, init?: RequestInit) => Promise<Response>,
  submissions?: (init?: RequestInit) => Promise<Response>,
): typeof fetch {
  const record = servedPendingRecord();
  let signerCalls = 0;
  return vi.fn<typeof fetch>((input, init) => {
    const url = requestUrl(input);
    if (url.endsWith('/session')) {
      return Promise.resolve(new Response(JSON.stringify({ principal: 'default' })));
    }
    if (url.endsWith('/principals')) {
      return Promise.resolve(new Response(JSON.stringify({ principals: ['default'] })));
    }
    if (url.endsWith('/media')) {
      return Promise.resolve(new Response(JSON.stringify({ media: CAPTURED_MEDIA })));
    }
    if (url.endsWith('/fixtures/pending-signatures/signature')) {
      signerCalls += 1;
      return signer(signerCalls, init);
    }
    if (url.endsWith('/fixtures/pending-signatures/submissions') && submissions !== undefined) {
      return submissions(init);
    }
    if (url.endsWith('/fixtures/pending-signatures')) {
      return Promise.resolve(new Response(JSON.stringify(record)));
    }
    return Promise.resolve(new Response(null, { status: 404 }));
  });
}

function mountWorkspace(): void {
  markServed();
  installCanvasStub();
  render(
    <Workspace
      source={PENDING_SIGNATURE_SOURCE}
      initialTab="form"
      principal={undefined}
      fixtureNames={['pending-signatures']}
      theme={{ scheme: 'light', density: 'comfortable' }}
      onTheme={() => {}}
      width="measure"
      onWidth={() => {}}
      onBack={() => {}}
      onSwitchFixture={() => {}}
    />,
  );
}

function submitButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Submit' });
}

async function expectSubmitEnabled(): Promise<void> {
  await waitFor(() => expect(submitButton().hasAttribute('disabled')).toBe(false));
  expect(submitButton().getAttribute('aria-busy')).toBeNull();
  expect(submitButton().getAttribute('aria-describedby')).toBeNull();
}

function expectSubmitPending(): void {
  expect(submitButton().hasAttribute('disabled')).toBe(true);
  expect(submitButton().getAttribute('aria-busy')).toBe('true');
  expect(submitButton().getAttribute('aria-describedby')).toBe('step-submit-reason');
}

async function openSignatureDialog(labelKey: string): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole('button', { name: `Sign ${labelKey}` }));
  return screen.findByRole('dialog');
}

async function typeAndUseSignature(labelKey: string): Promise<void> {
  const dialog = await openSignatureDialog(labelKey);
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Type your name' }));
  fireEvent.change(within(dialog).getByLabelText('Type your full name'), {
    target: { value: 'Alex Morgan' },
  });
  await waitFor(() =>
    expect(within(dialog).getByRole('status').textContent).toBe('Signature drawn.'),
  );
  fireEvent.click(within(dialog).getByRole('button', { name: 'Use this signature' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

describe('SubmitPanel pending-signature gating', () => {
  it('ignores a form submission while a signature capture is pending', async () => {
    const signer = Promise.withResolvers<Response>();
    const transport = workspaceFetch(() => signer.promise);
    let sessionRequests = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input, init) => {
        if (requestUrl(input).endsWith('/session')) sessionRequests += 1;
        return transport(input, init);
      }),
    );
    mountWorkspace();
    await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    await typeAndUseSignature('field.signature_a');
    await waitFor(() => expectSubmitPending());
    const form = submitButton().closest('form');
    if (form === null) throw new Error('the workspace did not render a form');
    const beforeSubmit = sessionRequests;

    // Implicit keyboard submission reaches this same event without clicking the disabled button.
    // A served submission starts by opening its session, so that outbound request must not begin.
    fireEvent.submit(form);
    try {
      expect(sessionRequests).toBe(beforeSubmit);
    } finally {
      signer.resolve(new Response(null, { status: 503 }));
    }
    await expectSubmitEnabled();
  });

  it('re-enables Submit and shows the signer failure when a signature capture fails', async () => {
    const signer = Promise.withResolvers<Response>();
    vi.stubGlobal(
      'fetch',
      workspaceFetch(() => signer.promise),
    );
    mountWorkspace();
    await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    await typeAndUseSignature('field.signature_a');
    await waitFor(() => expectSubmitPending());

    signer.resolve(new Response(null, { status: 503 }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(chromeFor('en').signatureUnavailable);
    await expectSubmitEnabled();
  });

  it('re-enables Submit and reports the failure when the capture promise rejects', async () => {
    let submissionRequests = 0;
    vi.stubGlobal(
      'fetch',
      workspaceFetch(
        () => Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
        () => {
          submissionRequests += 1;
          return Promise.resolve(new Response(JSON.stringify({ refused: {} }), { status: 422 }));
        },
      ),
    );
    mountWorkspace();
    await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    // The served transport maps every fault it can produce to a tagged answer, so the bridge
    // itself rejects: the one outcome the host action contract still allows, and the one whose
    // settlement a success-only release would drop.
    captureBridgeFailure.current = new Error('the capture device failed');
    fireEvent.click(screen.getByRole('button', { name: 'Sign field.signature_a' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('the capture device failed');
    await expectSubmitEnabled();
    captureBridgeFailure.current = undefined;

    // The synchronous twin of the pending state cleared with it, so the next submission reaches
    // the server instead of being dropped the way one during a pending capture is.
    fireEvent.click(submitButton());
    await screen.findByText(chromeFor('en').submitRefused);
    expect(submissionRequests).toBe(1);
  });

  it('re-enables Submit and reports the failure when the capture action throws before returning a promise', async () => {
    let submissionRequests = 0;
    vi.stubGlobal(
      'fetch',
      workspaceFetch(
        () => Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
        () => {
          submissionRequests += 1;
          return Promise.resolve(new Response(JSON.stringify({ refused: {} }), { status: 422 }));
        },
      ),
    );
    mountWorkspace();
    await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    captureInvocationFailure.current = new Error('the capture action failed before returning');
    fireEvent.click(screen.getByRole('button', { name: 'Sign field.signature_a' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('the capture action failed before returning');
    await expectSubmitEnabled();
    captureInvocationFailure.current = undefined;

    fireEvent.click(submitButton());
    await screen.findByText(chromeFor('en').submitRefused);
    expect(submissionRequests).toBe(1);
  });

  it('re-enables Submit without an alert when the reader cancels a pending capture', async () => {
    let signatureRequests = 0;
    vi.stubGlobal(
      'fetch',
      workspaceFetch(() => {
        signatureRequests += 1;
        return Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE })));
      }),
    );
    mountWorkspace();
    await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    const dialog = await openSignatureDialog('field.signature_a');
    expectSubmitPending();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expectSubmitEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(signatureRequests).toBe(0);
  });

  it('submits after a pending capture is cancelled', async () => {
    let submissionRequests = 0;
    vi.stubGlobal(
      'fetch',
      workspaceFetch(
        () => Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
        () => {
          submissionRequests += 1;
          return Promise.resolve(new Response(JSON.stringify({ refused: {} }), { status: 422 }));
        },
      ),
    );
    mountWorkspace();
    await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    const dialog = await openSignatureDialog('field.signature_a');
    expectSubmitPending();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expectSubmitEnabled();

    fireEvent.click(submitButton());
    await screen.findByText(chromeFor('en').submitRefused);
    expect(submissionRequests).toBe(1);
  });

  it('keeps Submit disabled until the last of two overlapping captures settles', async () => {
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    const firstHit = Promise.withResolvers<void>();
    const secondHit = Promise.withResolvers<void>();
    vi.stubGlobal(
      'fetch',
      workspaceFetch((call) => {
        if (call === 1) {
          firstHit.resolve();
          return first.promise;
        }
        secondHit.resolve();
        return second.promise;
      }),
    );
    mountWorkspace();
    await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    await typeAndUseSignature('field.signature_a');
    await firstHit.promise;
    expectSubmitPending();
    await screen.findByText(chromeFor('en').submitApplyingSignature);

    await typeAndUseSignature('field.signature_b');
    await secondHit.promise;
    expectSubmitPending();

    first.resolve(new Response(JSON.stringify({ signature: SIGNATURE })));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Sign field.signature_a' }).hasAttribute('disabled'),
      ).toBe(false),
    );
    expectSubmitPending();
    expect(screen.queryByText(chromeFor('en').submitApplyingSignature)).not.toBeNull();

    second.resolve(new Response(JSON.stringify({ signature: SIGNATURE })));
    await expectSubmitEnabled();
    expect(screen.queryByText(chromeFor('en').submitApplyingSignature)).toBeNull();
  });

  it('keeps Submit busy and blocks submission across a Form-to-Schema tab round-trip while a signature capture is pending', async () => {
    const signer = Promise.withResolvers<Response>();
    const signerHit = Promise.withResolvers<void>();
    let submissionRequests = 0;
    const transport = workspaceFetch(
      () => {
        signerHit.resolve();
        return signer.promise;
      },
      () => {
        submissionRequests += 1;
        return Promise.resolve(new Response(JSON.stringify({ refused: {} }), { status: 422 }));
      },
    );
    let sessionRequests = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input, init) => {
        if (requestUrl(input).endsWith('/session')) sessionRequests += 1;
        return transport(input, init);
      }),
    );

    mountWorkspace();
    await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    await typeAndUseSignature('field.signature_a');
    await signerHit.promise;
    await waitFor(() => expectSubmitPending());
    expect(screen.queryByText(chromeFor('en').submitApplyingSignature)).not.toBeNull();

    let resolved = false;
    try {
      fireEvent.click(screen.getByRole('tab', { name: 'Schema' }));
      expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();

      fireEvent.click(screen.getByRole('tab', { name: 'Form' }));
      await screen.findByRole('button', { name: 'Submit' });

      expectSubmitPending();
      expect(screen.queryByText(chromeFor('en').submitApplyingSignature)).not.toBeNull();

      const form = submitButton().closest('form');
      if (form === null) throw new Error('the workspace did not render a form');
      const beforeSubmit = sessionRequests;
      fireEvent.submit(form);
      expect(sessionRequests).toBe(beforeSubmit);
      expect(submissionRequests).toBe(0);

      resolved = true;
      signer.resolve(new Response(null, { status: 503 }));
      await expectSubmitEnabled();
      expect(screen.queryByText(chromeFor('en').submitApplyingSignature)).toBeNull();
    } finally {
      if (!resolved) signer.resolve(new Response(null, { status: 503 }));
    }
  });
});

describe('SubmitPanel in-flight submission signature gating', () => {
  it('declines signature capture after publish seals the phase while the receipt is withheld', async () => {
    // A mounted Workspace DOM cannot reliably observe this interval because React commits the
    // receipt and runs the sealing layout effect before the next event task; this harness pins
    // the synchronous component contract instead.
    const admitted = admitFixture(PENDING_SIGNATURE_SOURCE);
    if (admitted.kind !== 'ready') throw new Error('pending-signatures fixture was refused');
    const fixture = admitted;
    const report = evaluateAdmitted(fixture, {});
    const record = servedPendingRecord();
    markServed();

    const submission = Promise.withResolvers<Response>();
    const submissionStarted = Promise.withResolvers<void>();
    let mediaRequests = 0;
    let signatureRequests = 0;
    let published: ShownReport | undefined;
    let capturedForm: FormHandle | undefined;
    const onReport = (next: ShownReport | undefined): void => {
      // Record the published receipt without applying it to the panel's `report` prop yet.
      if (next !== undefined) published = next;
    };
    const transport = workspaceFetch(
      () => {
        signatureRequests += 1;
        return Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE })));
      },
      () => {
        submissionStarted.resolve();
        return submission.promise;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input, init) => {
        if (requestUrl(input).endsWith('/media')) mediaRequests += 1;
        return transport(input, init);
      }),
    );

    function Harness({
      shownReport,
    }: {
      readonly shownReport: ShownReport | undefined;
    }): ReactElement {
      const form = useForm();
      const stage = useConfirmationStage();
      useEffect(() => {
        capturedForm = form;
      }, [form]);
      return (
        <SubmitPanel
          stage={stage}
          fixture={fixture}
          record={record}
          offlineMode="none"
          queueable
          principal="default"
          locale="en"
          width="measure"
          onSave={() => true}
          report={shownReport}
          onReport={onReport}
          onStartAnother={() => {}}
        />
      );
    }

    const initialValues = {};
    const idFactory = seededIdFactory('pending-signatures-seal');
    const panel = (shownReport: ShownReport | undefined): ReactElement => (
      <FormProvider
        compiled={fixture.artifact}
        initialValues={initialValues}
        idFactory={idFactory}
        env={record.env}
        context={record.context}
        overlay={record.overlay}
      >
        <Harness shownReport={shownReport} />
      </FormProvider>
    );

    const view = render(panel(undefined));
    const signButton = await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    fireEvent.click(submitButton());
    await submissionStarted.promise;
    submission.resolve(new Response(JSON.stringify({ report })));

    await waitFor(() => expect(published).toBeDefined());
    await waitFor(() => expect(submitButton().hasAttribute('disabled')).toBe(false));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(signButton);
    expect(screen.queryByRole('dialog')).toBeNull();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('No signature was captured.');
    expect(alert.textContent).toContain(chromeFor('en').signatureWhileSubmitting);
    expect(mediaRequests).toBe(0);
    expect(signatureRequests).toBe(0);
    expect(capturedForm?.getValues()['f_signature_a']).toBeUndefined();

    if (published === undefined) throw new Error('the submission did not publish a receipt');
    view.rerender(panel(published));
    await waitFor(() => {
      const sealed = document.querySelector('[data-sealed]');
      expect(sealed).not.toBeNull();
      expect(sealed?.hasAttribute('inert')).toBe(true);
    });
    expect(document.querySelector('[data-receipt] [data-report-origin="server"]')).not.toBeNull();
  });

  it('declines signature capture while a served submission is in flight and keeps the sealed receipt free of late writes', async () => {
    const admitted = admitFixture(PENDING_SIGNATURE_SOURCE);
    if (admitted.kind !== 'ready') throw new Error('pending-signatures fixture was refused');
    const report = evaluateAdmitted(admitted, {});

    const submission = Promise.withResolvers<Response>();
    const submissionStarted = Promise.withResolvers<void>();
    let postedBody: unknown;
    let mediaRequests = 0;
    let signatureRequests = 0;

    const transport = workspaceFetch(
      () => {
        signatureRequests += 1;
        return Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE })));
      },
      (init) => {
        postedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        submissionStarted.resolve();
        return submission.promise;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input, init) => {
        if (requestUrl(input).endsWith('/media')) mediaRequests += 1;
        return transport(input, init);
      }),
    );

    mountWorkspace();
    const signButton = await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    fireEvent.click(submitButton());
    await submissionStarted.promise;

    let resolved = false;
    try {
      fireEvent.click(signButton);
      expect(screen.queryByRole('dialog')).toBeNull();
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('No signature was captured.');
      expect(alert.textContent).toContain(chromeFor('en').signatureWhileSubmitting);
      expect(mediaRequests).toBe(0);
      expect(signatureRequests).toBe(0);

      resolved = true;
      submission.resolve(new Response(JSON.stringify({ report })));

      await waitFor(() => {
        const sealed = document.querySelector('[data-sealed]');
        expect(sealed).not.toBeNull();
        expect(sealed?.hasAttribute('inert')).toBe(true);
      });
      await waitFor(() => {
        expect(
          document.querySelector('[data-receipt] [data-report-origin="server"]'),
        ).not.toBeNull();
      });
      expect(postedBody).toEqual({
        clientId: expect.any(String),
        artifactVersion: expect.any(Number),
        values: {},
      });
      expect(mediaRequests).toBe(0);
      expect(signatureRequests).toBe(0);
      expect(screen.queryByText(/Signed/)).toBeNull();
    } finally {
      if (!resolved) submission.resolve(new Response(JSON.stringify({ report })));
    }
  });

  it('declines signature capture while a submission that falls back offline on 503 is in flight', async () => {
    const submission = Promise.withResolvers<Response>();
    const submissionStarted = Promise.withResolvers<void>();
    let mediaRequests = 0;
    let signatureRequests = 0;

    const transport = workspaceFetch(
      () => {
        signatureRequests += 1;
        return Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE })));
      },
      () => {
        submissionStarted.resolve();
        return submission.promise;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input, init) => {
        if (requestUrl(input).endsWith('/media')) mediaRequests += 1;
        return transport(input, init);
      }),
    );

    mountWorkspace();
    const signButton = await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    fireEvent.click(submitButton());
    await submissionStarted.promise;

    let resolved = false;
    try {
      fireEvent.click(signButton);
      expect(screen.queryByRole('dialog')).toBeNull();
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('No signature was captured.');
      expect(alert.textContent).toContain(chromeFor('en').signatureWhileSubmitting);
      expect(mediaRequests).toBe(0);
      expect(signatureRequests).toBe(0);

      resolved = true;
      submission.resolve(new Response(null, { status: 503 }));

      await waitFor(() => {
        const sealed = document.querySelector('[data-sealed]');
        expect(sealed).not.toBeNull();
        expect(sealed?.hasAttribute('inert')).toBe(true);
      });
      await waitFor(() => {
        expect(
          document.querySelector('[data-receipt] [data-report-origin="offline"]'),
        ).not.toBeNull();
      });
      const saved = readDraft('pending-signatures');
      expect(saved).toBeDefined();
      expect(saved?.values).toEqual({});
      expect(mediaRequests).toBe(0);
      expect(signatureRequests).toBe(0);
    } finally {
      if (!resolved) submission.resolve(new Response(null, { status: 503 }));
    }
  });

  it('declines capture after the form tab remounts during a submission', async () => {
    const admitted = admitFixture(PENDING_SIGNATURE_SOURCE);
    if (admitted.kind !== 'ready') throw new Error('pending-signatures fixture was refused');
    const report = evaluateAdmitted(admitted, {});
    const submission = Promise.withResolvers<Response>();
    const submissionStarted = Promise.withResolvers<void>();
    let mediaRequests = 0;
    let signatureRequests = 0;
    const transport = workspaceFetch(
      () => {
        signatureRequests += 1;
        return Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE })));
      },
      () => {
        submissionStarted.resolve();
        return submission.promise;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input, init) => {
        if (requestUrl(input).endsWith('/media')) mediaRequests += 1;
        return transport(input, init);
      }),
    );

    mountWorkspace();
    await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();
    fireEvent.click(submitButton());
    await submissionStarted.promise;

    let resolved = false;
    try {
      fireEvent.click(screen.getByRole('tab', { name: 'Schema' }));
      expect(screen.queryByRole('button', { name: 'Sign field.signature_a' })).toBeNull();
      fireEvent.click(screen.getByRole('tab', { name: 'Form' }));
      const remountedSign = await screen.findByRole('button', {
        name: 'Sign field.signature_a',
      });

      fireEvent.click(remountedSign);
      expect(screen.queryByRole('dialog')).toBeNull();
      const refusal = await screen.findByText(chromeFor('en').signatureWhileSubmitting);
      expect(refusal.parentElement?.textContent).toContain('No signature was captured.');
      expect(mediaRequests).toBe(0);
      expect(signatureRequests).toBe(0);

      resolved = true;
      submission.resolve(new Response(JSON.stringify({ report })));
      await waitFor(() => {
        expect(
          document.querySelector('[data-receipt] [data-report-origin="server"]'),
        ).not.toBeNull();
      });
      expect(screen.queryByText(/Signed/)).toBeNull();
    } finally {
      if (!resolved) submission.resolve(new Response(JSON.stringify({ report })));
    }
  });

  it('re-opens capture when a submission spanning a form tab remount is refused', async () => {
    const submission = Promise.withResolvers<Response>();
    const submissionStarted = Promise.withResolvers<void>();
    vi.stubGlobal(
      'fetch',
      workspaceFetch(
        () => Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
        () => {
          submissionStarted.resolve();
          return submission.promise;
        },
      ),
    );

    mountWorkspace();
    await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();
    fireEvent.click(submitButton());
    await submissionStarted.promise;

    let resolved = false;
    try {
      fireEvent.click(screen.getByRole('tab', { name: 'Schema' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Form' }));
      const remountedSign = await screen.findByRole('button', {
        name: 'Sign field.signature_a',
      });
      fireEvent.click(remountedSign);
      expect(screen.queryByRole('dialog')).toBeNull();
      await screen.findByText(chromeFor('en').signatureWhileSubmitting);

      resolved = true;
      submission.resolve(new Response(JSON.stringify({ refused: {} }), { status: 422 }));
      await expectSubmitEnabled();
      fireEvent.click(remountedSign);
      const dialog = await screen.findByRole('dialog');
      expect(dialog.getAttribute('data-capture-dialog')).toBe('signature');
    } finally {
      if (!resolved)
        submission.resolve(new Response(JSON.stringify({ refused: {} }), { status: 422 }));
    }
  });

  it('blocks a submission admitted in the same turn as a signature capture', async () => {
    const admitted = admitFixture(PENDING_SIGNATURE_SOURCE);
    if (admitted.kind !== 'ready') throw new Error('pending-signatures fixture was refused');
    const report = evaluateAdmitted(admitted, {});
    let sessionRequests = 0;
    let submissionRequests = 0;
    const transport = workspaceFetch(
      () => Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
      () => {
        submissionRequests += 1;
        return Promise.resolve(new Response(JSON.stringify({ report })));
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input, init) => {
        if (requestUrl(input).endsWith('/session')) sessionRequests += 1;
        return transport(input, init);
      }),
    );

    mountWorkspace();
    const signButton = await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();
    const form = submitButton().closest('form');
    if (form === null) throw new Error('the workspace did not render a form');
    const beforeSubmit = sessionRequests;

    act(() => {
      signButton.click();
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const dialog = await screen.findByRole('dialog');
    expect(dialog.getAttribute('data-capture-dialog')).toBe('signature');
    expect(sessionRequests).toBe(beforeSubmit);
    expect(submissionRequests).toBe(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('declines a capture admitted in the same turn as a submission', async () => {
    let submissionRequests = 0;
    vi.stubGlobal(
      'fetch',
      workspaceFetch(
        () => Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
        () => {
          submissionRequests += 1;
          return Promise.resolve(new Response(JSON.stringify({ refused: {} }), { status: 422 }));
        },
      ),
    );

    mountWorkspace();
    const signButton = await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    act(() => {
      submitButton().click();
      signButton.click();
    });

    expect(screen.queryByRole('dialog')).toBeNull();
    const refusal = await screen.findByText(chromeFor('en').signatureWhileSubmitting);
    expect(refusal.parentElement?.textContent).toContain('No signature was captured.');
    await screen.findByText(chromeFor('en').submitRefused);
    expect(submissionRequests).toBe(1);
  });

  it('re-opens the record for signing when a submission exits without a receipt', async () => {
    const submission = Promise.withResolvers<Response>();
    const submissionStarted = Promise.withResolvers<void>();
    vi.stubGlobal(
      'fetch',
      workspaceFetch(
        () => Promise.resolve(new Response(JSON.stringify({ signature: SIGNATURE }))),
        () => {
          submissionStarted.resolve();
          return submission.promise;
        },
      ),
    );

    mountWorkspace();
    const signButton = await screen.findByRole('button', { name: 'Sign field.signature_a' });
    await expectSubmitEnabled();

    fireEvent.click(submitButton());
    await submissionStarted.promise;

    let resolved = false;
    try {
      fireEvent.click(signButton);
      await screen.findByRole('alert');

      // The server refused the record, so nothing was sealed: signing is the normal forward
      // capture again, and the refusal must not have latched the record shut.
      resolved = true;
      submission.resolve(new Response(JSON.stringify({ refused: {} }), { status: 422 }));
      await screen.findByText(chromeFor('en').submitRefused);
      fireEvent.click(signButton);
      const dialog = await screen.findByRole('dialog');
      expect(dialog.getAttribute('data-capture-dialog')).toBe('signature');
    } finally {
      if (!resolved)
        submission.resolve(new Response(JSON.stringify({ refused: {} }), { status: 422 }));
    }
  });
});

describe('the React Compiler compiles the workspace and App', () => {
  /** One logged compiler event, kept from the logger the plugin reports through. */
  type CompilerEvent = {
    readonly fnName: string;
    readonly kind: LoggerEvent['kind'];
    readonly reason: string | undefined;
  };

  /** The compiler's own explanation, carried by the failure kinds that report one. */
  const reasonOf = (event: LoggerEvent): string | undefined => {
    switch (event.kind) {
      case 'CompileError':
      case 'CompileDiagnostic':
        return event.detail.reason;
      case 'CompileSkip':
        return event.reason;
      case 'PipelineError':
        return event.data;
      default:
        return undefined;
    }
  };

  /** The events that mean the compiler did not compile something it looked at. */
  const isBailout = (event: CompilerEvent): boolean =>
    event.kind !== 'CompileSuccess' &&
    event.kind !== 'Timing' &&
    event.kind !== 'AutoDepsDecorations' &&
    event.kind !== 'AutoDepsEligible';

  const compileModule = (filename: string): readonly CompilerEvent[] => {
    const logged: CompilerEvent[] = [];
    transformSync(readFileSync(path.resolve(import.meta.dirname, '..', filename), 'utf8'), {
      filename,
      babelrc: false,
      configFile: false,
      parserOpts: { sourceType: 'module', plugins: ['typescript', 'jsx'] },
      plugins: [
        [
          reactCompiler,
          {
            // `none` keeps the logger authoritative: the plugin reports the bailout and falls
            // back instead of throwing, so one run names every failure in the module.
            panicThreshold: 'none',
            logger: {
              logEvent: (_filename: string | null, event: LoggerEvent): void => {
                logged.push({
                  fnName: 'fnName' in event && event.fnName !== null ? event.fnName : '<anonymous>',
                  kind: event.kind,
                  reason: reasonOf(event),
                });
              },
            },
          },
        ],
      ],
    });
    return logged;
  };

  // Compiling the whole module is CPU-bound (seconds, not milliseconds), so an explicit ceiling
  // keeps full-suite CPU contention from tripping the default 5 s case guard, the same way the
  // library's own compiler gate bounds its sweep.
  it('compiles SubmitPanel and reports no bailouts in the module', () => {
    // The Vite build runs the compiler over this module, and a bailout there is silent: the
    // component ships unoptimised while every gate stays green. Running the plugin itself, with
    // its logger attached the way the library's own compiler gate does, turns a bailout into a
    // failure that names the function.
    const logged = compileModule('workspace.tsx');
    expect(logged.filter(isBailout)).toEqual([]);
    expect(
      logged.some((event) => event.kind === 'CompileSuccess' && event.fnName === 'SubmitPanel'),
    ).toBe(true);
  }, 30_000);

  it('compiles App and reports no bailouts in the module', () => {
    const logged = compileModule('App.tsx');
    expect(logged.filter(isBailout)).toEqual([]);
    expect(logged.some((event) => event.kind === 'CompileSuccess' && event.fnName === 'App')).toBe(
      true,
    );
  }, 30_000);
});

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import {
  FormProvider,
  renderLayout,
  seededIdFactory,
  useField,
  useFormHandle,
} from '@azx-pbc/axiom-react';
import type { FormHandle, RenderControlNode } from '@azx-pbc/axiom-react';
import type { CompiledField, CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import {
  Control,
  HostActionsContext,
  HostCopyContext,
  RenderedForm,
  createHostAbortController,
  hostCopy,
} from '@azx-pbc/axiom-native';
import type {
  ControlComponent,
  ControlComponentProps,
  HostAbortSignal,
  HostActions,
  HostPositionResult,
} from '@azx-pbc/axiom-native';
import { useCaptureRequest } from '@azx-pbc/axiom-react';
import { Pressable } from 'react-native';

/**
 * Cancellation of the device work a capture starts.
 *
 * A native scanner, camera, signing sheet or permission prompt is foreground work the host opens,
 * and the renderer cannot close it. Every capture request therefore carries a signal, which the
 * host watches; it aborts when the control leaves the page or when the record resets. A settlement
 * releases the signal instead, so an ordinary answer is never reported to the host as a
 * cancellation.
 *
 * One document paints all four capture controls in a single session, so each case exercises the
 * same production wiring the renderer ships: the control dispatch, the keyed entries, and the
 * shared `useBindingAttempt` lifetime.
 */

afterEach(cleanup);

const ENGLISH = hostCopy('en');

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_signature',
    primitive: 'signature_ref',
    control: 'signature_capture',
    labelKey: 'l.signature',
  },
  { fieldId: 'f_media', primitive: 'media_ref', control: 'media_capture', labelKey: 'l.media' },
  { fieldId: 'f_code', primitive: 'string', control: 'barcode', labelKey: 'l.code' },
  { fieldId: 'f_position', primitive: 'coordinate', control: 'map', labelKey: 'l.position' },
];

const SCHEMA: CompiledSchema = {
  schemaId: 'native_capture_cancellation',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: FIELDS.map((field) => ({
        kind: 'field' as const,
        fieldId: field.fieldId,
        colSpan: 1,
      })),
    },
  ],
};

const MEDIA: WireRecord = {
  id: 'm_late_1',
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  byteSize: 4096,
  status: 'READY',
  tags: [],
};

const POSITION: HostPositionResult = {
  outcome: 'granted',
  latitude: -33.8688,
  longitude: 151.2093,
};

/** The part of every native capture request this suite reads. */
interface RecordedRequest {
  readonly signal?: HostAbortSignal | undefined;
}

/**
 * A host whose every capture is held open.
 *
 * Each call builds fresh closures over the same pending answers, so a render with new callback
 * identities is the same host and not a new one, while the identity it presents does change.
 */
interface CaptureHost {
  readonly actions: () => HostActions;
  readonly requestsOf: (fieldId: string) => readonly RecordedRequest[];
  readonly signalOf: (fieldId: string) => HostAbortSignal | undefined;
  /** Answers every pending capture with values a live control would write. */
  readonly settleAll: () => Promise<void>;
  /** Rejects every pending capture the way a failing host does. */
  readonly rejectAll: () => Promise<void>;
}

interface Answers {
  readonly signature: PromiseWithResolvers<string | undefined>;
  readonly media: PromiseWithResolvers<WireRecord | undefined>;
  readonly barcode: PromiseWithResolvers<string | undefined>;
  readonly position: PromiseWithResolvers<HostPositionResult>;
}

function freshAnswers(): Answers {
  return {
    signature: Promise.withResolvers<string | undefined>(),
    media: Promise.withResolvers<WireRecord | undefined>(),
    barcode: Promise.withResolvers<string | undefined>(),
    position: Promise.withResolvers<HostPositionResult>(),
  };
}

function captureHostWith(afterRecord: () => void): CaptureHost {
  const answers = freshAnswers();
  const requests = new Map<string, RecordedRequest[]>();
  const record = (fieldId: string, request: RecordedRequest): void => {
    const seen = requests.get(fieldId) ?? [];
    seen.push(request);
    requests.set(fieldId, seen);
    afterRecord();
  };
  return {
    actions: () => ({
      captureSignature: (fieldId, request) => {
        record(fieldId, request ?? {});
        return answers.signature.promise;
      },
      captureMedia: (fieldId, request) => {
        record(fieldId, request ?? {});
        return answers.media.promise;
      },
      scanBarcode: (fieldId, request) => {
        record(fieldId, request ?? {});
        return answers.barcode.promise;
      },
      capturePosition: (fieldId, request) => {
        record(fieldId, request ?? {});
        return answers.position.promise;
      },
    }),
    requestsOf: (fieldId) => requests.get(fieldId) ?? [],
    signalOf: (fieldId) => requests.get(fieldId)?.at(-1)?.signal,
    settleAll: async () => {
      answers.signature.resolve(undefined);
      answers.media.resolve(MEDIA);
      answers.barcode.resolve('LATE-CODE');
      answers.position.resolve(POSITION);
      await Promise.all([
        answers.signature.promise,
        answers.media.promise,
        answers.barcode.promise,
        answers.position.promise,
      ]);
    },
    rejectAll: async () => {
      answers.signature.reject(new Error('the signer failed'));
      answers.media.reject(new Error('the picker failed'));
      answers.barcode.reject(new Error('the scanner failed'));
      answers.position.reject(new Error('the location request failed'));
      await Promise.all(
        [
          answers.signature.promise,
          answers.media.promise,
          answers.barcode.promise,
          answers.position.promise,
        ].map((answer) => answer.catch(() => undefined)),
      );
    },
  };
}

function Value({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <span data-testid={`value:${fieldId}`}>{JSON.stringify(field.value ?? null)}</span>;
}

function HandleBridge({ publish }: { readonly publish: (handle: FormHandle) => void }): null {
  publish(useFormHandle());
  return null;
}

interface SurfaceProps {
  readonly host: CaptureHost;
  readonly shown: boolean;
  readonly hidden: boolean;
  readonly onHandle: (handle: FormHandle) => void;
}

function Surface({ host, shown, hidden, onHandle }: SurfaceProps): ReactElement {
  return (
    <HostCopyContext.Provider value={ENGLISH}>
      <HostActionsContext.Provider value={host.actions()}>
        <FormProvider
          compiled={SCHEMA}
          initialValues={{ f_signature: null, f_media: null, f_code: null, f_position: null }}
          access={FIELDS.map((field) => ({
            fieldId: field.fieldId,
            access: hidden ? 'hidden' : 'read_write',
          }))}
          idPrefix="capture-cancellation"
          idFactory={seededIdFactory('capture-cancellation')}
        >
          {shown ? <RenderedForm fields={FIELDS} translate={(key) => key} /> : null}
          {FIELDS.map((field) => (
            <Value key={field.fieldId} fieldId={field.fieldId} />
          ))}
          <HandleBridge publish={onHandle} />
        </FormProvider>
      </HostActionsContext.Provider>
    </HostCopyContext.Provider>
  );
}

interface MountedCapture {
  readonly host: CaptureHost;
  /** Removes the painted form while the session and its readers stay mounted. */
  readonly leave: () => void;
  /** Hides every binding through the access overlay, which unmounts each control. */
  readonly hideByAccess: () => void;
  /** Re-renders the same session, which hands the controls fresh host callback identities. */
  readonly refresh: () => void;
  readonly reset: () => void;
  readonly signals: () => readonly (HostAbortSignal | undefined)[];
  readonly values: () => readonly string[];
}

function captureHost(): CaptureHost {
  return captureHostWith(() => {});
}

function throwingCaptureHost(): CaptureHost {
  return captureHostWith(() => {
    throw new Error('the device capability could not open');
  });
}

function mountedCapture(host: CaptureHost = captureHost()): MountedCapture {
  let shown = true;
  let hidden = false;
  let handle: FormHandle | undefined;
  const tree = (): ReactElement => (
    <Surface
      host={host}
      shown={shown}
      hidden={hidden}
      onHandle={(next) => {
        handle = next;
      }}
    />
  );
  const view = render(tree());
  const rerender = (): void => {
    view.rerender(tree());
  };
  return {
    host,
    leave: () => {
      shown = false;
      rerender();
    },
    hideByAccess: () => {
      hidden = true;
      rerender();
    },
    refresh: rerender,
    reset: () => {
      act(() => {
        handle?.reset({});
      });
    },
    signals: () => FIELDS.map((field) => host.signalOf(field.fieldId)),
    values: () =>
      FIELDS.map((field) => screen.getByTestId(`value:${field.fieldId}`).textContent ?? ''),
  };
}

function controlOf(fieldId: string): HTMLElement {
  return screen.getByTestId(`control:${fieldId}:`);
}

function triggerOf(fieldId: string): HTMLElement {
  return within(controlOf(fieldId)).getByRole('button');
}

function startCaptures(): void {
  for (const field of FIELDS) fireEvent.click(triggerOf(field.fieldId));
}

describe('a native capture request carries a cancellation signal', () => {
  it('hands every control a live platform signal', () => {
    const mounted = mountedCapture();
    startCaptures();

    const signals = mounted.signals();
    expect(signals).toHaveLength(FIELDS.length);
    for (const signal of signals) {
      // The renderer's type is structural, but the value must be the platform's own signal: a
      // host observes it with platform APIs, and a stand-in would not behave like one.
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal?.aborted).toBe(false);
    }
  });

  it('refuses every capture a runtime without AbortController cannot cancel', () => {
    // Hermes is the renderer's target, not a guarantee of the controller. A device that cannot
    // cancel a capture must not open one, so the host is never asked.
    vi.stubGlobal('AbortController', undefined);
    try {
      const mounted = mountedCapture();
      startCaptures();

      for (const field of FIELDS) {
        expect(mounted.host.requestsOf(field.fieldId)).toHaveLength(0);
        expect(triggerOf(field.fieldId).getAttribute('aria-disabled')).not.toBe('true');
      }
      // Each control states the refusal using only its localized catalogue sentences, with no
      // unlocalized implementation prose leaked to the reader.
      expect(within(controlOf('f_signature')).getByRole('alert').textContent).toBe(
        `${ENGLISH.captureFailed()}${ENGLISH.signerFailed()}`,
      );
      expect(within(controlOf('f_media')).getByRole('alert').textContent).toBe(
        ENGLISH.mediaFailed(),
      );
      expect(within(controlOf('f_code')).getByRole('alert').textContent).toBe(
        ENGLISH.barcodeFailed(),
      );
      expect(within(controlOf('f_position')).getByRole('alert').textContent).toBe(
        ENGLISH.positionFailed(),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('aborts every in-flight signal when its binding is hidden', () => {
    const mounted = mountedCapture();
    startCaptures();

    mounted.hideByAccess();

    for (const signal of mounted.signals()) expect(signal?.aborted).toBe(true);
    expect(screen.queryByTestId('control:f_code:')).toBeNull();
  });

  it.each(['resolve', 'reject'] as const)(
    'aborts every in-flight signal when the controls leave the page, and ignores a late %s',
    async (outcome) => {
      const mounted = mountedCapture();
      startCaptures();

      const listeners = mounted.signals().map((signal) => {
        const listener = vi.fn<() => void>();
        signal?.addEventListener('abort', listener);
        return listener;
      });
      mounted.leave();

      for (const signal of mounted.signals()) expect(signal?.aborted).toBe(true);
      for (const listener of listeners) expect(listener).toHaveBeenCalledTimes(1);

      // The host answers after the controls are gone. The session is still mounted, so a write that
      // slipped through would be visible in the readers, and a reflected rejection would paint an
      // alert beside a binding nothing is waiting on.
      await act(async () => {
        await (outcome === 'resolve' ? mounted.host.settleAll() : mounted.host.rejectAll());
      });
      expect(mounted.values()).toEqual(['null', 'null', 'null', 'null']);
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it('aborts every in-flight signal when the session resets, and waits for the reader again', () => {
    const mounted = mountedCapture();
    startCaptures();
    const firstSignals = mounted.signals();

    mounted.reset();

    for (const signal of firstSignals) expect(signal?.aborted).toBe(true);
    for (const field of FIELDS) {
      expect(triggerOf(field.fieldId).getAttribute('aria-disabled')).not.toBe('true');
    }

    // Starting each capture again after reset must hand the host a fresh live signal.
    startCaptures();
    const secondSignals = mounted.signals();
    for (const [index, field] of FIELDS.entries()) {
      expect(mounted.host.requestsOf(field.fieldId)).toHaveLength(2);
      const first = firstSignals[index];
      const second = secondSignals[index];
      expect(second).toBeInstanceOf(AbortSignal);
      expect(second).not.toBe(first);
      expect(second?.aborted).toBe(false);
    }

    mounted.leave();
    for (const second of secondSignals) expect(second?.aborted).toBe(true);
  });

  it('releases a settled capture instead of aborting it on a later unmount', async () => {
    const mounted = mountedCapture();
    startCaptures();

    await act(async () => {
      await mounted.host.settleAll();
    });
    mounted.leave();

    // An ordinary answer must not arrive at the host as a cancellation of work it completed.
    for (const signal of mounted.signals()) expect(signal?.aborted).toBe(false);
  });

  it('releases a rejected capture instead of aborting it on a later unmount', async () => {
    const mounted = mountedCapture();
    startCaptures();

    await act(async () => {
      await mounted.host.rejectAll();
    });
    mounted.leave();

    for (const signal of mounted.signals()) expect(signal?.aborted).toBe(false);
  });

  it('releases a synchronously refused capture instead of aborting it on a later unmount', () => {
    const mounted = mountedCapture(throwingCaptureHost());
    startCaptures();

    mounted.leave();

    for (const signal of mounted.signals()) expect(signal?.aborted).toBe(false);
  });

  it('keeps an in-flight capture when the host presents fresh callback identities', () => {
    const mounted = mountedCapture();
    startCaptures();
    const started = mounted.signals();

    mounted.refresh();

    expect(mounted.signals()).toEqual(started);
    for (const signal of started) expect(signal?.aborted).toBe(false);
    for (const field of FIELDS) expect(mounted.host.requestsOf(field.fieldId)).toHaveLength(1);
  });
});

/** The typed render node one binding paints, for a host that rebinds a `Control` slot. */
function barcodeNode(schema: CompiledSchema, fieldId: string): RenderControlNode {
  const [node] = renderLayout({
    layout: [{ kind: 'field', nodeId: 'selected', fieldId, colSpan: 1, visible: true }],
    fields: schema.fields,
    translate: (key) => key,
  });
  if (node?.kind !== 'field') throw new Error('the rebind fixture painted no barcode control');
  return node;
}

describe('a capture control rebound to another binding', () => {
  const CODE: CompiledField = {
    fieldId: 'f_code',
    primitive: 'string',
    control: 'barcode',
    labelKey: 'l.code',
  };
  const REBIND_SCHEMA: CompiledSchema = {
    schemaId: 'native_capture_rebind',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [CODE, { ...CODE, fieldId: 'f_other' }],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_code', colSpan: 1 }],
      },
    ],
  };

  function ReboundSurface({
    host,
    fieldId,
  }: {
    readonly host: CaptureHost;
    readonly fieldId: string;
  }): ReactElement {
    return (
      <HostCopyContext.Provider value={ENGLISH}>
        <HostActionsContext.Provider value={host.actions()}>
          <FormProvider
            compiled={REBIND_SCHEMA}
            initialValues={{ f_code: null, f_other: null }}
            access={[
              { fieldId: 'f_code', access: 'read_write' },
              { fieldId: 'f_other', access: 'read_write' },
            ]}
            idPrefix="capture-rebind"
            idFactory={seededIdFactory('capture-rebind')}
          >
            <Control node={barcodeNode(REBIND_SCHEMA, fieldId)} translate={(key) => key} />
          </FormProvider>
        </HostActionsContext.Provider>
      </HostCopyContext.Provider>
    );
  }

  it('aborts the signal the binding it no longer shows owns', () => {
    const host = captureHost();
    const view = render(<ReboundSurface host={host} fieldId="f_code" />);
    fireEvent.click(within(screen.getByTestId('control:f_code:')).getByRole('button'));

    view.rerender(<ReboundSurface host={host} fieldId="f_other" />);

    expect(screen.queryByTestId('control:f_code:')).toBeNull();
    expect(
      within(screen.getByTestId('control:f_other:'))
        .getByRole('button')
        .getAttribute('aria-disabled'),
    ).not.toBe('true');
    expect(host.signalOf('f_code')?.aborted).toBe(true);
  });
});

const CUSTOM_CAPTURE_SCHEMA: CompiledSchema = {
  schemaId: 'native_custom_capture_controller',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_code', primitive: 'string', control: 'barcode', labelKey: 'l.code' }],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_code', colSpan: 1 }],
    },
  ],
};

/** What the custom scan control reports to the test that mounted it. */
interface CustomCaptureSink {
  readonly onSignal: (signal: HostAbortSignal) => void;
  /** The promise `invoke` returns, so the test can release a capture it never answered. */
  readonly settled: Promise<string | undefined>;
}

/**
 * A custom barcode control that asks the published native root for its controller.
 *
 * This is the wiring a custom control outside the package uses: `createHostAbortController`
 * imported from `@azx-pbc/axiom-native` and handed straight to `useCaptureRequest`, with no
 * built-in capture control in sight.
 */
function customScanControl(sink: CustomCaptureSink): ControlComponent {
  return function CustomScanControl(props: ControlComponentProps): ReactElement {
    const capture = useCaptureRequest({
      writer: props.field.setValue,
      retire: () => undefined,
      createController: createHostAbortController,
    });
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="custom scan"
        disabled={capture.pending}
        onPress={() => {
          capture.start({
            invoke: (signal) => {
              sink.onSignal(signal);
              return sink.settled;
            },
            onSuccess: () => undefined,
            onError: () => undefined,
            onUnavailable: () => undefined,
          });
        }}
      />
    );
  };
}

function CustomCaptureSurface(props: {
  readonly control: ControlComponent;
  readonly onHandle: (handle: FormHandle) => void;
}): ReactElement {
  return (
    <HostCopyContext.Provider value={ENGLISH}>
      <FormProvider
        compiled={CUSTOM_CAPTURE_SCHEMA}
        initialValues={{ f_code: null }}
        access={[{ fieldId: 'f_code', access: 'read_write' }]}
        idPrefix="custom-capture"
        idFactory={seededIdFactory('custom-capture')}
      >
        <RenderedForm
          fields={CUSTOM_CAPTURE_SCHEMA.fields}
          translate={(key) => key}
          components={{ barcode: props.control }}
        />
        <HandleBridge publish={props.onHandle} />
      </FormProvider>
    </HostCopyContext.Provider>
  );
}

/** One capture started on a mounted custom control, and the exits that cancel it. */
interface MountedCustomCapture {
  /** The signal the active capture handed the host, recorded once. */
  readonly signal: HostAbortSignal | undefined;
  readonly leave: () => void;
  readonly reset: () => void;
  /** Releases the capture's never-settled invoke promise, so nothing dangles past the test. */
  readonly release: () => void;
}

/** Mounts the custom control on a session and starts one capture by pressing its trigger. */
function mountedCustomCapture(): MountedCustomCapture {
  const signals: HostAbortSignal[] = [];
  const settled = Promise.withResolvers<string | undefined>();
  const CustomScan = customScanControl({
    onSignal: (signal) => signals.push(signal),
    settled: settled.promise,
  });
  let handle: FormHandle | undefined;
  const view = render(
    <CustomCaptureSurface
      control={CustomScan}
      onHandle={(next) => {
        handle = next;
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'custom scan' }));
  return {
    signal: signals[0],
    leave: () => view.unmount(),
    reset: () => {
      act(() => {
        handle?.reset({});
      });
    },
    release: () => settled.resolve(undefined),
  };
}

describe('a custom control requests its controller from the native root', () => {
  it('delivers a live platform signal to the host and aborts it when the control unmounts', () => {
    const mounted = mountedCustomCapture();
    expect(mounted.signal).toBeInstanceOf(AbortSignal);
    expect(mounted.signal?.aborted).toBe(false);

    mounted.leave();
    expect(mounted.signal?.aborted).toBe(true);
    mounted.release();
  });

  it('delivers a live platform signal to the host and aborts it when the record resets', () => {
    const mounted = mountedCustomCapture();
    expect(mounted.signal).toBeInstanceOf(AbortSignal);
    expect(mounted.signal?.aborted).toBe(false);

    mounted.reset();
    expect(mounted.signal?.aborted).toBe(true);
    mounted.release();
  });
});

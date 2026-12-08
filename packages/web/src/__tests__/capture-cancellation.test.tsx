// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useFormHandle } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import type { CompiledSchema, Control, WireRecord } from '@azx-pbc/axiom-runtime';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { HostActionsContext, RenderedForm } from '@azx-pbc/axiom-web';
import type { HostActions, HostPositionResult } from '@azx-pbc/axiom-web';
import { FieldValueReader, schemaFor, storedValue } from './control-harness.js';
import type { ControlFixture } from './control-harness.js';

/**
 * Cancellation of the host work a capture starts.
 *
 * Every capture control hands its host a signal beside the field's label: the host's scanner,
 * camera, signing dialog or permission prompt is foreground work Axiom cannot close itself, and
 * the answer it would return is already dropped once the control stops belonging to the session.
 * The cases below drive each control family through the real session and assert only what a host
 * observes: the request's signal, when it aborts, and that a settlement never slips through.
 *
 * The request's own metadata is pinned in each control's owning suite. This module owns the
 * lifetime contract the five share, so a control that forgot to register its abort, or that kept
 * its controller after settling, fails the same way whichever control it is.
 */

afterEach(cleanup);

/** One settled `media_ref`, so a late media answer would write something visible. */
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
  capturedAt: '2026-09-02T11:00:00.000Z',
};

/** The host's answer to one capture, held so a case settles it at a known instant. */
interface PendingAnswer {
  /**
   * The host capabilities as a fresh object with fresh callbacks, the way a page that inlines its
   * closures hands them down on every render.
   */
  readonly actions: () => HostActions;
  /** The same boundary refusing synchronously before it can return a promise. */
  readonly throwingActions: () => HostActions;
  readonly settle: () => Promise<void>;
  readonly reject: () => Promise<void>;
}

/** One capture control, the declaration it needs, and how its host port answers. */
interface CaptureSurface {
  readonly name: string;
  readonly control: Control;
  readonly fixture: ControlFixture;
  /** The accessible name of the button that starts this control's capture. */
  readonly trigger: RegExp;
  readonly host: (onRequest: (signal: AbortSignal | undefined) => void) => PendingAnswer;
}

function settleWith<T>(
  pending: { readonly promise: Promise<T>; readonly resolve: (value: T) => void },
  value: T,
): () => Promise<void> {
  return async () => {
    pending.resolve(value);
    await pending.promise;
  };
}

function rejectWith<T>(pending: PromiseWithResolvers<T>): () => Promise<void> {
  return async () => {
    pending.reject(new Error('the host refused the capture'));
    await pending.promise.catch(() => undefined);
  };
}

/** A scalar or list media control; both run the same `captureMedia` contract. */
function mediaSurface(name: string, control: Control, fixture: ControlFixture): CaptureSurface {
  return {
    name,
    control,
    fixture,
    trigger: /Attach/u,
    host: (onRequest) => {
      const pending = Promise.withResolvers<WireRecord | undefined>();
      const actionsAfter = (afterRequest: () => void): HostActions => ({
        captureMedia: (_fieldId, request) => {
          onRequest(request?.signal);
          afterRequest();
          return pending.promise;
        },
      });
      return {
        actions: () => actionsAfter(() => {}),
        throwingActions: () =>
          actionsAfter(() => {
            throw new Error('the picker could not open');
          }),
        settle: settleWith(pending, MEDIA),
        reject: rejectWith(pending),
      };
    },
  };
}

const SURFACES: readonly CaptureSurface[] = [
  {
    name: 'signature capture',
    control: 'signature_capture',
    fixture: { primitive: 'signature_ref' },
    trigger: /Sign/u,
    host: (onRequest) => {
      const pending = Promise.withResolvers<string | undefined>();
      const actionsAfter = (afterRequest: () => void): HostActions => ({
        captureSignature: (_fieldId, request) => {
          onRequest(request?.signal);
          afterRequest();
          return pending.promise;
        },
      });
      return {
        actions: () => actionsAfter(() => {}),
        throwingActions: () =>
          actionsAfter(() => {
            throw new Error('the signer could not open');
          }),
        settle: settleWith(pending, 'Late signer failure'),
        reject: rejectWith(pending),
      };
    },
  },
  mediaSurface('scalar media capture', 'media_capture', { primitive: 'media_ref' }),
  mediaSurface('media list capture', 'tags', {
    primitive: 'array',
    field: { items: { primitive: 'media_ref' }, rowKey: { mode: 'assigned' } },
  }),
  {
    name: 'barcode scan',
    control: 'barcode',
    fixture: { primitive: 'string' },
    trigger: /Scan barcode/u,
    host: (onRequest) => {
      const pending = Promise.withResolvers<string | undefined>();
      const actionsAfter = (afterRequest: () => void): HostActions => ({
        scanBarcode: (_fieldId, request) => {
          onRequest(request?.signal);
          afterRequest();
          return pending.promise;
        },
      });
      return {
        actions: () => actionsAfter(() => {}),
        throwingActions: () =>
          actionsAfter(() => {
            throw new Error('the scanner could not open');
          }),
        settle: settleWith(pending, 'LATE-CODE'),
        reject: rejectWith(pending),
      };
    },
  },
  {
    name: 'position capture',
    control: 'map',
    fixture: { primitive: 'coordinate' },
    trigger: /Use my location/u,
    host: (onRequest) => {
      const pending = Promise.withResolvers<HostPositionResult>();
      const actionsAfter = (afterRequest: () => void): HostActions => ({
        capturePosition: (_fieldId, request) => {
          onRequest(request?.signal);
          afterRequest();
          return pending.promise;
        },
      });
      return {
        actions: () => actionsAfter(() => {}),
        throwingActions: () =>
          actionsAfter(() => {
            throw new Error('the location request could not open');
          }),
        settle: settleWith(pending, POSITION),
        reject: rejectWith(pending),
      };
    },
  },
];

/** The signals the host was handed, in request order, and its held answer. */
interface Recorder {
  readonly requests: readonly (AbortSignal | undefined)[];
  readonly capture: PendingAnswer;
}

function recordHost(surface: CaptureSurface): Recorder {
  const requests: (AbortSignal | undefined)[] = [];
  const capture = surface.host((signal) => requests.push(signal));
  return { requests, capture };
}

interface MountedCapture {
  readonly container: HTMLElement;
  /** Takes the control off the page while its session and value reader stay mounted. */
  readonly hide: () => void;
  /** Re-renders the same session, which rebuilds the host's inline callbacks. */
  readonly rebindHost: () => void;
  readonly reset: () => void;
}

function HandleBridge({ publish }: { readonly publish: (handle: FormHandle) => void }): null {
  publish(useFormHandle());
  return null;
}

function mountCapture(
  control: Control,
  fixture: ControlFixture,
  actions: () => HostActions,
): MountedCapture {
  const schema: CompiledSchema = schemaFor(control, fixture, { required: false });
  let shown = true;
  let handle: FormHandle | undefined;
  const tree = (): ReactElement => (
    <HostActionsContext.Provider value={actions()}>
      <FormProvider
        compiled={schema}
        initialValues={{ f_value: null }}
        access={[{ fieldId: 'f_value', access: 'read_write' }]}
        idPrefix="capture-cancellation"
        idFactory={seededIdFactory('capture-cancellation')}
      >
        {shown ? <RenderedForm fields={schema.fields} translate={(key) => key} /> : null}
        <FieldValueReader />
        <HandleBridge
          publish={(next) => {
            handle = next;
          }}
        />
      </FormProvider>
    </HostActionsContext.Provider>
  );
  const view = render(tree());
  return {
    container: view.container,
    hide: () => {
      shown = false;
      view.rerender(tree());
    },
    rebindHost: () => {
      view.rerender(tree());
    },
    reset: () => {
      act(() => {
        handle?.reset({ f_value: null });
      });
    },
  };
}

describe('a capture request carries a cancellation signal', () => {
  it.each(SURFACES)(
    'the $name signal is live and aborts when the control leaves the page',
    async (surface) => {
      const { requests, capture } = recordHost(surface);
      const mounted = mountCapture(surface.control, surface.fixture, capture.actions);
      fireEvent.click(screen.getByRole('button', { name: surface.trigger }));

      const signal = requests[0];
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal?.aborted).toBe(false);

      const listener = vi.fn<() => void>();
      signal?.addEventListener('abort', listener);
      mounted.hide();

      expect(signal?.aborted).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);
      // The host answers after the control is gone. Nothing may be written through the session
      // that is still mounted behind the reader.
      await act(async () => {
        await capture.settle();
      });
      expect(storedValue(mounted.container)).toBeNull();
    },
  );

  it.each(SURFACES)('the $name signal aborts when the record resets', (surface) => {
    const { requests, capture } = recordHost(surface);
    const mounted = mountCapture(surface.control, surface.fixture, capture.actions);
    const trigger = screen.getByRole('button', { name: surface.trigger });
    fireEvent.click(trigger);

    const firstSignal = requests[0];
    mounted.reset();

    expect(firstSignal?.aborted).toBe(true);
    // The control's resting state is restored before the host is told: the trigger waits again.
    expect(trigger).toHaveProperty('disabled', false);

    // Starting a new capture after reset hands the host a fresh live signal rather than the
    // aborted one from before the reset.
    fireEvent.click(trigger);
    expect(requests).toHaveLength(2);
    const secondSignal = requests[1];
    expect(secondSignal).toBeInstanceOf(AbortSignal);
    expect(secondSignal).not.toBe(firstSignal);
    expect(secondSignal?.aborted).toBe(false);

    mounted.hide();
    expect(secondSignal?.aborted).toBe(true);
  });

  it.each(SURFACES)(
    'a settled $name capture is not aborted by a later unmount',
    async (surface) => {
      const { requests, capture } = recordHost(surface);
      const mounted = mountCapture(surface.control, surface.fixture, capture.actions);
      fireEvent.click(screen.getByRole('button', { name: surface.trigger }));

      await act(async () => {
        await capture.settle();
      });
      mounted.hide();

      // The capture already finished, so its controller must have been released rather than
      // aborted after the fact: a host would otherwise see a cancellation for work it completed.
      expect(requests[0]?.aborted).toBe(false);
    },
  );

  it.each(SURFACES)(
    'a rejected $name capture is not aborted by a later unmount',
    async (surface) => {
      const { requests, capture } = recordHost(surface);
      const mounted = mountCapture(surface.control, surface.fixture, capture.actions);
      fireEvent.click(screen.getByRole('button', { name: surface.trigger }));

      await act(async () => {
        await capture.reject();
      });
      mounted.hide();

      expect(requests[0]?.aborted).toBe(false);
    },
  );

  it.each(SURFACES)(
    'a synchronously refused $name capture is not aborted by a later unmount',
    (surface) => {
      const { requests, capture } = recordHost(surface);
      const mounted = mountCapture(surface.control, surface.fixture, capture.throwingActions);
      fireEvent.click(screen.getByRole('button', { name: surface.trigger }));

      mounted.hide();

      expect(requests[0]?.aborted).toBe(false);
    },
  );

  it.each(SURFACES)(
    'a re-render with fresh host callbacks does not cancel an in-flight $name',
    (surface) => {
      const { requests, capture } = recordHost(surface);
      const mounted = mountCapture(surface.control, surface.fixture, capture.actions);
      fireEvent.click(screen.getByRole('button', { name: surface.trigger }));

      mounted.rebindHost();

      expect(requests).toHaveLength(1);
      expect(requests[0]?.aborted).toBe(false);
    },
  );
});

// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useFormHandle, useWatch } from '@azx-pbc/axiom-react';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { FormCopyContext, HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { HostActions, HostPositionResult, PositionCaptureRequest } from '@azx-pbc/axiom-web';
import { readArtifact } from '@azx-pbc/example-shared/fixtures';
import type { FixtureSource } from '@azx-pbc/example-shared/fixtures';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import coordinateCaptureArtifact from '../../../../spec/corpus/business-process/coordinate-capture/artifact.json';
import coordinateCaptureVector from '../../../../spec/corpus/business-process/coordinate-capture/vector.json';
import { ControlsFixture } from '../controls-fixture';
import { withPreviewLayout } from '../form-support';
import { Workspace } from '../workspace';
import { clearHostState } from './open-fixture';

interface CaptureObservationHook {
  readonly before?: (request: PositionCaptureRequest | undefined) => void;
  readonly after?: (
    request: PositionCaptureRequest | undefined,
    promise: Promise<HostPositionResult>,
  ) => void;
}

const { captureHookRef } = vi.hoisted(() => {
  const ref: { current: CaptureObservationHook | undefined } = { current: undefined };
  return { captureHookRef: ref };
});

vi.mock(import('../browser-position'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    captureBrowserPosition: (request?: PositionCaptureRequest) => {
      captureHookRef.current?.before?.(request);
      const promise = actual.captureBrowserPosition(request);
      captureHookRef.current?.after?.(request, promise);
      return promise;
    },
  };
});

import { captureBrowserPosition } from '../browser-position';

/**
 * Geolocation capture cancellation and listener lifetime for the web reference adapter.
 *
 * `captureBrowserPosition` adapts `navigator.geolocation.getCurrentPosition` (which carries no
 * native cancellation handle) to `HostActions.capturePosition`. Every exit path must release its
 * abort listener so repeated captures never accumulate listeners on a shared signal, and aborting
 * mid-flight must reject immediately and ignore late browser callbacks.
 */

const originalGeolocationDescriptor = Object.getOwnPropertyDescriptor(navigator, 'geolocation');

function restoreGeolocation(): void {
  if (originalGeolocationDescriptor === undefined) {
    Reflect.deleteProperty(navigator, 'geolocation');
    return;
  }
  Object.defineProperty(navigator, 'geolocation', originalGeolocationDescriptor);
}

function stubGeolocation(getCurrentPosition: Geolocation['getCurrentPosition'] | undefined): void {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value:
      getCurrentPosition === undefined
        ? undefined
        : ({
            getCurrentPosition,
            watchPosition: () => 0,
            clearWatch: () => {},
          } satisfies Geolocation),
  });
}

function makePosition(
  latitude: number,
  longitude: number,
  accuracy: number,
  timestamp = Date.UTC(2026, 5, 15, 10, 30, 0),
): GeolocationPosition {
  return {
    timestamp,
    coords: {
      latitude,
      longitude,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON: () => ({}),
    },
    toJSON: () => ({}),
  };
}

function makeGeoError(code: number): GeolocationPositionError {
  return {
    code,
    message: `geolocation error ${String(code)}`,
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  };
}

interface TrackedSignalListeners {
  readonly signal: AbortSignal;
  readonly addSpy: ReturnType<typeof vi.spyOn>;
  readonly removeSpy: ReturnType<typeof vi.spyOn>;
  readonly activeCount: () => number;
}

function trackSignalListeners(signal: AbortSignal): TrackedSignalListeners {
  let active = 0;
  const origAdd = signal.addEventListener.bind(signal);
  const origRemove = signal.removeEventListener.bind(signal);
  const addSpy = vi.spyOn(signal, 'addEventListener').mockImplementation((...args) => {
    if (args[0] === 'abort') active += 1;
    origAdd(...args);
  });
  const removeSpy = vi.spyOn(signal, 'removeEventListener').mockImplementation((...args) => {
    if (args[0] === 'abort' && active > 0) active -= 1;
    origRemove(...args);
  });
  return {
    signal,
    addSpy,
    removeSpy,
    activeCount: () => active,
  };
}

interface TrackedSignal extends TrackedSignalListeners {
  readonly controller: AbortController;
}

function trackAbortSignal(): TrackedSignal {
  const controller = new AbortController();
  return {
    controller,
    ...trackSignalListeners(controller.signal),
  };
}

interface ObservedCapture {
  readonly signals: readonly (AbortSignal | undefined)[];
  readonly trackers: readonly (TrackedSignalListeners | undefined)[];
  readonly promises: readonly Promise<HostPositionResult>[];
}

function observeProductionCaptures(): ObservedCapture {
  const signals: (AbortSignal | undefined)[] = [];
  const trackers: (TrackedSignalListeners | undefined)[] = [];
  const promises: Promise<HostPositionResult>[] = [];
  captureHookRef.current = {
    before: (request) => {
      const signal = request?.signal;
      signals.push(signal);
      trackers.push(signal === undefined ? undefined : trackSignalListeners(signal));
    },
    after: (_request, promise) => {
      promises.push(promise);
    },
  };
  return { signals, trackers, promises };
}

const WORKSPACE_COORDINATE_ARTIFACT = withPreviewLayout(
  readArtifact(coordinateCaptureArtifact, 'coordinate-capture/artifact.json'),
);

const COORDINATE_FIXTURE_SOURCE: FixtureSource = {
  name: 'coordinate-capture',
  artifact: WORKSPACE_COORDINATE_ARTIFACT,
  pin: {
    name: 'coordinate-capture',
    artifactCanonicalSha256: canonicalHash(WORKSPACE_COORDINATE_ARTIFACT),
    datasets: [],
  },
  vector: coordinateCaptureVector,
  tables: undefined,
};

afterEach(() => {
  captureHookRef.current = undefined;
  cleanup();
  restoreGeolocation();
  clearHostState(['coordinate-capture']);
  vi.restoreAllMocks();
});

describe('captureBrowserPosition', () => {
  it('rejects immediately on a pre-aborted signal without reading geolocation or adding listeners', async () => {
    const tracked = trackAbortSignal();
    const reason = new DOMException('already cancelled', 'AbortError');
    tracked.controller.abort(reason);

    const getCurrentPosition = vi.fn<Geolocation['getCurrentPosition']>();
    stubGeolocation(getCurrentPosition);

    await expect(captureBrowserPosition({ signal: tracked.controller.signal })).rejects.toBe(
      reason,
    );
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(tracked.addSpy).not.toHaveBeenCalled();
    expect(tracked.activeCount()).toBe(0);
  });

  it('rejects in-flight captures on abort, removes the listener, and ignores late geolocation callbacks', async () => {
    const tracked = trackAbortSignal();
    let onSuccess: PositionCallback | undefined;
    let onError: PositionErrorCallback | undefined;
    stubGeolocation((success, error) => {
      onSuccess = success;
      onError = error ?? undefined;
    });

    const pending = captureBrowserPosition({ signal: tracked.controller.signal });
    expect(tracked.activeCount()).toBe(1);

    const reason = new DOMException('caller navigated away', 'AbortError');
    tracked.controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
    expect(tracked.removeSpy).toHaveBeenCalledTimes(1);
    expect(tracked.activeCount()).toBe(0);

    // Late callbacks arriving after abort must be ignored without throwing.
    expect(() => onSuccess?.(makePosition(-33.8688, 151.2093, 12))).not.toThrow();
    expect(() => onError?.(makeGeoError(1))).not.toThrow();
  });

  it('resolves every platform outcome and removes the abort listener on each exit', async () => {
    const outcomes = [
      {
        name: 'granted',
        invoke: (success: PositionCallback) => success(makePosition(-33.8688, 151.2093, 15)),
        expected: {
          outcome: 'granted',
          latitude: -33.8688,
          longitude: 151.2093,
          accuracy: 15,
          capturedAt: '2026-06-15T10:30:00.000Z',
        },
      },
      {
        name: 'denied',
        invoke: (_s: PositionCallback, error?: PositionErrorCallback | null) =>
          error?.(makeGeoError(1)),
        expected: { outcome: 'denied' },
      },
      {
        name: 'timed-out',
        invoke: (_s: PositionCallback, error?: PositionErrorCallback | null) =>
          error?.(makeGeoError(3)),
        expected: { outcome: 'timed-out' },
      },
      {
        name: 'unavailable',
        invoke: (_s: PositionCallback, error?: PositionErrorCallback | null) =>
          error?.(makeGeoError(2)),
        expected: { outcome: 'unavailable' },
      },
    ] as const;

    for (const entry of outcomes) {
      const tracked = trackAbortSignal();
      stubGeolocation((success, error) => {
        entry.invoke(success, error);
      });
      const result = await captureBrowserPosition({ signal: tracked.controller.signal });
      expect(result, entry.name).toEqual(entry.expected);
      expect(tracked.removeSpy, entry.name).toHaveBeenCalledTimes(1);
      expect(tracked.activeCount(), entry.name).toBe(0);
    }

    // Missing geolocation resolves cleanly without registering a listener.
    const missingTracked = trackAbortSignal();
    stubGeolocation(undefined);
    await expect(
      captureBrowserPosition({ signal: missingTracked.controller.signal }),
    ).resolves.toEqual({ outcome: 'unavailable' });
    expect(missingTracked.addSpy).not.toHaveBeenCalled();
    expect(missingTracked.activeCount()).toBe(0);
  });

  it('rejects with the exact thrown error and removes the abort listener when getCurrentPosition throws synchronously', async () => {
    const tracked = trackAbortSignal();
    const thrown = new Error('geolocation bridge unavailable');
    stubGeolocation(() => {
      throw thrown;
    });

    await expect(captureBrowserPosition({ signal: tracked.controller.signal })).rejects.toBe(
      thrown,
    );
    expect(tracked.addSpy).toHaveBeenCalledTimes(1);
    expect(tracked.removeSpy).toHaveBeenCalledTimes(1);
    expect(tracked.activeCount()).toBe(0);
  });

  it('leaves listener counts at baseline across repeated settle cycles on one shared signal', async () => {
    const tracked = trackAbortSignal();
    const bridgeFault = new Error('bridge fault');
    let cycle = 0;
    stubGeolocation((success, error) => {
      cycle += 1;
      if (cycle % 3 === 1) {
        success(makePosition(-33.8688, 151.2093, 8));
        return;
      }
      if (cycle % 3 === 2) {
        error?.(makeGeoError(3));
        return;
      }
      throw bridgeFault;
    });

    for (let index = 0; index < 15; index += 1) {
      const pending = captureBrowserPosition({ signal: tracked.controller.signal });
      if ((index + 1) % 3 === 0) {
        await expect(pending).rejects.toBe(bridgeFault);
      } else {
        await expect(pending).resolves.toBeDefined();
      }
    }
    expect(tracked.addSpy).toHaveBeenCalledTimes(15);
    expect(tracked.removeSpy).toHaveBeenCalledTimes(15);
    expect(tracked.activeCount()).toBe(0);
  });
});

describe('ControlsFixture, SubmitPanel, and CoordinateEditor cancellation wiring', () => {
  it('forwards the renderer signal through ControlsFixture, aborts on unmount, and returns listeners to baseline', async () => {
    window.history.replaceState(null, '', '/?fixture=controls&doc=coordinate-capture');
    let pendingSuccess: PositionCallback | undefined;
    stubGeolocation((success) => {
      pendingSuccess = success;
    });
    const observed = observeProductionCaptures();

    const mounted = render(createElement(ControlsFixture));
    fireEvent.click(screen.getByRole('button', { name: /Use my location/u }));

    expect(pendingSuccess).toBeDefined();
    expect(observed.signals).toHaveLength(1);
    const signal = observed.signals[0];
    const tracker = observed.trackers[0];
    const promise = observed.promises[0];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
    expect(tracker?.activeCount()).toBe(1);

    mounted.unmount();
    expect(signal?.aborted).toBe(true);
    expect(tracker?.activeCount()).toBe(0);
    await expect(promise).rejects.toBe(signal?.reason);

    // Late browser callback after unmount remains inert.
    expect(() => pendingSuccess?.(makePosition(-33.8688, 151.2093, 10))).not.toThrow();
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  it('forwards the renderer signal through Workspace SubmitPanel, aborts on unmount, and returns listeners to baseline', async () => {
    let pendingSuccess: PositionCallback | undefined;
    stubGeolocation((success) => {
      pendingSuccess = success;
    });
    const observed = observeProductionCaptures();

    const mounted = render(
      createElement(Workspace, {
        source: COORDINATE_FIXTURE_SOURCE,
        initialTab: 'form',
        principal: undefined,
        fixtureNames: ['coordinate-capture'],
        theme: { scheme: 'light', density: 'comfortable' },
        onTheme: () => {},
        width: 'measure',
        onWidth: () => {},
        onBack: () => {},
        onSwitchFixture: () => {},
      }),
    );

    const trigger = await screen.findByRole('button', { name: /Use my location|Update location/u });
    fireEvent.click(trigger);

    expect(pendingSuccess).toBeDefined();
    expect(observed.signals).toHaveLength(1);
    const signal = observed.signals[0];
    const tracker = observed.trackers[0];
    const promise = observed.promises[0];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
    expect(tracker?.activeCount()).toBe(1);

    mounted.unmount();
    expect(signal?.aborted).toBe(true);
    expect(tracker?.activeCount()).toBe(0);
    await expect(promise).rejects.toBe(signal?.reason);

    expect(() => pendingSuccess?.(makePosition(-33.8688, 151.2093, 10))).not.toThrow();
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  it('aborts an in-flight captureBrowserPosition on form reset with zero late write and zero alert', async () => {
    const artifact = withPreviewLayout(
      readArtifact(coordinateCaptureArtifact, 'coordinate-capture/artifact.json'),
    );
    const copy = formCopy('en');
    const observed = observeProductionCaptures();
    let pendingSuccess: PositionCallback | undefined;
    stubGeolocation((success) => {
      pendingSuccess = success;
    });

    const actions: HostActions = {
      capturePosition: (_fieldId, request) => captureBrowserPosition(request),
    };

    const firstFieldId = artifact.fields[0]?.fieldId;
    if (firstFieldId === undefined) throw new Error('coordinate-capture has no fields');

    function HarnessBody({ fieldId }: { readonly fieldId: string }): ReactElement {
      const handle = useFormHandle();
      const watched = useWatch(fieldId);
      const value = watched.kind === 'value' ? watched.value : null;
      return createElement(
        'div',
        null,
        createElement(RenderedForm, {
          fields: artifact.fields,
          translate: (key: string) => key,
          locale: 'en',
        }),
        createElement(
          'button',
          {
            type: 'button',
            onClick: () => {
              handle.reset({});
            },
          },
          'Reset record',
        ),
        createElement('output', { 'aria-label': 'Committed value' }, JSON.stringify(value)),
      );
    }

    render(
      createElement(
        HostActionsContext.Provider,
        { value: actions },
        createElement(
          FormCopyContext.Provider,
          { value: copy },
          createElement(
            FormProvider,
            {
              compiled: artifact,
              initialValues: {},
              idFactory: seededIdFactory('coord-reset'),
              overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
              valueDisplay: copy.display,
              showErrors: 'touched',
              context: {},
              env: { recordDate: '2026-06-15' },
            },
            createElement(HarnessBody, { fieldId: firstFieldId }),
          ),
        ),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: /Use my location/u }));
    expect(observed.signals).toHaveLength(1);
    const signal = observed.signals[0];
    const tracker = observed.trackers[0];
    const promise = observed.promises[0];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
    expect(tracker?.activeCount()).toBe(1);
    expect(pendingSuccess).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Reset record' }));
    expect(signal?.aborted).toBe(true);
    expect(tracker?.activeCount()).toBe(0);
    await expect(promise).rejects.toBe(signal?.reason);

    // Late geolocation answer after reset must not commit a value or show an error alert.
    pendingSuccess?.(makePosition(-33.8688, 151.2093, 10));
    await waitFor(() => {
      expect(screen.getByLabelText('Committed value').textContent).toBe('null');
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });
});

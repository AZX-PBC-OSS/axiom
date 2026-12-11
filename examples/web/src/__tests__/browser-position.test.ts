// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useFormHandle, useWatch } from '@azx-pbc/axiom-react';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { FormCopyContext, HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { HostActions, HostPositionResult } from '@azx-pbc/axiom-web';
import { readArtifact } from '@azx-pbc/example-shared/fixtures';
import type { FixtureSource } from '@azx-pbc/example-shared/fixtures';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import coordinateCaptureArtifact from '../../../../spec/corpus/business-process/coordinate-capture/artifact.json';
import coordinateCaptureVector from '../../../../spec/corpus/business-process/coordinate-capture/vector.json';
import { captureBrowserPosition } from '../browser-position';
import { ControlsFixture } from '../controls-fixture';
import { withPreviewLayout } from '../form-support';
import { Workspace } from '../workspace';
import { clearHostState } from './open-fixture';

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
  readonly addSpy: ReturnType<typeof vi.spyOn>;
  readonly removeSpy: ReturnType<typeof vi.spyOn>;
  readonly activeCount: () => number;
}

function isCapturePhase(options: boolean | EventListenerOptions | undefined): boolean {
  if (typeof options === 'boolean') return options;
  return options?.capture === true;
}

function isOnceOption(options: boolean | AddEventListenerOptions | undefined): boolean {
  return typeof options === 'object' && options !== null && options.once === true;
}

function trackSignalListeners(signal: AbortSignal): TrackedSignalListeners {
  const activeByPhase = {
    bubble: new Map<EventListenerOrEventListenerObject, { readonly once: boolean }>(),
    capture: new Map<EventListenerOrEventListenerObject, { readonly once: boolean }>(),
  };
  const origAdd = signal.addEventListener.bind(signal);
  const origRemove = signal.removeEventListener.bind(signal);

  const clearOnceListeners = (): void => {
    for (const phaseMap of [activeByPhase.bubble, activeByPhase.capture]) {
      for (const [listener, entry] of phaseMap) {
        if (entry.once) {
          phaseMap.delete(listener);
        }
      }
    }
  };

  // Register via the original method so addSpy/removeSpy only observe production calls.
  if (!signal.aborted) {
    origAdd('abort', clearOnceListeners, { once: true });
  }

  const addSpy = vi.spyOn(signal, 'addEventListener').mockImplementation((...args) => {
    origAdd(...args);
    const [type, listener, options] = args;
    if (type === 'abort' && listener !== null && listener !== undefined) {
      const phaseMap = isCapturePhase(options) ? activeByPhase.capture : activeByPhase.bubble;
      if (!phaseMap.has(listener)) {
        phaseMap.set(listener, { once: isOnceOption(options) });
      }
    }
  });
  const removeSpy = vi.spyOn(signal, 'removeEventListener').mockImplementation((...args) => {
    origRemove(...args);
    const [type, listener, options] = args;
    if (type === 'abort' && listener !== null && listener !== undefined) {
      const phaseMap = isCapturePhase(options) ? activeByPhase.capture : activeByPhase.bubble;
      phaseMap.delete(listener);
    }
  });
  return {
    addSpy,
    removeSpy,
    activeCount: () => activeByPhase.bubble.size + activeByPhase.capture.size,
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

interface ObservedAbortController {
  readonly signal: AbortSignal;
  readonly tracker: TrackedSignalListeners;
}

/**
 * Observes the platform `AbortController` boundary without mocking internal workspace modules.
 *
 * Subclassing the real `AbortController` records every controller constructed while installed and
 * instruments its signal's `'abort'` listener lifetime before the renderer passes it to
 * `captureBrowserPosition`, so module-import order under shared-worker (`isolate: false`) runs
 * cannot bypass observation. Callers must install it immediately before triggering capture (after
 * mount and `findByRole`) so unrelated setup controllers are not captured.
 */
function observeAbortControllers(): readonly ObservedAbortController[] {
  const NativeAbortController = globalThis.AbortController;
  const observed: ObservedAbortController[] = [];
  class ObservedController extends NativeAbortController {
    constructor() {
      super();
      observed.push({
        signal: this.signal,
        tracker: trackSignalListeners(this.signal),
      });
    }
  }
  vi.stubGlobal('AbortController', ObservedController);
  return observed;
}

interface ObservedResetCapture {
  readonly signal: AbortSignal | undefined;
  readonly tracker: TrackedSignalListeners | undefined;
  readonly promise: Promise<HostPositionResult>;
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
  cleanup();
  restoreGeolocation();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearHostState(['coordinate-capture']);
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
    expect(cycle).toBe(15);
    expect(tracked.activeCount()).toBe(0);
  });
});

describe('ControlsFixture, SubmitPanel, and CoordinateEditor cancellation wiring', () => {
  it.each([
    {
      label: 'ControlsFixture',
      mount: () => {
        window.history.replaceState(null, '', '/?fixture=controls&doc=coordinate-capture');
        return render(createElement(ControlsFixture));
      },
    },
    {
      label: 'Workspace SubmitPanel',
      mount: () =>
        render(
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
        ),
    },
  ])(
    'forwards the renderer signal through $label, aborts on unmount, and returns listeners to baseline',
    async ({ mount }) => {
      let pendingSuccess: PositionCallback | undefined;
      stubGeolocation((success) => {
        pendingSuccess = success;
      });

      const mounted = mount();
      const trigger = await screen.findByRole('button', {
        name: /Use my location|Update location/u,
      });
      const observed = observeAbortControllers();
      fireEvent.click(trigger);

      expect(pendingSuccess).toBeDefined();
      expect(observed).toHaveLength(1);
      const capture = observed[0];
      expect(capture?.signal).toBeInstanceOf(AbortSignal);
      expect(capture?.signal.aborted).toBe(false);
      expect(capture?.tracker.addSpy).toHaveBeenCalledTimes(1);
      expect(capture?.tracker.activeCount()).toBe(1);

      mounted.unmount();
      expect(capture?.signal.aborted).toBe(true);
      expect(capture?.tracker.activeCount()).toBe(0);

      // A late geolocation callback arriving after unmount must be synchronously inert.
      expect(() => pendingSuccess?.(makePosition(-33.8688, 151.2093, 12))).not.toThrow();
    },
  );

  it('renders the position failure alert and thrown cause when getCurrentPosition throws in ControlsFixture', async () => {
    window.history.replaceState(null, '', '/?fixture=controls&doc=coordinate-capture');
    const thrown = new Error('geolocation bridge unavailable');
    stubGeolocation(() => {
      throw thrown;
    });

    render(createElement(ControlsFixture));
    const trigger = await screen.findByRole('button', { name: /Use my location/u });
    const observed = observeAbortControllers();
    fireEvent.click(trigger);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(formCopy('en').positionFailed());
    expect(alert.textContent).toContain(thrown.message);
    expect(observed).toHaveLength(1);
    expect(observed[0]?.tracker.addSpy).toHaveBeenCalledTimes(1);
    expect(observed[0]?.tracker.removeSpy).toHaveBeenCalledTimes(1);
    expect(observed[0]?.tracker.activeCount()).toBe(0);
  });

  it('aborts an in-flight captureBrowserPosition on form reset with zero late write and zero alert', async () => {
    const artifact = withPreviewLayout(
      readArtifact(coordinateCaptureArtifact, 'coordinate-capture/artifact.json'),
    );
    const copy = formCopy('en');
    const observed: ObservedResetCapture[] = [];
    let pendingSuccess: PositionCallback | undefined;
    stubGeolocation((success) => {
      pendingSuccess = success;
    });

    const actions: HostActions = {
      capturePosition: (_fieldId, request) => {
        const signal = request?.signal;
        const tracker = signal === undefined ? undefined : trackSignalListeners(signal);
        const promise = captureBrowserPosition(request);
        observed.push({ signal, tracker, promise });
        return promise;
      },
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
    expect(observed).toHaveLength(1);
    const capture = observed[0];
    if (capture === undefined) {
      throw new Error('expected one captured geolocation request');
    }
    expect(capture.signal).toBeInstanceOf(AbortSignal);
    expect(capture.signal?.aborted).toBe(false);
    expect(capture.tracker?.activeCount()).toBe(1);
    expect(pendingSuccess).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Reset record' }));
    expect(capture.signal?.aborted).toBe(true);
    expect(capture.tracker?.activeCount()).toBe(0);
    await expect(capture.promise).rejects.toBe(capture.signal?.reason);

    // Late geolocation answer after reset must not commit a value or show an error alert.
    pendingSuccess?.(makePosition(-33.8688, 151.2093, 10));
    await waitFor(() => {
      expect(screen.getByLabelText('Committed value').textContent).toBe('null');
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });
});

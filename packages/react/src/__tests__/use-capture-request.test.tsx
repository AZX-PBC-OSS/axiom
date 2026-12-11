// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCaptureRequest } from '@azx-pbc/axiom-react';
import type { HostAbortControllerResult } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * One capture at a time, and only while the control still owns the answer.
 *
 * Every capture control hands its host foreground work Axiom cannot close itself: a signing
 * sheet, a picker, a scanner, a permission prompt. The hook owns the two facts that keep that
 * safe across nine controls: a second trigger must not start a second ceremony, and an answer
 * that settles after the binding was replaced or the control went away must land nowhere. These
 * cases drive the hook directly so a control that relied on it inherits one proven contract.
 */

/** The hook's own view of one capture, at the browser's signal type. */
type Capture = ReturnType<typeof useCaptureRequest<AbortSignal>>;

/** One request the recorder starts, with every outcome a host boundary can produce. */
interface StartedRequest {
  readonly invoke: (signal: AbortSignal) => Promise<number>;
  readonly onStart?: (() => void) | undefined;
  readonly onSuccess: (value: number) => void;
  readonly onError: (error: unknown) => void;
  readonly onUnavailable: () => void;
}

interface RecorderProps {
  readonly writer: string;
  readonly retire: () => void;
  readonly createController: () => HostAbortControllerResult<AbortSignal>;
  readonly record: (capture: Capture) => void;
}

function Recorder({ writer, retire, createController, record }: RecorderProps): ReactElement {
  record(useCaptureRequest<AbortSignal>({ writer, retire, createController }));
  return <span />;
}

interface CaptureHarness {
  /** The hook's view as of the latest render. */
  readonly capture: () => Capture;
  /** Replaces the binding writer, which is what a session reset does. */
  readonly rebindWriter: (writer: string) => void;
  /** Re-renders with a fresh controller factory, as a page inlining its callbacks does. */
  readonly rebindFactory: () => void;
  readonly unmount: () => void;
}

/**
 * Mounts the hook and re-renders it the two ways a control's environment changes.
 *
 * Cases supply the controller factory, so each one records the real `AbortController` the hook
 * asked for: a stand-in would let an abort that never reached the host look like a cancellation.
 */
function mountCapture(config: {
  readonly retire: () => void;
  readonly createController: () => HostAbortControllerResult<AbortSignal>;
}): CaptureHarness {
  const captures: Capture[] = [];
  const record = (capture: Capture): void => {
    captures.push(capture);
  };
  let writer = 'record-a';
  let createController = config.createController;
  const element = (): ReactElement => (
    <Recorder
      writer={writer}
      retire={config.retire}
      createController={createController}
      record={record}
    />
  );
  const view = render(element());
  return {
    capture: () => {
      const latest = captures.at(-1);
      if (latest === undefined) throw new Error('the hook never rendered');
      return latest;
    },
    rebindWriter: (next) => {
      writer = next;
      view.rerender(element());
    },
    rebindFactory: () => {
      createController = () => config.createController();
      view.rerender(element());
    },
    unmount: () => {
      view.unmount();
    },
  };
}

/** A controller factory that records every controller it hands out. */
function recordingFactory(controllers: AbortController[]) {
  return (): HostAbortControllerResult<AbortSignal> => {
    const controller = new AbortController();
    controllers.push(controller);
    return { outcome: 'ready', controller };
  };
}

/** One request whose host answer the case settles at a known instant. */
function heldRequest(overrides: Partial<StartedRequest> = {}): {
  readonly request: StartedRequest;
  readonly onSuccess: ReturnType<typeof vi.fn<(value: number) => void>>;
  readonly onError: ReturnType<typeof vi.fn<(error: unknown) => void>>;
  readonly onUnavailable: ReturnType<typeof vi.fn<() => void>>;
  readonly resolve: (value: number) => void;
  readonly reject: (error: unknown) => void;
} {
  const pending = Promise.withResolvers<number>();
  const onSuccess = vi.fn<(value: number) => void>();
  const onError = vi.fn<(error: unknown) => void>();
  const onUnavailable = vi.fn<() => void>();
  const request: StartedRequest = {
    invoke: overrides.invoke ?? (() => pending.promise),
    onSuccess,
    onError,
    onUnavailable,
    ...(overrides.onStart === undefined ? {} : { onStart: overrides.onStart }),
  };
  return {
    request,
    onSuccess,
    onError,
    onUnavailable,
    resolve: (value) => {
      pending.resolve(value);
    },
    reject: (error) => {
      pending.reject(error);
    },
  };
}

/** Starts one request inside a React act scope. */
function start(capture: Capture, request: StartedRequest): void {
  act(() => {
    capture.start(request);
  });
}

describe('a capture control runs one host request at a time', () => {
  it('ignores a second start while the first is open, without cancelling it', () => {
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire: () => {},
      createController: recordingFactory(controllers),
    });
    const first = heldRequest();
    const second = heldRequest();

    act(() => {
      harness.capture().start(first.request);
      harness.capture().start(second.request);
    });

    expect(controllers).toHaveLength(1);
    expect(controllers[0]?.signal.aborted).toBe(false);
    // The trigger the reader pressed is the one they meant: the refused one is dropped whole.
    expect(second.onSuccess).not.toHaveBeenCalled();
    expect(harness.capture().pending).toBe(true);
  });

  it('runs onStart only for the start it accepted', () => {
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire: () => {},
      createController: recordingFactory(controllers),
    });
    const firstStart = vi.fn<() => void>();
    const secondStart = vi.fn<() => void>();
    const first = heldRequest({ onStart: firstStart });
    const second = heldRequest({ onStart: secondStart });

    act(() => {
      harness.capture().start(first.request);
      harness.capture().start(second.request);
    });

    expect(firstStart).toHaveBeenCalledTimes(1);
    expect(secondStart).not.toHaveBeenCalled();
  });

  it('accepts a fresh start once the previous capture settled', async () => {
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire: () => {},
      createController: recordingFactory(controllers),
    });
    const first = heldRequest();
    start(harness.capture(), first.request);
    await act(async () => {
      first.resolve(1);
      await Promise.resolve();
    });
    expect(harness.capture().pending).toBe(false);

    const second = heldRequest();
    start(harness.capture(), second.request);

    expect(controllers).toHaveLength(2);
    expect(harness.capture().pending).toBe(true);
  });
});

describe('a capture that could not start reports it instead of waiting', () => {
  it('states an unavailable controller without invoking the host', () => {
    const harness = mountCapture({
      retire: () => {},
      createController: () => ({ outcome: 'unavailable' }),
    });
    const request = heldRequest();
    const onStart = vi.fn<() => void>();
    start(harness.capture(), { ...request.request, onStart });

    expect(request.onUnavailable).toHaveBeenCalledTimes(1);
    expect(onStart).not.toHaveBeenCalled();
    expect(request.onSuccess).not.toHaveBeenCalled();
    expect(harness.capture().pending).toBe(false);
  });

  it('lets a later start run after the runtime refused one', () => {
    const controllers: AbortController[] = [];
    let available = false;
    const harness = mountCapture({
      retire: () => {},
      createController: () => {
        if (!available) return { outcome: 'unavailable' };
        return recordingFactory(controllers)();
      },
    });
    const refused = heldRequest();
    start(harness.capture(), refused.request);

    available = true;
    const accepted = heldRequest();
    start(harness.capture(), accepted.request);

    expect(controllers).toHaveLength(1);
    expect(harness.capture().pending).toBe(true);
  });

  it('rethrows a synchronous createController failure without stranding the control', async () => {
    const controllers: AbortController[] = [];
    const failure = new Error('controller factory failed');
    let fail = true;
    const harness = mountCapture({
      retire: () => {},
      createController: () => {
        if (fail) throw failure;
        return recordingFactory(controllers)();
      },
    });
    const first = heldRequest();

    expect(() => {
      start(harness.capture(), first.request);
    }).toThrow(failure);
    expect(harness.capture().pending).toBe(false);

    fail = false;
    const second = heldRequest();
    start(harness.capture(), second.request);
    expect(controllers).toHaveLength(1);
    expect(harness.capture().pending).toBe(true);

    await act(async () => {
      second.resolve(9);
      await Promise.resolve();
    });
    expect(second.onSuccess).toHaveBeenCalledWith(9);
    expect(harness.capture().pending).toBe(false);
  });

  it('rethrows a synchronous onStart failure, releases its attempt, and allows a later start', async () => {
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire: () => {},
      createController: recordingFactory(controllers),
    });
    const failure = new Error('failed to reset prior control error');
    const first = heldRequest({
      onStart: () => {
        throw failure;
      },
    });

    expect(() => {
      start(harness.capture(), first.request);
    }).toThrow(failure);
    expect(harness.capture().pending).toBe(false);

    const second = heldRequest();
    start(harness.capture(), second.request);
    expect(controllers).toHaveLength(2);
    // Releasing the failed attempt kept the next start from aborting a capture that never began.
    expect(controllers[0]?.signal.aborted).toBe(false);
    expect(harness.capture().pending).toBe(true);

    await act(async () => {
      second.resolve(9);
      await Promise.resolve();
    });
    expect(second.onSuccess).toHaveBeenCalledWith(9);
    expect(harness.capture().pending).toBe(false);
  });
});

describe('a host boundary that fails settles the capture either way', () => {
  it('reports a synchronous throw as the capture failure', () => {
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire: () => {},
      createController: recordingFactory(controllers),
    });
    const failure = new Error('the picker could not open');
    const request = heldRequest({
      invoke: () => {
        throw failure;
      },
    });

    start(harness.capture(), request.request);

    expect(request.onError).toHaveBeenCalledWith(failure);
    expect(request.onSuccess).not.toHaveBeenCalled();
    expect(harness.capture().pending).toBe(false);
    // A capture that never reached the host has nothing left to cancel.
    expect(controllers[0]?.signal.aborted).toBe(false);
  });

  it('reports an asynchronous rejection as the capture failure', async () => {
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire: () => {},
      createController: recordingFactory(controllers),
    });
    const failure = new Error('the host refused the capture');
    const request = heldRequest();
    start(harness.capture(), request.request);

    await act(async () => {
      request.reject(failure);
      await Promise.resolve();
    });

    expect(request.onError).toHaveBeenCalledWith(failure);
    expect(request.onUnavailable).not.toHaveBeenCalled();
    expect(harness.capture().pending).toBe(false);
  });
});

describe('an answer the control no longer owns lands nowhere', () => {
  it('drops a success that settles after the binding was replaced', async () => {
    const retire = vi.fn<() => void>();
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire,
      createController: recordingFactory(controllers),
    });
    const request = heldRequest();
    start(harness.capture(), request.request);

    harness.rebindWriter('record-b');

    expect(retire).toHaveBeenCalledTimes(1);
    expect(controllers[0]?.signal.aborted).toBe(true);
    expect(harness.capture().pending).toBe(false);

    await act(async () => {
      request.resolve(7);
      await Promise.resolve();
    });
    expect(request.onSuccess).not.toHaveBeenCalled();
  });

  it('drops a failure that settles after the binding was replaced', async () => {
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire: () => {},
      createController: recordingFactory(controllers),
    });
    const request = heldRequest();
    start(harness.capture(), request.request);
    harness.rebindWriter('record-b');

    await act(async () => {
      request.reject(new Error('the scanner stopped'));
      await Promise.resolve();
    });
    expect(request.onError).not.toHaveBeenCalled();
  });

  it('drops a success that settles after the control unmounted', async () => {
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire: () => {},
      createController: recordingFactory(controllers),
    });
    const request = heldRequest();
    start(harness.capture(), request.request);
    harness.unmount();

    expect(controllers[0]?.signal.aborted).toBe(true);
    await act(async () => {
      request.resolve(7);
      await Promise.resolve();
    });
    expect(request.onSuccess).not.toHaveBeenCalled();
  });

  it('drops a failure that settles after the control unmounted', async () => {
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire: () => {},
      createController: recordingFactory(controllers),
    });
    const request = heldRequest();
    start(harness.capture(), request.request);
    harness.unmount();

    await act(async () => {
      request.reject(new Error('the signer stopped'));
      await Promise.resolve();
    });
    expect(request.onError).not.toHaveBeenCalled();
  });

  it('keeps the attempt live across a re-render with a fresh controller factory', () => {
    const retire = vi.fn<() => void>();
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire,
      createController: recordingFactory(controllers),
    });
    const request = heldRequest();
    start(harness.capture(), request.request);

    harness.rebindFactory();

    expect(retire).not.toHaveBeenCalled();
    expect(controllers).toHaveLength(1);
    expect(controllers[0]?.signal.aborted).toBe(false);
    expect(harness.capture().pending).toBe(true);
  });

  it.each(['resolve', 'reject'] as const)(
    'does not let a superseded attempt (%s) clear a newer attempt on the next binding',
    async (settlement) => {
      const controllers: AbortController[] = [];
      const harness = mountCapture({
        retire: () => {},
        createController: recordingFactory(controllers),
      });
      const first = heldRequest();
      start(harness.capture(), first.request);

      harness.rebindWriter('record-b');
      expect(controllers[0]?.signal.aborted).toBe(true);

      const second = heldRequest();
      start(harness.capture(), second.request);
      expect(controllers).toHaveLength(2);
      expect(harness.capture().pending).toBe(true);

      await act(async () => {
        if (settlement === 'resolve') first.resolve(1);
        else first.reject(new Error('stale capture failed'));
        await Promise.resolve();
      });

      expect(first.onSuccess).not.toHaveBeenCalled();
      expect(first.onError).not.toHaveBeenCalled();
      expect(harness.capture().pending).toBe(true);

      // The in-flight guard still protects the newer attempt after the stale one settled.
      const duplicate = heldRequest();
      start(harness.capture(), duplicate.request);
      expect(controllers).toHaveLength(2);
      expect(controllers[1]?.signal.aborted).toBe(false);
      expect(duplicate.onSuccess).not.toHaveBeenCalled();

      await act(async () => {
        second.resolve(2);
        await Promise.resolve();
      });

      expect(second.onSuccess).toHaveBeenCalledWith(2);
      expect(second.onError).not.toHaveBeenCalled();
      expect(harness.capture().pending).toBe(false);
    },
  );
});

describe('a settled capture releases the cancellation it no longer needs', () => {
  it('does not abort a capture that already succeeded', async () => {
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire: () => {},
      createController: recordingFactory(controllers),
    });
    const request = heldRequest();
    start(harness.capture(), request.request);

    await act(async () => {
      request.resolve(7);
      await Promise.resolve();
    });
    expect(request.onSuccess).toHaveBeenCalledWith(7);
    harness.unmount();

    // A host that finished the work must not also be told it was cancelled.
    expect(controllers[0]?.signal.aborted).toBe(false);
  });

  it('does not abort a capture that already failed', async () => {
    const controllers: AbortController[] = [];
    const harness = mountCapture({
      retire: () => {},
      createController: recordingFactory(controllers),
    });
    const request = heldRequest();
    start(harness.capture(), request.request);

    await act(async () => {
      request.reject(new Error('the host refused the capture'));
      await Promise.resolve();
    });
    harness.unmount();

    expect(controllers[0]?.signal.aborted).toBe(false);
  });
});

import { useRef, useState } from 'react';
import type { HostAbortControllerResult, HostAbortSignal } from './capture.js';
import { useBindingAttempt } from './useBindingAttempt.js';

/**
 * One capture's request to the host, and the ways it can end.
 *
 * `invoke` is host code on the other side of a boundary: it can throw before it returns a promise
 * as well as reject, so both are the same failure and neither may escape an event handler
 * unhandled. `onStart` runs only for a start the guard accepted, which is where a control clears
 * the failure left by an earlier capture without doing so for a trigger it refused.
 */
interface CaptureRequest<TValue, TSignal extends HostAbortSignal> {
  readonly invoke: (signal: TSignal) => Promise<TValue>;
  readonly onStart?: (() => void) | undefined;
  readonly onSuccess: (value: TValue) => void;
  readonly onError: (error: unknown) => void;
  readonly onUnavailable: () => void;
}

/** What one capture control supplies: its binding, its resting state, and the runtime's controller. */
interface CaptureRequestOptions<TSignal extends HostAbortSignal> {
  /** The binding writer whose replacement retires an outstanding capture. */
  readonly writer: unknown;
  /**
   * Restores the control's resting state when a reset replaces the binding.
   *
   * Unmount does not retire: leaving the screen is not a session reset, so the hook only aborts
   * the host work and drops the answer.
   */
  readonly retire: () => void;
  /** Asks the runtime for the controller this capture cancels with. */
  readonly createController: () => HostAbortControllerResult<TSignal>;
}

/** How a capture control starts one request, generic over the answer its host port resolves. */
type StartCapture<TSignal extends HostAbortSignal> = <TValue>(
  request: CaptureRequest<TValue, TSignal>,
) => void;

/**
 * Runs one capture at a time for a control, and drops the answer the control no longer wants.
 *
 * A capture opens foreground host UI: a signing sheet, a camera, a scanner, a permission prompt.
 * A second trigger while one is open is ignored rather than started, because two ceremonies
 * racing over one field can only settle in an order the reader did not choose; the active attempt
 * is left running, since the trigger the reader pressed is the one they meant. The guard is a ref
 * because it must hold within a single tick, before a render could disable the button.
 *
 * Ownership comes from `useBindingAttempt`: a reset that replaces the binding, or an unmount,
 * aborts the host work and drops its answer, so a capture that settles after the record it was
 * taken for is gone writes nothing. A settled attempt releases its abort callback instead, so a
 * later unmount does not report a cancellation for work the host already completed.
 *
 * The hook reads and writes refs only in its returned callbacks, never during render, so it is
 * safe for automatic memoisation.
 */
export function useCaptureRequest<TSignal extends HostAbortSignal>(
  options: CaptureRequestOptions<TSignal>,
): {
  readonly pending: boolean;
  readonly start: StartCapture<TSignal>;
} {
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const binding = useBindingAttempt(options.writer, () => {
    // The binding this capture belonged to is gone, so nothing it could still answer may land,
    // and the control stops claiming to wait for an answer that will never be applied.
    inFlight.current = false;
    setPending(false);
    options.retire();
  });
  const start: StartCapture<TSignal> = (request) => {
    if (inFlight.current) return;
    inFlight.current = true;
    let created: HostAbortControllerResult<TSignal>;
    try {
      created = options.createController();
    } catch (error) {
      inFlight.current = false;
      throw error;
    }
    if (created.outcome === 'unavailable') {
      inFlight.current = false;
      request.onUnavailable();
      return;
    }
    const { controller } = created;
    let attempt: number;
    try {
      attempt = binding.begin(() => controller.abort());
    } catch (error) {
      inFlight.current = false;
      throw error;
    }
    const { onStart } = request;
    if (onStart !== undefined) {
      try {
        onStart();
      } catch (error) {
        binding.finish(attempt);
        inFlight.current = false;
        throw error;
      }
    }
    setPending(true);
    // A settlement belongs to the mounted binding and its current epoch, or it is dropped whole:
    // a superseded answer must write neither the record nor a failure, and must not clear the
    // pending state a newer attempt owns.
    const complete = (): boolean => {
      if (!binding.owns(attempt)) return false;
      binding.finish(attempt);
      inFlight.current = false;
      setPending(false);
      return true;
    };
    try {
      void request.invoke(controller.signal).then(
        (value) => {
          if (complete()) request.onSuccess(value);
        },
        (error: unknown) => {
          if (complete()) request.onError(error);
        },
      );
    } catch (error) {
      if (complete()) request.onError(error);
    }
  };
  return { pending, start };
}

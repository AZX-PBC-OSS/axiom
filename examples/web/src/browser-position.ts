import type { HostPositionResult, PositionCaptureRequest } from '@azx-pbc/axiom-web';

function abortReason(signal: AbortSignal): unknown {
  return signal.reason !== undefined
    ? signal.reason
    : new DOMException('Position capture aborted', 'AbortError');
}

/**
 * Captures the browser's current position, mapping platform position outcomes cleanly.
 *
 * `navigator.geolocation.getCurrentPosition` is not platform-cancellable: aborting the signal
 * detaches observation, removes the abort listener, and makes late browser callbacks inert via the
 * settled latch. The `timeout` option only bounds acquisition after permission is granted; the
 * browser owns any pending permission prompt lifetime.
 */
export function captureBrowserPosition(
  request?: PositionCaptureRequest,
): Promise<HostPositionResult> {
  const signal = request?.signal;
  if (signal?.aborted) {
    return Promise.reject(abortReason(signal));
  }
  if (typeof navigator === 'undefined' || navigator.geolocation === undefined) {
    return Promise.resolve({ outcome: 'unavailable' });
  }
  return new Promise<HostPositionResult>((resolve, reject) => {
    let settled = false;
    let removeAbortListener: (() => void) | undefined;
    const cleanup = (): void => {
      removeAbortListener?.();
      removeAbortListener = undefined;
    };
    const finish = (result: HostPositionResult): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    if (signal !== undefined) {
      const activeSignal = signal;
      const onAbort = (): void => {
        fail(abortReason(activeSignal));
      };
      activeSignal.addEventListener('abort', onAbort, { once: true });
      removeAbortListener = () => {
        activeSignal.removeEventListener('abort', onAbort);
      };
    }
    try {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (settled) return;
          finish({
            outcome: 'granted',
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            ...(Number.isFinite(position.coords.accuracy)
              ? { accuracy: position.coords.accuracy }
              : {}),
            capturedAt: new Date(position.timestamp || Date.now()).toISOString(),
          });
        },
        (error) => {
          if (settled) return;
          if (error.code === error.PERMISSION_DENIED) {
            finish({ outcome: 'denied' });
            return;
          }
          if (error.code === error.TIMEOUT) {
            finish({ outcome: 'timed-out' });
            return;
          }
          finish({ outcome: 'unavailable' });
        },
        { enableHighAccuracy: false, timeout: 10_000, maximumAge: 30_000 },
      );
    } catch (error) {
      fail(error);
    }
  });
}

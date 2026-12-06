import type { HostPositionResult } from '@azx-pbc/axiom-web';

/** Captures the browser's current position, mapping every platform outcome cleanly. */
export function captureBrowserPosition(): Promise<HostPositionResult> {
  if (typeof navigator === 'undefined' || navigator.geolocation === undefined) {
    return Promise.resolve({ outcome: 'unavailable' });
  }
  return new Promise<HostPositionResult>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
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
        if (error.code === error.PERMISSION_DENIED) {
          resolve({ outcome: 'denied' });
          return;
        }
        if (error.code === error.TIMEOUT) {
          resolve({ outcome: 'timed-out' });
          return;
        }
        resolve({ outcome: 'unavailable' });
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 30_000 },
    );
  });
}

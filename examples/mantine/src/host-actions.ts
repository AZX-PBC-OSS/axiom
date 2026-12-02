import { AxiomDecimal, canonicalDecimal } from '@azx-pbc/axiom-runtime';
import { createContext, useContext, useSyncExternalStore } from 'react';

/**
 * The host's own action ports.
 *
 * Axiom never reads the platform: permission, hardware, a timeout and an upload are the host's
 * policy, so a control asks the page for them through this context and paints whatever outcome
 * the page reports. The example supplies one port — a position capture over the Web
 * Geolocation API — and the coordinate editor keeps its manual path whether or not a port is
 * provided.
 */
export interface CapturedPosition {
  readonly latitude: string;
  readonly longitude: string;
  readonly accuracy?: string;
}

/** One capture attempt. A rejection is reported to the reader in words by the control. */
export type PositionCapture = () => Promise<CapturedPosition>;

export const PositionCaptureContext = createContext<PositionCapture | undefined>(undefined);

/** The position capture this page supplies, or `undefined` when it supplies none. */
export function usePositionCapture(): PositionCapture | undefined {
  return useContext(PositionCaptureContext);
}

/**
 * One scan attempt, named by the field's label. `undefined` is the reader cancelling.
 *
 * This is the page's own port, not `@azx-pbc/axiom-web`'s `HostActions`: the example composes the
 * bindings headlessly, so a capability it has is a context here and a component it paints. A page
 * that supplies no port keeps the manual entry alone.
 */
export type BarcodeScan = (label: string) => Promise<string | undefined>;

export const BarcodeScanContext = createContext<BarcodeScan | undefined>(undefined);

/** The scanner this page supplies, or `undefined` when it supplies none. */
export function useBarcodeScan(): BarcodeScan | undefined {
  return useContext(BarcodeScanContext);
}

/** The code the demonstration scanner reads: an equipment serial as a site label carries it. */
export const DEMO_SCAN_CODE = 'TRF-2026-0142';

/**
 * The demonstration scanner this page supplies.
 *
 * The example ships no decoding library and asks for no camera permission, so this port is the
 * page's own answer rather than a claim about hardware: the control writes the code through the
 * same binding a typed code uses. A host with a real scanner answers with what it decoded, and a
 * host with none supplies no port, leaving the manual entry the control always paints.
 */
export const demoBarcodeScan: BarcodeScan = () => Promise.resolve(DEMO_SCAN_CODE);

/**
 * Whether the page believes it is online.
 *
 * The browser's `online`/`offline` events are the source, not a poll and not Axiom: a draft is
 * written to local storage whether or not a network exists, and this flag lets the page say so.
 * The server snapshot is `true` because a render performed without a browser cannot know.
 */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribeOnline, onlineSnapshot, () => true);
}

function subscribeOnline(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

function onlineSnapshot(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** A finite number as canonical decimal text, or `undefined` when it has no exact spelling. */
function canonicalCoordinate(amount: number): string | undefined {
  if (!Number.isFinite(amount)) return undefined;
  try {
    return canonicalDecimal(new AxiomDecimal(amount));
  } catch {
    return undefined;
  }
}

/**
 * The browser's own position source, or `undefined` where the platform has none.
 *
 * The permission prompt and the hardware are the platform's; the rejection reason is reduced to
 * the three words the control paints, and every other failure keeps its own message. No library
 * reads `navigator.geolocation` on Axiom's behalf.
 */
export function geolocationCapture(): PositionCapture | undefined {
  if (typeof navigator === 'undefined' || navigator.geolocation === undefined) return undefined;
  return () =>
    new Promise<CapturedPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const latitude = canonicalCoordinate(position.coords.latitude);
          const longitude = canonicalCoordinate(position.coords.longitude);
          if (latitude === undefined || longitude === undefined) {
            reject(new Error('the device reported a position with no decimal spelling'));
            return;
          }
          const accuracy = canonicalCoordinate(position.coords.accuracy);
          resolve({
            latitude,
            longitude,
            ...(accuracy === undefined ? {} : { accuracy }),
          });
        },
        (error) => {
          reject(new Error(error.code === error.PERMISSION_DENIED ? 'denied' : 'unavailable'));
        },
        { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
      );
    });
}

import { mediaAcceptMatches, sha256Hex, utf8BytesOf } from '@azx-pbc/axiom-runtime';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import type { HostActions, HostPositionResult, MediaCaptureRequest } from '@azx-pbc/axiom-native';

/**
 * The capabilities this demonstration device brings when the host passes none.
 *
 * The example runs on a phone or a tablet with no camera, microphone, or scanner wired to it, so
 * these ports answer with a stand-in rather than being omitted: the scan port reports one code, and
 * the capture port commits a reference of the media type the field's declaration accepts. Nothing
 * here stores bytes, so the digest names the payload the stand-in represents rather than bytes on a
 * disk, and a declaration that accepts no media type this device stands in for produces a reference
 * the control refuses with its own constraint sentence instead of a silent success.
 */

/** The code a scan reports when no scanner is attached. It satisfies a plain upper-case code rule. */
export const DEMO_SCAN_CODE = 'AXM-0001';

/** One media type this device stands in for, and the payload its reference describes. */
interface DemoMedia {
  readonly mime: string;
  /** What the stand-in represents, and the text its digest and byte count are taken over. */
  readonly payload: string;
}

const DEMO_PHOTO: DemoMedia = { mime: 'image/jpeg', payload: 'axiom demo photo' };
const DEMO_AUDIO: DemoMedia = { mime: 'audio/mp4', payload: 'axiom demo audio note' };
const DEMO_DOCUMENT: DemoMedia = { mime: 'application/pdf', payload: 'axiom demo document' };

/**
 * The stand-ins this device can produce, in the order it prefers them.
 *
 * A photo comes first because it is the media most authored fields ask for; an audio note and a
 * document follow so a declaration that accepts only one of those still captures the kind it
 * declared, which is what makes the capture port honour the field rather than the demo.
 */
const DEMO_MEDIA: readonly DemoMedia[] = [DEMO_PHOTO, DEMO_AUDIO, DEMO_DOCUMENT];

/** The first stand-in the declaration admits, or the photo when it declares no media type. */
function mediaFor(accept: readonly string[] | undefined): DemoMedia {
  if (accept === undefined || accept.length === 0) return DEMO_PHOTO;
  return DEMO_MEDIA.find((media) => mediaAcceptMatches(accept, media.mime)) ?? DEMO_PHOTO;
}

/**
 * The byte count the reference reports: the payload's own length, raised to the declaration's
 * minimum and capped at its maximum, so a field with bounds receives a reference it can accept.
 */
function byteSizeFor(media: DemoMedia, request: MediaCaptureRequest | undefined): number {
  const described = utf8BytesOf(media.payload).length;
  const minimum = request?.minBytes ?? 0;
  const maximum = request?.maxBytes ?? Number.POSITIVE_INFINITY;
  return Math.min(Math.max(described, minimum), maximum);
}

/** One stand-in reference, closed over the members a `media_ref` carries. */
function demoReference(request: MediaCaptureRequest | undefined): WireRecord {
  const media = mediaFor(request?.accept);
  const byteSize = byteSizeFor(media, request);
  const sha256 = sha256Hex(`${media.mime}:${media.payload}:${String(byteSize)}`);
  // The id is derived from the digest, so one stand-in is one reference: attaching the same
  // capture twice names the same asset rather than inventing a second one.
  return {
    id: `demo_${sha256.slice(0, 32)}`,
    sha256,
    mime: media.mime,
    byteSize,
    tags: ['demo'],
    status: 'CAPTURED',
  };
}

/** The stand-in coordinate reported when no location hardware is attached. */
export const DEMO_POSITION: Extract<HostPositionResult, { readonly outcome: 'granted' }> =
  Object.freeze({
    outcome: 'granted',
    latitude: 37.7749,
    longitude: -122.4194,
    accuracy: 10,
  });

/** The demo capabilities, with every stand-in port present so a caller never has to check for them. */
export interface DemoHostActions extends HostActions {
  readonly scanBarcode: NonNullable<HostActions['scanBarcode']>;
  /** A stand-in is always committed: this port has no cancel answer to give. */
  readonly captureMedia: (fieldId: string, request?: MediaCaptureRequest) => Promise<WireRecord>;
  readonly capturePosition: NonNullable<HostActions['capturePosition']>;
}

/** The ports this device answers itself; a host that supplies one overrides it by name. */
export const DEMO_HOST_ACTIONS: DemoHostActions = {
  scanBarcode: () => Promise.resolve(DEMO_SCAN_CODE),
  captureMedia: (_fieldId, request) => Promise.resolve(demoReference(request)),
  capturePosition: () => Promise.resolve(DEMO_POSITION),
};

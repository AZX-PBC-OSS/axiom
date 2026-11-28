/**
 * The demo host's half of capture: send bytes to the server's store, adopt its `media_ref`.
 *
 * The capture panels in `@azx-pbc/axiom-web` produce bytes and name them; the digest, the
 * confirmed media type and the unguessable id are the server's, never the device's. This module
 * is the one place the example crosses that boundary, so a photo, an audio recording and a
 * signature image all arrive at `/api/media` through the same code and the same refusal mapping.
 */
import { isRecord } from '@azx-pbc/axiom-runtime';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import { CaptureRefusedError } from '@azx-pbc/axiom-web';
import type { CapturedMedia } from '@azx-pbc/axiom-web';
import { apiPath } from './served';

/** The five megabytes the demo store caps a body at, restated where a refusal names it. */
const DEMO_STORE_LIMIT = 5_000_000;

/** Whether a value carries the closed members a `media_ref` needs. */
export function isMediaRecord(value: unknown): value is Readonly<Record<string, unknown>> & {
  readonly id: string;
  readonly mime: string;
  readonly byteSize: number;
} {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['mime'] === 'string' &&
    typeof value['byteSize'] === 'number'
  );
}

/** One stored reference as the wire record the adapter writes. */
function toReference(media: Readonly<Record<string, unknown>>): WireRecord {
  if (
    !isMediaRecord(media) ||
    typeof media['sha256'] !== 'string' ||
    typeof media['status'] !== 'string' ||
    !Array.isArray(media['tags'])
  ) {
    throw new Error('the media store sent no reference');
  }
  return {
    id: media.id,
    sha256: media['sha256'],
    mime: media.mime,
    byteSize: media.byteSize,
    tags: media['tags'].filter((tag): tag is string => typeof tag === 'string'),
    status: media['status'],
    ...(typeof media['capturedAt'] === 'string' ? { capturedAt: media['capturedAt'] } : {}),
  };
}

/** Store one blob and return the reference the server confirmed. */
async function storeBytes(
  bytes: Blob,
  name: string,
  mime: string,
  label: string,
): Promise<WireRecord> {
  const response = await fetch(apiPath('/media'), {
    method: 'POST',
    headers: {
      'content-type': mime === '' ? 'application/octet-stream' : mime,
      'x-media-filename': encodeURIComponent(name),
    },
    body: bytes,
  });
  if (!response.ok) {
    if (response.status === 413) {
      throw new CaptureRefusedError(
        `${label} is ${String(bytes.size)} bytes; the demo store accepts up to ${String(DEMO_STORE_LIMIT)} bytes`,
      );
    }
    if (response.status === 415) {
      throw new CaptureRefusedError(
        `the server could not confirm the file type of ${label}; choose a PNG, JPEG, GIF, WEBP or PDF, or a recording in a supported format`,
      );
    }
    if (response.status === 401) {
      throw new CaptureRefusedError('the session expired; reload the page and try again');
    }
    throw new Error(`the media store answered ${String(response.status)}`);
  }
  const body: unknown = await response.json();
  const media = isRecord(body) ? body['media'] : undefined;
  return toReference(isRecord(media) ? media : {});
}

/** Store a photo, recording or file the media panel captured. */
export async function storeCapturedMedia(media: CapturedMedia): Promise<WireRecord> {
  return storeBytes(media.blob, media.name, media.mime, media.name);
}

/** Store the PNG a signature pad produced; the signer binds the reference, not the bytes. */
export async function storeSignatureImage(image: Blob): Promise<WireRecord> {
  return storeBytes(
    image,
    'signature.png',
    image.type === '' ? 'image/png' : image.type,
    'the signature',
  );
}

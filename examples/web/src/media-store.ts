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
import { discardResponseBody } from './request-deadline';
import { apiPath } from './served';

/** The five megabytes the demo store caps a body at, restated where a refusal names it. */
const DEMO_STORE_LIMIT = 5_000_000;

/**
 * How long one upload may wait for the server's confirmation.
 *
 * The offline queue allows its requests the same fifteen seconds: a device-to-demo-server write
 * is a bounded wait, and a stalled one has to fail in words rather than leave the panel saving.
 */
const UPLOAD_DEADLINE_MS = 15_000;

/** Resolves a stored media reference to its demo-server route when it carries a non-empty id. */
export function mediaUrlOf(reference: Readonly<Record<string, unknown>>): string | undefined {
  const id = reference['id'];
  return typeof id === 'string' && id !== ''
    ? apiPath(`/media/${encodeURIComponent(id)}`)
    : undefined;
}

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

/**
 * Store one blob and return the reference the server confirmed.
 *
 * `cancellation` is the capture panel's own signal: it aborts when the reader cancels, retakes or
 * leaves, so an upload nobody will adopt stops instead of running to completion in the background.
 * The deadline is this host's, independent of the caller, so a stalled server cannot leave the
 * panel waiting forever. The server withdraws an upload whose confirmation cannot reach the
 * caller, so stopping the wait does not leave an object no record references.
 */
async function storeBytes(
  bytes: Blob,
  name: string,
  mime: string,
  label: string,
  cancellation: AbortSignal,
): Promise<WireRecord> {
  const deadline = AbortSignal.timeout(UPLOAD_DEADLINE_MS);
  const uploadFailure = (cause: unknown): Error =>
    new Error(
      cancellation.aborted
        ? `${label} was not uploaded because the capture was closed`
        : deadline.aborted
          ? `the server did not confirm ${label} within ${String(UPLOAD_DEADLINE_MS / 1000)} seconds`
          : `the upload of ${label} did not reach the server`,
      { cause },
    );
  let response: Response;
  try {
    response = await fetch(apiPath('/media'), {
      method: 'POST',
      headers: {
        'content-type': mime === '' ? 'application/octet-stream' : mime,
        'x-media-filename': encodeURIComponent(name),
      },
      body: bytes,
      signal: AbortSignal.any([cancellation, deadline]),
    });
  } catch (error) {
    throw uploadFailure(error);
  }
  if (!response.ok) {
    discardResponseBody(response);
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
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    // Fetch's signal also owns response-body consumption. Headers are not confirmation: the same
    // cancellation and deadline words apply while the reference itself is still arriving.
    if (cancellation.aborted || deadline.aborted) throw uploadFailure(error);
    throw error;
  }
  const media = isRecord(body) ? body['media'] : undefined;
  return toReference(isRecord(media) ? media : {});
}

/** Store a photo, recording or file the media panel captured. */
export async function storeCapturedMedia(
  media: CapturedMedia,
  cancellation: AbortSignal,
): Promise<WireRecord> {
  return storeBytes(media.blob, media.name, media.mime, media.name, cancellation);
}

/** Store the PNG a signature pad produced; the signer binds the reference, not the bytes. */
export async function storeSignatureImage(
  image: Blob,
  cancellation: AbortSignal,
): Promise<WireRecord> {
  return storeBytes(
    image,
    'signature.png',
    image.type === '' ? 'image/png' : image.type,
    'the signature',
    cancellation,
  );
}

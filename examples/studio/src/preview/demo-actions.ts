import { mediaAcceptMatches, sha256Hex, utf8BytesOf } from '@azx-pbc/axiom-runtime';
import type { WireRecord } from '@azx-pbc/axiom-runtime';

/**
 * The capture capabilities the reference preview brings, because a preview has none of its own.
 *
 * The studio runs in an editor with no scanner and no microphone wired to it, yet an author has
 * to try the fields they drop. These ports answer with a stand-in rather than being omitted: the
 * scan reports one equipment-shaped code, and the capture commits a reference of a media type the
 * declaration accepts, so an audio-only capture receives audio and no other capture is refused
 * for a kind the demo invented. Nothing here stores bytes, so the digest names the payload the
 * stand-in represents.
 */

/** The code a preview scan reports. It reads like the equipment labels a site author would scan. */
export const DEMO_SCAN_CODE = 'TRF-2026-0142';

/** One media type this preview stands in for, and the payload its reference describes. */
interface DemoMedia {
  readonly mime: string;
  /** What the stand-in represents, and the text its digest and byte count are taken over. */
  readonly payload: string;
}

const DEMO_PHOTO: DemoMedia = { mime: 'image/jpeg', payload: 'axiom studio demo photo' };
const DEMO_AUDIO: DemoMedia = { mime: 'audio/mp4', payload: 'axiom studio demo recording' };
const DEMO_DOCUMENT: DemoMedia = { mime: 'application/pdf', payload: 'axiom studio demo document' };

/** The stand-ins the preview can produce, most-authored kind first. */
const DEMO_MEDIA: readonly DemoMedia[] = [DEMO_PHOTO, DEMO_AUDIO, DEMO_DOCUMENT];

/** The first stand-in the declaration admits, or the photo when it declares no media type. */
function mediaFor(accept: readonly string[] | undefined): DemoMedia {
  if (accept === undefined || accept.length === 0) return DEMO_PHOTO;
  return DEMO_MEDIA.find((media) => mediaAcceptMatches(accept, media.mime)) ?? DEMO_PHOTO;
}

/**
 * One stand-in reference, closed over the members a `media_ref` carries.
 *
 * The byte count is the payload's own length, so a declaration's `minBytes`/`maxBytes` is judged
 * against a size the reference really states rather than a number the demo guessed.
 */
export function demoMediaReference(accept: readonly string[] | undefined): WireRecord {
  const media = mediaFor(accept);
  const byteSize = utf8BytesOf(media.payload).length;
  const sha256 = sha256Hex(`${media.mime}:${media.payload}:${String(byteSize)}`);
  // The id is derived from the digest, so one stand-in is one reference: capturing the same kind
  // twice names the same asset rather than inventing a second one.
  return {
    id: `demo_${sha256.slice(0, 32)}`,
    sha256,
    mime: media.mime,
    byteSize,
    tags: ['demo'],
    status: 'CAPTURED',
  };
}

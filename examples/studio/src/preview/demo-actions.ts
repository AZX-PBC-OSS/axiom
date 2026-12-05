import {
  MEDIA_EXTENSION_TYPES,
  isRecord,
  mediaAcceptMatches,
  sha256Hex,
  signatureBinding,
  utf8BytesOf,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, TimeslotValue, WireRecord, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * The capture capabilities the reference preview brings, because a preview has none of its own.
 *
 * The studio runs in an editor with no scanner, camera or signer wired to it, yet an author has
 * to try the fields they drop. These ports answer with a stand-in rather than being omitted: the
 * scan reports one equipment-shaped code, the capture commits a reference of a media type the
 * declaration accepts, so an audio-only capture receives audio and no other capture is refused
 * for a kind the demo invented, and the signature binds the record the preview holds. Nothing
 * here stores bytes, so the digest names the payload the stand-in represents.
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
  const stocked = DEMO_MEDIA.find((media) => mediaAcceptMatches(accept, media.mime));
  if (stocked !== undefined) return stocked;
  for (const entry of accept) {
    // The runtime's closed extension table resolves shorthand such as `.png`. An exact media type
    // is already the answer; a wildcard needs only a syntactically valid subtype of its own kind.
    const mime = entry.startsWith('.')
      ? MEDIA_EXTENSION_TYPES.get(entry)
      : entry.endsWith('/*')
        ? `${entry.slice(0, -1)}octet-stream`
        : entry;
    if (mime !== undefined && mediaAcceptMatches(accept, mime)) {
      return { mime, payload: `axiom studio demo ${mime}` };
    }
  }
  // A compiled declaration always admits one of its own entries. Keep the familiar photo for a
  // hand-built descriptor outside that contract rather than inventing another fallback type.
  return DEMO_PHOTO;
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

/**
 * The two slots the preview can book, named by the hour they start.
 *
 * A `timeslot` value carries a civil date and two UTC instants, and the runtime carries no time
 * zone database. The demo therefore states the date in the browser's own zone and converts the
 * wall-clock hours to instants, which is exactly the commitment a host makes: the date is the
 * service-local day, never something Axiom derived.
 */
export interface DemoSlot {
  readonly slotId: string;
  readonly hour: number;
}

export const DEMO_SLOTS: readonly DemoSlot[] = [
  { slotId: 'slot_morning', hour: 9 },
  { slotId: 'slot_afternoon', hour: 13 },
];

/** The words a slot's option carries: a two-hour window on the 24-hour clock. */
export function demoSlotLabel(slot: DemoSlot): string {
  const hour = (offset: number): string => String((slot.hour + offset) % 24).padStart(2, '0');
  return `${hour(0)}:00-${hour(2)}:00`;
}

/** One bookable slot for the local day `now` is on. */
export function demoTimeslot(slot: DemoSlot, now: Date): TimeslotValue {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), slot.hour);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), slot.hour + 2);
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return {
    slotId: slot.slotId,
    localDate: `${String(now.getFullYear())}-${month}-${day}`,
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

/** What the preview signs, and the record values the digest binds. */
export interface DemoSignatureInput {
  readonly covers: readonly string[];
  readonly fields: readonly CompiledField[];
  readonly values: Readonly<Record<string, WireValue>>;
  readonly schemaVersion: number;
  readonly signedAt: string;
}

/** The declaration path of one field id, which the compiler keeps unique at every depth. */
function declarationPath(
  fields: readonly CompiledField[],
  fieldId: string,
  ancestors: readonly string[] = [],
): readonly string[] | undefined {
  for (const field of fields) {
    const path = [...ancestors, field.fieldId];
    if (field.fieldId === fieldId) return path;
    const nested = declarationPath(field.fields ?? [], fieldId, path);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/** A wire value's own record members, when it is a record. */
function wireRecordOf(value: WireValue | undefined): WireRecord | undefined {
  return isRecord(value) ? value : undefined;
}

/** The value a covered field names, including one inside a record, or absence when it has none. */
function coveredValue(input: DemoSignatureInput, fieldId: string): WireValue | undefined {
  const path = declarationPath(input.fields, fieldId);
  if (path === undefined) return undefined;
  let value: WireValue | undefined = input.values;
  for (const segment of path) {
    const record = wireRecordOf(value);
    if (record === undefined) return undefined;
    value = record[segment];
  }
  return value;
}

/**
 * One signature the preview can commit, bound to the record as it stands.
 *
 * The digest is the runtime's own `signatureBinding`, the same value `digest(...)` returns, so an
 * artifact that verifies a stored signature accepts this one when the covered values are the ones
 * the signer saw. The media reference names the drawing the demo stands in for; nothing here
 * paints or stores it.
 */
export function demoSignature(input: DemoSignatureInput): WireRecord | undefined {
  const covered: { readonly target: { readonly fieldId: string }; readonly value: WireValue }[] =
    [];
  for (const fieldId of input.covers) {
    const value = coveredValue(input, fieldId);
    // The runtime's digest is undetermined while a covered value is absent. Capturing `null` in
    // its place would paint a signature no verifier could accept; leave the record untouched.
    if (value === undefined) return undefined;
    covered.push({ target: { fieldId }, value });
  }
  const dataHash = signatureBinding(covered, input.schemaVersion);
  return {
    id: `sig_${dataHash.slice(0, 32)}`,
    mediaRefId: `sig_media_${dataHash.slice(0, 24)}`,
    signerRole: 'AUTHOR',
    signedAt: input.signedAt,
    schemaVersion: input.schemaVersion,
    coveredTargets: input.covers.map((fieldId) => ({ fieldId })),
    dataHash,
    status: 'SIGNED',
  };
}

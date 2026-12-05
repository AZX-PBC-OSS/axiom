import { isRecord } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { formatBytes } from './format/bytes.js';
import { resolveLocale } from './format/locale.js';

/**
 * One media reference as a line of text and, when the host has one, a preview.
 *
 * The wire holds an internal storage id, a media type and a byte count. The id is a handle for the
 * host's own storage, not a name a reader typed or can act on, so no line here states it: a reader
 * sees the name the host supplies, or the type and size, never a UUID-derived key. Members are
 * separated with ` · ` because concatenating two of them read as one malformed token
 * (`coverimage/jpeg`). Sizes are base 1000, the unit spelling storage services and file managers
 * use (`2 KB` is 2000 bytes); the base and the unit table live in `format/bytes.ts`, the one
 * formatter a media constraint sentence and a capture panel's file line share.
 */

/** The byte base this module's sizes use: 1000, not 1024. */
export { BYTE_BASE as MEDIA_BYTE_BASE } from './format/bytes.js';

/** A byte count in human units, one decimal at most: `0 B`, `999 B`, `2 KB`, `1.4 MB`. */
export function humanSize(bytes: number, locale?: string): string {
  return formatBytes(bytes, resolveLocale(locale).language);
}

/**
 * `text` shortened in the middle when it exceeds `limit`, with the full value kept by the
 * caller's `title`. The end of a long name is usually the distinguishing part, so the middle is
 * what is dropped rather than the end.
 */
export function truncateMiddle(text: string, limit = 28): string {
  if (text.length <= limit) return text;
  const keep = Math.max(1, Math.floor((limit - 1) / 2));
  return `${text.slice(0, keep)}…${text.slice(text.length - keep)}`;
}

/** The reference's id, or empty text for a value that is not a reference. */
export function mediaId(value: WireValue | undefined): string {
  return isRecord(value) && typeof value['id'] === 'string' ? value['id'] : '';
}

/** The reference's media type, or empty text for a value that is not a reference. */
export function mediaMime(value: WireValue | undefined): string {
  return isRecord(value) && typeof value['mime'] === 'string' ? value['mime'] : '';
}

/** The host's filename for a reference, when it supplies one; otherwise empty text. */
export function mediaName(value: WireValue | undefined): string {
  if (!isRecord(value)) return '';
  const name = value['name'];
  if (typeof name === 'string') return name;
  const filename = value['filename'];
  return typeof filename === 'string' ? filename : '';
}

/** The reference's byte count, or `undefined` for a value that is not a reference. */
export function mediaBytes(value: WireValue | undefined): number | undefined {
  if (!isRecord(value)) return undefined;
  const bytes = value['byteSize'];
  return typeof bytes === 'number' && Number.isFinite(bytes) ? bytes : undefined;
}

/** The friendly name of a common media type, or the subtype upper-cased. */
export function friendlyMediaType(mime: string): string {
  const common: Readonly<Record<string, string>> = {
    'image/jpeg': 'JPEG',
    'image/jpg': 'JPEG',
    'image/png': 'PNG',
    'image/gif': 'GIF',
    'image/webp': 'WEBP',
    'image/svg+xml': 'SVG',
    'application/pdf': 'PDF',
    'application/zip': 'ZIP',
    'text/plain': 'TXT',
    'text/csv': 'CSV',
  };
  const known = common[mime.toLowerCase()];
  if (known !== undefined) return known;
  // A less common type keeps the subtype, which is the part a person recognises; the media
  // type's `image/` or `application/` namespace is engineering vocabulary, not a file name.
  const slash = mime.indexOf('/');
  return (slash === -1 ? mime : mime.slice(slash + 1)).toUpperCase();
}

/** Whether a reference names an image this adapter can preview. */
export function isImageMedia(value: WireValue | undefined): boolean {
  return mediaMime(value).startsWith('image/');
}

/** Whether a reference names audio this adapter can play inline. */
export function isAudioMedia(value: WireValue | undefined): boolean {
  return mediaMime(value).startsWith('audio/');
}

/**
 * A display name beside the reference's type and localized size, omitting empty members.
 *
 * The one assembly both public lines use, so the text a `title` holds and the shorter text a row
 * shows can differ only in the name they were given.
 */
function mediaLineOf(
  name: string,
  value: WireValue | undefined,
  locale: string | undefined,
): string {
  const bytes = mediaBytes(value);
  return [
    name,
    friendlyMediaType(mediaMime(value)),
    bytes === undefined ? '' : humanSize(bytes, locale),
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/**
 * The full line: `<name> · <type> · <size>`, omitting a member the reference does not carry.
 *
 * It is the text a `title` holds and an accessible label states; the shorter form below is what
 * fits a row. The `media_ref` wire shape carries no display name, so a reference the host did not
 * name states only the type and size: the internal id is never a substitute for a name.
 */
export function mediaLine(value: WireValue | undefined, locale?: string): string {
  return mediaLineOf(mediaName(value), value, locale);
}

/**
 * The line a row shows, with a long display name shortened in the middle.
 *
 * `limit` shapes the host's name only; a reference with no name has no id to shorten, so the line
 * is the type and size. The signature keeps `limit` beside `locale` for callers written against
 * the earlier form.
 */
export function mediaDisplayLine(
  value: WireValue | undefined,
  limit = 28,
  locale?: string,
): string {
  const name = mediaName(value);
  return mediaLineOf(name === '' ? '' : truncateMiddle(name, limit), value, locale);
}

import { isRecord } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { DEFAULT_DIGIT_POLICY } from './format/digits.js';
import { resolveLocale } from './format/locale.js';
import type { Locale } from './format/locale.js';
import { groupCanonicalNumericText } from './format/number.js';

/**
 * One media reference as a line of text and, when the host has one, a preview.
 *
 * The wire holds an id, a media type and a byte count. A screenshot that concatenated the id and
 * the type read as one malformed token (`coverimage/jpeg`), so every line here separates the
 * members with ` · ` and states the size in the units a person reads. Sizes are base 1000, the
 * unit spelling storage services and file managers use (`2 KB` is 2000 bytes); the base is
 * exported so a host or a test states the same convention rather than guessing.
 */

/** The byte base this module's sizes use: 1000, not 1024. */
export const MEDIA_BYTE_BASE = 1000;

interface ByteUnits {
  readonly b: string;
  readonly scaled: readonly [string, string, string, string];
}

const LATIN_BYTE_UNITS: ByteUnits = Object.freeze({
  b: 'B',
  scaled: ['KB', 'MB', 'GB', 'TB'] as const,
});

/**
 * Localized byte-size unit symbols across all nine shipped locales.
 *
 * French uses octet units (`o`, `ko`, `Mo`, `Go`, `To`), Russian uses Cyrillic units
 * (`Б`, `КБ`, `МБ`, `ГБ`, `ТБ`), Arabic uses Arabic unit words, Chinese uses `字节` for bytes
 * alongside `KB`/`MB`/`GB`/`TB`, and the remaining five keep `B`/`KB`/`MB`/`GB`/`TB`.
 */
const BYTE_UNITS: Readonly<Record<Locale, ByteUnits>> = Object.freeze({
  en: LATIN_BYTE_UNITS,
  es: LATIN_BYTE_UNITS,
  pt: LATIN_BYTE_UNITS,
  de: LATIN_BYTE_UNITS,
  it: LATIN_BYTE_UNITS,
  fr: Object.freeze({ b: 'o', scaled: ['ko', 'Mo', 'Go', 'To'] as const }),
  ru: Object.freeze({ b: 'Б', scaled: ['КБ', 'МБ', 'ГБ', 'ТБ'] as const }),
  ar: Object.freeze({
    b: 'بايت',
    scaled: ['كيلوبايت', 'ميغابايت', 'غيغابايت', 'تيرابايت'] as const,
  }),
  zh: Object.freeze({ b: '字节', scaled: ['KB', 'MB', 'GB', 'TB'] as const }),
});

/** A byte count in human units, one decimal at most: `0 B`, `999 B`, `2 KB`, `1.4 MB`. */
export function humanSize(bytes: number, locale?: string): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  const language = resolveLocale(locale).language;
  const units = BYTE_UNITS[language];
  if (bytes < MEDIA_BYTE_BASE) return `${String(bytes)} ${units.b}`;
  let value = bytes / MEDIA_BYTE_BASE;
  let unit = 0;
  while (value >= MEDIA_BYTE_BASE && unit < units.scaled.length - 1) {
    value /= MEDIA_BYTE_BASE;
    unit += 1;
  }
  const rounded = Math.round(value * 10) / 10;
  const canonical = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  const text = groupCanonicalNumericText(canonical, language, DEFAULT_DIGIT_POLICY);
  return `${text} ${units.scaled[unit] ?? units.scaled[units.scaled.length - 1]}`;
}

/**
 * `text` shortened in the middle when it exceeds `limit`, with the full value kept by the
 * caller's `title`. A trailing identifier is usually the distinguishing part, so the middle is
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
 * The full line: `<id> · <mime> · <size>`, omitting a member the reference does not carry.
 *
 * It is the text a `title` holds and an accessible label states; the shorter form below is what
 * fits a row.
 */
export function mediaLine(value: WireValue | undefined, locale?: string): string {
  const bytes = mediaBytes(value);
  const name = mediaName(value);
  return [
    name !== '' ? name : mediaId(value),
    friendlyMediaType(mediaMime(value)),
    bytes === undefined ? '' : humanSize(bytes, locale),
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/** The line a row shows, with a long id shortened in the middle. */
export function mediaDisplayLine(
  value: WireValue | undefined,
  limit = 28,
  locale?: string,
): string {
  const bytes = mediaBytes(value);
  const name = mediaName(value);
  return [
    name !== '' ? name : truncateMiddle(mediaId(value), limit),
    friendlyMediaType(mediaMime(value)),
    bytes === undefined ? '' : humanSize(bytes, locale),
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

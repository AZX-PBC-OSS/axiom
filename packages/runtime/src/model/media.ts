/**
 * The declared media constraints of a capture field, `spec/semantics/model-v1.md` `MODEL-2.1.20`.
 *
 * A `media_ref` value carries its `mime` and `byteSize` on the wire, so a field's `accept` list
 * and byte bounds are checked against a captured value rather than against a filename. A
 * leading-dot extension is therefore matched by the media type the extension denotes: the table
 * below is the closed mapping the compiler and the runtime share, so an extension the compiler
 * admits is an extension the runtime can decide.
 */

/** The closed extension-to-media-type mapping an `accept` extension entry denotes. */
export const MEDIA_EXTENSION_TYPES: ReadonlyMap<string, string> = new Map([
  ['.aac', 'audio/aac'],
  ['.bmp', 'image/bmp'],
  ['.csv', 'text/csv'],
  ['.doc', 'application/msword'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.flac', 'audio/flac'],
  ['.gif', 'image/gif'],
  ['.heic', 'image/heic'],
  ['.heif', 'image/heif'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.json', 'application/json'],
  ['.m4a', 'audio/mp4'],
  ['.mov', 'video/quicktime'],
  ['.mp3', 'audio/mpeg'],
  ['.mp4', 'video/mp4'],
  ['.ogg', 'audio/ogg'],
  ['.opus', 'audio/opus'],
  ['.pdf', 'application/pdf'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.tif', 'image/tiff'],
  ['.tiff', 'image/tiff'],
  ['.txt', 'text/plain'],
  ['.wav', 'audio/wav'],
  ['.webm', 'video/webm'],
  ['.webp', 'image/webp'],
  ['.xls', 'application/vnd.ms-excel'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['.xml', 'application/xml'],
  ['.zip', 'application/zip'],
]);

/** A media type entry: `type/subtype`, with `*` admitted as the subtype. */
const MEDIA_TYPE_ENTRY = /^[a-z]+\/(?:[a-z0-9.+-]+|\*)$/;

/** An extension entry: a leading dot and one lower-case alphanumeric run. */
const EXTENSION_ENTRY = /^\.[a-z0-9]+$/;

/**
 * The canonical spelling of one `accept` entry, or `undefined` when it is not an entry.
 *
 * The compiler stores the lower-case spelling: media types are case-insensitive and the wire
 * `mime` is lower-case, so storing the author's case would make a duplicate depend on how it was
 * typed. The function does not trim: whitespace around an entry is malformed rather than a
 * spelling to normalise away.
 */
export function canonicalMediaAcceptEntry(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined;
  const lower = raw.toLowerCase();
  if (MEDIA_TYPE_ENTRY.test(lower)) return lower;
  // An extension is shorthand for a media type, so an extension the closed table does not
  // name denotes nothing the runtime could match and is malformed, not merely unknown.
  if (EXTENSION_ENTRY.test(lower) && MEDIA_EXTENSION_TYPES.has(lower)) return lower;
  return undefined;
}

/** Whether text is already a canonical `accept` entry. */
export function isCanonicalMediaAcceptEntry(text: string): boolean {
  return canonicalMediaAcceptEntry(text) === text;
}

/**
 * Whether an `accept` entry admits a captured `mime`.
 *
 * `image/*` admits every `image/…`; an exact media type admits only itself; an extension admits
 * the media type the closed table maps it to. A `mime` the wire refused never reaches this
 * function, so the comparison is exact after lower-casing and never a prefix guess.
 */
export function mediaAcceptEntryMatches(entry: string, mime: string): boolean {
  const subject = mime.toLowerCase();
  if (entry.startsWith('.')) return MEDIA_EXTENSION_TYPES.get(entry) === subject;
  if (entry.endsWith('/*')) return subject.startsWith(entry.slice(0, -1));
  return subject === entry;
}

/** Whether any declared `accept` entry admits a captured `mime`. */
export function mediaAcceptMatches(accept: readonly string[], mime: string): boolean {
  return accept.some((entry) => mediaAcceptEntryMatches(entry, mime));
}

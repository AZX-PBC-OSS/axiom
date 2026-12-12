import type { CopyLocale } from './locales.js';

/**
 * The formatting a media constraint sentence needs from the renderer that states it.
 *
 * A constraint is the one shared sentence that reads a file: it names the media types a field
 * accepts in the reader's words and compares two sizes in the reader's marks. The byte table and
 * the media-type table are the renderer's own (the reference renderer's `format/bytes` and
 * `format/media-type` doors), so they arrive here as four functions rather than as an import: the
 * catalogue must not reach into a renderer, and a native bundle must not carry the DOM renderer's
 * tables. Every renderer supplies the same four, so the sentence is written once.
 */
export interface MediaConstraintFormatters {
  /** A byte count in the locale's marks and unit (`12 MB`). */
  readonly formatBytes: (bytes: number, locale: CopyLocale) => string;
  /** What one media type is called in a sentence (`a JPEG image`, never `image/jpeg`). */
  readonly mediaTypeName: (locale: CopyLocale, mediaType: string) => string;
  /** What a list of admitted media types calls each one (`JPEG images`). */
  readonly mediaTypePlural: (locale: CopyLocale, mediaType: string) => string;
  /** The conjunction a locale joins the admitted types with (` or `). */
  readonly mediaTypeSeparator: (locale: CopyLocale) => string;
}

/**
 * A captured media value outside its declared type or byte bound, in one locale's words.
 *
 * `limit` is the declared bound and `value` the file's own size or type, each rendered through the
 * formatter that compares like with like: two byte counts pass through the same byte table, so a
 * sentence never sets `12500000` beside `5000000 kB`.
 */
export type MediaConstraint = (
  label: string,
  member: 'accept' | 'minBytes' | 'maxBytes',
  limit: readonly string[] | number,
  value: string | number,
) => string;

/** The two frames one locale states: a type it does not take, and a size outside its bound. */
export interface MediaSentences {
  /** `Photo takes JPEG images. The file is a ZIP file.` */
  readonly accepted: (label: string, admitted: string, fileType: string) => string;
  /** `Photo is 12 MB; the limit is 5 MB.` */
  readonly bytes: (
    label: string,
    member: 'minBytes' | 'maxBytes',
    size: string,
    bound: string,
  ) => string;
}

/**
 * The media types an `accept` constraint admits, in the locale's own words and separator, or the
 * declared byte bound a `minBytes`/`maxBytes` constraint states.
 *
 * `Array.isArray` would widen the list to `any[]`; reading the number arm first keeps both arms
 * narrow, and the nine locales state the sentence through this one formatter.
 */
function admittedMediaTypes(
  limit: readonly string[] | number,
  locale: CopyLocale,
  formatters: MediaConstraintFormatters,
): string {
  if (typeof limit === 'number') return String(limit);
  return limit
    .map((entry) => formatters.mediaTypePlural(locale, entry))
    .join(formatters.mediaTypeSeparator(locale));
}

/**
 * The offending size and the declared bound, each in the sentence's own units.
 *
 * The bound and the offending size pass through the same formatter, which is what makes
 * `Photo is 12 MB; the limit is 5 MB` compare two sizes rather than two integer byte counts, and
 * the same formatter the capture panel's file line reads, so the two never disagree at GB scale
 * and above.
 */
function mediaSizeParts(
  limit: readonly string[] | number,
  value: string | number,
  locale: CopyLocale,
  formatters: MediaConstraintFormatters,
): { readonly size: string; readonly bound: string } {
  return {
    size: typeof value === 'number' ? formatters.formatBytes(value, locale) : value,
    bound: typeof limit === 'number' ? formatters.formatBytes(limit, locale) : limit.join(', '),
  };
}

/**
 * One locale's `mediaConstraint` sentence, bound to the formatters its renderer supplies.
 *
 * A renderer calls the locale door once while it builds its catalogue, so the sentence is a
 * closure over the locale and the tables rather than a lookup on every refusal.
 */
export function bindMediaConstraint(
  locale: CopyLocale,
  sentences: MediaSentences,
  formatters: MediaConstraintFormatters,
): MediaConstraint {
  return (label, member, limit, value) => {
    if (member === 'accept') {
      const admitted = admittedMediaTypes(limit, locale, formatters);
      return sentences.accepted(label, admitted, formatters.mediaTypeName(locale, String(value)));
    }
    const { size, bound } = mediaSizeParts(limit, value, locale, formatters);
    return sentences.bytes(label, member, size, bound);
  };
}

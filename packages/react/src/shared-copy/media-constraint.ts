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
interface MediaSentences {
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

const MEDIA_SENTENCES: Readonly<Record<CopyLocale, MediaSentences>> = {
  en: {
    accepted: (label, admitted, fileType) => `${label} takes ${admitted}. The file is ${fileType}.`,
    bytes: (label, member, size, bound) =>
      member === 'minBytes'
        ? `${label} is ${size}; the minimum is ${bound}.`
        : `${label} is ${size}; the limit is ${bound}.`,
  },
  es: {
    accepted: (label, admitted, fileType) =>
      `${label} acepta ${admitted}. El archivo es ${fileType}.`,
    bytes: (label, member, size, bound) =>
      member === 'minBytes'
        ? `${label} pesa ${size}; el mínimo es ${bound}.`
        : `${label} pesa ${size}; el límite es ${bound}.`,
  },
  pt: {
    accepted: (label, admitted, fileType) =>
      `${label} aceita ${admitted}. O ficheiro é ${fileType}.`,
    bytes: (label, member, size, bound) =>
      member === 'minBytes'
        ? `${label} pesa ${size}; o mínimo é ${bound}.`
        : `${label} pesa ${size}; o limite é ${bound}.`,
  },
  ar: {
    accepted: (label, admitted, fileType) => `${label} يقبل ${admitted}. هذا الملف ${fileType}.`,
    bytes: (label, member, size, bound) =>
      member === 'minBytes'
        ? `${label} حجمه ${size}؛ الحد الأدنى ${bound}.`
        : `${label} حجمه ${size}؛ الحد الأقصى ${bound}.`,
  },
  fr: {
    accepted: (label, admitted, fileType) =>
      `${label} accepte ${admitted}. Le fichier est ${fileType}.`,
    bytes: (label, member, size, bound) =>
      member === 'minBytes'
        ? `${label} pèse ${size} ; le minimum est ${bound}.`
        : `${label} pèse ${size} ; la limite est ${bound}.`,
  },
  de: {
    accepted: (label, admitted, fileType) =>
      `${label} akzeptiert ${admitted}. Die Datei ist ${fileType}.`,
    bytes: (label, member, size, bound) =>
      member === 'minBytes'
        ? `${label}: ${size}; das Minimum ist ${bound}.`
        : `${label}: ${size}; das Maximum ist ${bound}.`,
  },
  it: {
    accepted: (label, admitted, fileType) => `${label} accetta ${admitted}. Il file è ${fileType}.`,
    bytes: (label, member, size, bound) =>
      member === 'minBytes'
        ? `${label}: ${size}; il minimo è ${bound}.`
        : `${label}: ${size}; il massimo è ${bound}.`,
  },
  ru: {
    accepted: (label, admitted, fileType) =>
      `${label} принимает ${admitted}. Этот файл: ${fileType}.`,
    bytes: (label, member, size, bound) =>
      member === 'minBytes'
        ? `${label}: ${size}; минимум ${bound}.`
        : `${label}: ${size}; максимум ${bound}.`,
  },
  zh: {
    accepted: (label, admitted, fileType) => `${label}接受${admitted}。此文件是${fileType}。`,
    bytes: (label, member, size, bound) =>
      member === 'minBytes'
        ? `${label}：${size}，最小为 ${bound}。`
        : `${label}：${size}，最大为 ${bound}。`,
  },
};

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
 * A renderer calls this once per locale while it builds its catalogue, so the sentence is a
 * closure over the locale and the tables rather than a lookup on every refusal.
 */
export function createMediaConstraint(
  locale: CopyLocale,
  formatters: MediaConstraintFormatters,
): MediaConstraint {
  const sentences = MEDIA_SENTENCES[locale];
  return (label, member, limit, value) => {
    if (member === 'accept') {
      const admitted = admittedMediaTypes(limit, locale, formatters);
      return sentences.accepted(label, admitted, formatters.mediaTypeName(locale, String(value)));
    }
    const { size, bound } = mediaSizeParts(limit, value, locale, formatters);
    return sentences.bytes(label, member, size, bound);
  };
}

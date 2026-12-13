import { MEDIA_EXTENSION_TYPES } from '@azx-pbc/axiom-runtime';

/**
 * Media types as words, mirroring `@azx-pbc/axiom-web`'s `format/media-type` door.
 *
 * A native bundle must not carry the DOM renderer, so this table is duplicated rather than
 * imported. It is the table `createMediaConstraint` binds a locale's constraint sentence to, and
 * `test/a11y/copy-parity.test.ts` holds the resulting sentences equal to the reference's in every
 * locale, which is what keeps the two copies one decision.
 *
 * The closed type table is locale-free. Only the words a sentence surrounds a type with - the
 * noun, its article, the conjunction that joins admitted types - belong to a language, and each
 * locale door states them beside its own sentences.
 */

/** The kind of thing one media type names, which selects the noun a sentence uses. */
type MediaNoun = 'image' | 'audio' | 'video' | 'file';

interface MediaTypeName {
  readonly name: string;
  /** The badge/line label when it differs from the sentence name (for example `TXT` vs `plain-text`). */
  readonly shortName?: string;
  readonly noun: MediaNoun;
}

const MEDIA_TYPES: ReadonlyMap<string, MediaTypeName> = new Map<string, MediaTypeName>([
  ['image/jpeg', { name: 'JPEG', noun: 'image' }],
  ['image/jpg', { name: 'JPEG', noun: 'image' }],
  ['image/png', { name: 'PNG', noun: 'image' }],
  ['image/gif', { name: 'GIF', noun: 'image' }],
  ['image/webp', { name: 'WebP', noun: 'image' }],
  ['image/heic', { name: 'HEIC', noun: 'image' }],
  ['image/heif', { name: 'HEIF', noun: 'image' }],
  ['image/svg+xml', { name: 'SVG', noun: 'image' }],
  ['image/bmp', { name: 'BMP', noun: 'image' }],
  ['image/tiff', { name: 'TIFF', noun: 'image' }],
  ['image/avif', { name: 'AVIF', noun: 'image' }],
  ['audio/mpeg', { name: 'MP3', noun: 'audio' }],
  ['audio/aac', { name: 'AAC', noun: 'audio' }],
  ['audio/mp4', { name: 'M4A', noun: 'audio' }],
  ['audio/ogg', { name: 'Ogg', noun: 'audio' }],
  ['audio/opus', { name: 'Opus', noun: 'audio' }],
  ['audio/wav', { name: 'WAV', noun: 'audio' }],
  ['audio/x-wav', { name: 'WAV', noun: 'audio' }],
  ['audio/webm', { name: 'WebM', noun: 'audio' }],
  ['audio/flac', { name: 'FLAC', noun: 'audio' }],
  ['video/mp4', { name: 'MP4', noun: 'video' }],
  ['video/webm', { name: 'WebM', noun: 'video' }],
  ['video/quicktime', { name: 'QuickTime', noun: 'video' }],
  ['video/ogg', { name: 'Ogg', noun: 'video' }],
  ['application/pdf', { name: 'PDF', noun: 'file' }],
  ['application/zip', { name: 'ZIP', noun: 'file' }],
  ['application/json', { name: 'JSON', noun: 'file' }],
  ['application/xml', { name: 'XML', noun: 'file' }],
  ['text/plain', { name: 'plain-text', shortName: 'TXT', noun: 'file' }],
  ['text/csv', { name: 'CSV', noun: 'file' }],
  ['application/msword', { name: 'Word', noun: 'file' }],
  [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    { name: 'Word', noun: 'file' },
  ],
  ['application/vnd.ms-excel', { name: 'Excel', noun: 'file' }],
  [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    { name: 'Excel', noun: 'file' },
  ],
  ['application/octet-stream', { name: 'binary', shortName: 'Binary', noun: 'file' }],
]);

/**
 * The English type names that are read as letters rather than as a word.
 *
 * Every one begins with a letter whose spoken name starts with a vowel sound (`em`, `es`, `ex`),
 * so the sentence needs `an`. The list is closed because the table it describes is: an
 * orthographic rule over capitalized names cannot tell a spelled initialism (`MP3`) from an
 * acronym a reader says as a word (`FLAC`, `WAV`, `ZIP`), and calling `an FLAC audio file` is
 * the defect such a rule produces. A name this set does not carry takes the article its first
 * letter asks for.
 */
const LETTER_READ_NAMES: ReadonlySet<string> = new Set(['M4A', 'MP3', 'MP4', 'SVG', 'XML']);

/** One language's media vocabulary: the nouns a type is called, and how a sentence frames them. */
export interface MediaWords {
  /** The singular noun each media kind is called (`image`, `Bild`, `صورة`). */
  readonly nouns: Readonly<Record<MediaNoun, string>>;
  /** The plural of each singular noun. */
  readonly plurals: Readonly<Record<MediaNoun, string>>;
  /** What one type this field does not take is called (`a type this field does not take`). */
  readonly unknownType: string;
  /** What a list of such types is called (`other file types`). */
  readonly unknownTypes: string;
  /** The conjunction joining the types a field admits (` or `, ` أو `, ` oder `). */
  readonly separator: string;
  /** How this language writes a singular type beside its noun. */
  readonly grammar: MediaGrammar;
}

/**
 * How one language writes a media type beside the noun it names.
 *
 * The type name is the closed table's spelling in every language; only its order and the article
 * in front of the noun differ, and each arm below is one of those shapes rather than a per-locale
 * branch in the sentence compiler.
 */
type MediaGrammar =
  /** English: `a JPEG image`, `an MP3 audio file`; the name leads and an article precedes it. */
  | { readonly kind: 'english' }
  /** Chinese: `PNG 图片`; the name leads and no article is written. */
  | { readonly kind: 'typename-first' }
  /** Arabic and Russian: `изображение PNG`; the noun leads and no article is written. */
  | { readonly kind: 'noun-first' }
  /**
   * A gendered language: `una imagen JPEG`, `un fichier PDF`.
   *
   * `compound` writes the German shape, where the type name joins the noun with a hyphen
   * (`JPEG-Bild`). `vowelElision` writes the Italian shape, where an article ending in a vowel
   * before a noun beginning with one is elided (`un'immagine PNG`).
   */
  | {
      readonly kind: 'gendered';
      readonly articles: Readonly<Record<MediaNoun, string>>;
      readonly compound: boolean;
      readonly vowelElision: { readonly from: string; readonly to: string } | undefined;
    };

function mediaTypeOf(entry: string): string {
  const trimmed = entry.trim().toLowerCase();
  const base = (trimmed.split(';')[0] ?? '').trim();
  return base.startsWith('.') ? (MEDIA_EXTENSION_TYPES.get(base) ?? '') : base;
}

function namedMediaType(entry: string): MediaTypeName | undefined {
  const type = mediaTypeOf(entry);
  return type === '' ? undefined : MEDIA_TYPES.get(type);
}

/**
 * The short display name for one media type from the closed table, or empty text when unknown.
 *
 * Mirrors `@azx-pbc/axiom-web`'s `mediaTypeShortName`: raw MIME strings and unknown subtypes are
 * never echoed to the reader.
 */
export function friendlyMediaType(mime: string): string {
  const named = namedMediaType(mime);
  if (named === undefined) return '';
  return named.shortName ?? named.name;
}

/**
 * What one media type is called in a sentence: `a JPEG image`, `argumento JPEG`.
 *
 * A raw MIME string is never echoed: a type the closed table does not carry reads as this
 * language's phrase for a type the field does not take.
 */
export function mediaTypeNameIn(words: MediaWords, mediaType: string): string {
  const named = namedMediaType(mediaType);
  if (named === undefined) return words.unknownType;
  const noun = words.nouns[named.noun];
  switch (words.grammar.kind) {
    case 'english': {
      // A vowel letter is a vowel sound here (`an Opus`, `an AVIF`); the closed set names the
      // letters whose written form does not show the sound.
      const article =
        /^[aeiou]/iu.test(named.name) || LETTER_READ_NAMES.has(named.name) ? 'an' : 'a';
      return `${article} ${named.name} ${noun}`;
    }
    case 'typename-first':
      return `${named.name} ${noun}`;
    case 'noun-first':
      return `${noun} ${named.name}`;
    case 'gendered': {
      const grammar = words.grammar;
      const article = grammar.articles[named.noun];
      if (grammar.compound) return `${article} ${named.name}-${noun}`;
      if (
        grammar.vowelElision !== undefined &&
        article === grammar.vowelElision.from &&
        /^[aeiou]/iu.test(noun)
      ) {
        return `${grammar.vowelElision.to}${noun} ${named.name}`;
      }
      return `${article} ${noun} ${named.name}`;
    }
  }
}

/** What a list of admitted media types calls each one in this language. */
export function mediaTypePluralIn(words: MediaWords, mediaType: string): string {
  const named = namedMediaType(mediaType);
  if (named === undefined) return words.unknownTypes;
  const plural = words.plurals[named.noun];
  switch (words.grammar.kind) {
    case 'english':
    case 'typename-first':
      return `${named.name} ${plural}`;
    case 'noun-first':
      return `${plural} ${named.name}`;
    case 'gendered':
      return words.grammar.compound ? `${named.name}-${plural}` : `${plural} ${named.name}`;
  }
}

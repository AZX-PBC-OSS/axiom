import { MEDIA_EXTENSION_TYPES } from '@azx-pbc/axiom-runtime';
import type { CountryLocale } from './country-names.js';

/**
 * What a media type is called in a sentence.
 *
 * A declaration states `image/jpeg` and a file reports `application/zip`, and neither is a word a
 * reader recognises. This module is the one place the wire spelling becomes a noun phrase, so a
 * constraint sentence and a capture refusal name the same type the same way. The table is closed:
 * a type it does not carry is not spelled as its MIME string, because a machine key in a sentence
 * is the defect this module exists to remove.
 */

/** The noun a media type is a kind of. */
type MediaNoun = 'image' | 'audio' | 'video' | 'file';

interface MediaTypeName {
  /** The short name a person reads in a sentence, or the words for the subtype when it has no short one. */
  readonly name: string;
  /** The badge/line label when it differs from the sentence name (for example `TXT` vs `plain-text`). */
  readonly shortName?: string;
  readonly noun: MediaNoun;
}

/** The media types the shipped host names, keyed by their wire spelling. */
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

/** The noun phrases one locale gives a type, singular and plural. */
interface NounWords {
  readonly image: string;
  readonly imagePlural: string;
  readonly audio: string;
  readonly audioPlural: string;
  readonly video: string;
  readonly videoPlural: string;
  readonly file: string;
  readonly filePlural: string;
}

/**
 * The classifier noun each locale pairs with a short type name.
 *
 * English puts the article and the noun after the acronym (`a JPEG image`); French, Spanish,
 * Portuguese, German and Italian do the same with their own article and gender; Russian, Arabic
 * and Chinese put the noun first and carry no article, which is why the phrase, not a template,
 * is the unit here.
 */
const NOUNS: Readonly<Record<CountryLocale, NounWords>> = {
  en: {
    image: 'image',
    imagePlural: 'images',
    audio: 'audio file',
    audioPlural: 'audio files',
    video: 'video',
    videoPlural: 'videos',
    file: 'file',
    filePlural: 'files',
  },
  es: {
    image: 'imagen',
    imagePlural: 'imágenes',
    audio: 'archivo de audio',
    audioPlural: 'archivos de audio',
    video: 'vídeo',
    videoPlural: 'vídeos',
    file: 'archivo',
    filePlural: 'archivos',
  },
  pt: {
    image: 'imagem',
    imagePlural: 'imagens',
    audio: 'ficheiro de áudio',
    audioPlural: 'ficheiros de áudio',
    video: 'vídeo',
    videoPlural: 'vídeos',
    file: 'ficheiro',
    filePlural: 'ficheiros',
  },
  fr: {
    image: 'image',
    imagePlural: 'images',
    audio: 'fichier audio',
    audioPlural: 'fichiers audio',
    video: 'vidéo',
    videoPlural: 'vidéos',
    file: 'fichier',
    filePlural: 'fichiers',
  },
  ar: {
    image: 'صورة',
    imagePlural: 'صور',
    audio: 'ملف صوتي',
    audioPlural: 'ملفات صوتية',
    video: 'فيديو',
    videoPlural: 'مقاطع فيديو',
    file: 'ملف',
    filePlural: 'ملفات',
  },
  de: {
    image: 'Bild',
    imagePlural: 'Bilder',
    audio: 'Audiodatei',
    audioPlural: 'Audiodateien',
    video: 'Video',
    videoPlural: 'Videos',
    file: 'Datei',
    filePlural: 'Dateien',
  },
  it: {
    image: 'immagine',
    imagePlural: 'immagini',
    audio: 'file audio',
    audioPlural: 'file audio',
    video: 'video',
    videoPlural: 'video',
    file: 'file',
    filePlural: 'file',
  },
  ru: {
    image: 'изображение',
    imagePlural: 'изображения',
    audio: 'аудиофайл',
    audioPlural: 'аудиофайлы',
    video: 'видео',
    videoPlural: 'видеофайлы',
    file: 'файл',
    filePlural: 'файлы',
  },
  zh: {
    image: '图片',
    imagePlural: '图片',
    audio: '音频文件',
    audioPlural: '音频文件',
    video: '视频',
    videoPlural: '视频',
    file: '文件',
    filePlural: '文件',
  },
};

/** The phrase a type this table does not carry is called, singular and plural. */
const UNKNOWN: Readonly<Record<CountryLocale, { readonly one: string; readonly many: string }>> = {
  en: {
    one: 'a type this field does not take',
    many: 'other file types',
  },
  es: {
    one: 'un tipo que este campo no admite',
    many: 'otros tipos de archivo',
  },
  pt: {
    one: 'um tipo que este campo não aceita',
    many: 'outros tipos de ficheiro',
  },
  fr: {
    one: "un type que ce champ n'accepte pas",
    many: "d'autres types de fichier",
  },
  ar: {
    one: 'نوع لا يقبله هذا الحقل',
    many: 'أنواع ملفات أخرى',
  },
  de: {
    one: 'ein Typ, den dieses Feld nicht annimmt',
    many: 'andere Dateitypen',
  },
  it: {
    one: 'un tipo che questo campo non accetta',
    many: 'altri tipi di file',
  },
  ru: {
    one: 'тип, который это поле не принимает',
    many: 'другие типы файлов',
  },
  zh: {
    one: '此字段不接受的文件类型',
    many: '其他文件类型',
  },
};

/**
 * The grammatical gender each locale gives a classifier noun.
 *
 * The article follows the noun, not the acronym: Spanish says `una imagen` and `un archivo`, and
 * German says `ein Bild` and `eine Audiodatei`. English is the one locale whose article follows
 * the type name instead (`a JPEG image`, `an MP3 audio file`), which is why the name is a
 * parameter.
 */
const GENDER: Readonly<Record<CountryLocale, Readonly<Record<MediaNoun, 'f' | 'm' | 'n'>>>> = {
  en: { image: 'n', audio: 'n', video: 'n', file: 'n' },
  es: { image: 'f', audio: 'm', video: 'm', file: 'm' },
  pt: { image: 'f', audio: 'm', video: 'm', file: 'm' },
  fr: { image: 'f', audio: 'm', video: 'f', file: 'm' },
  ar: { image: 'f', audio: 'm', video: 'm', file: 'm' },
  de: { image: 'n', audio: 'f', video: 'n', file: 'f' },
  it: { image: 'f', audio: 'm', video: 'm', file: 'm' },
  ru: { image: 'n', audio: 'm', video: 'n', file: 'm' },
  zh: { image: 'n', audio: 'n', video: 'n', file: 'n' },
};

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

/** The indefinite article a locale puts before a named type. */
function articleOf(locale: CountryLocale, noun: MediaNoun, name: string): string {
  switch (locale) {
    case 'en':
      // A vowel letter is a vowel sound here (`an Opus`, `an AVIF`); the closed set is what names
      // the letters whose written form does not show the sound.
      return /^[aeiou]/iu.test(name) || LETTER_READ_NAMES.has(name) ? 'an' : 'a';
    case 'es':
      return GENDER.es[noun] === 'f' ? 'una' : 'un';
    case 'pt':
      return GENDER.pt[noun] === 'f' ? 'uma' : 'um';
    case 'fr':
      return GENDER.fr[noun] === 'f' ? 'une' : 'un';
    case 'de':
      return GENDER.de[noun] === 'f' ? 'eine' : 'ein';
    case 'it':
      return GENDER.it[noun] === 'f' ? 'una' : 'un';
    case 'ar':
    case 'ru':
    case 'zh':
      return '';
  }
}

/** Whether a locale writes the type name before the classifier noun rather than after it. */
function nameFirst(locale: CountryLocale): boolean {
  return locale === 'en' || locale === 'zh';
}

/** The media type an `accept` entry denotes, resolving an extension through the closed table. */
function mediaTypeOf(entry: string): string {
  const trimmed = entry.trim().toLowerCase();
  const base = (trimmed.split(';')[0] ?? '').trim();
  return base.startsWith('.') ? (MEDIA_EXTENSION_TYPES.get(base) ?? '') : base;
}

/** The type name and noun one entry denotes, or `undefined` when the table does not carry it. */
function namedType(entry: string): MediaTypeName | undefined {
  const type = mediaTypeOf(entry);
  return type === '' ? undefined : MEDIA_TYPES.get(type);
}

/**
 * The short display name for one media type from the closed table, or empty text when unknown.
 *
 * Every badge, file line and constraint sentence reads the same closed table, so wire MIME strings
 * and raw subtypes are never echoed to the reader.
 */
export function mediaTypeShortName(mediaType: string): string {
  const named = namedType(mediaType);
  if (named === undefined) return '';
  return named.shortName ?? named.name;
}

/**
 * Whether the closed table carries this type, answered from the table rather than from a sentence.
 *
 * A formatter that compared two rendered phrases to decide this answered the host's own copy
 * port instead of the table: a host returning one label for every type, or delegating unknown
 * types to the same sentence, made a known type read as unknown. Internal to the renderer, so it
 * states no door of its own.
 */
export function isKnownMediaType(mediaType: string): boolean {
  return namedType(mediaType) !== undefined;
}

/** A singular noun phrase for a media type, never its wire spelling. */
export function mediaTypeNameIn(locale: CountryLocale, mediaType: string): string {
  const named = namedType(mediaType);
  if (named === undefined) return UNKNOWN[locale].one;
  const noun = NOUNS[locale][named.noun];
  const article = articleOf(locale, named.noun, named.name);
  if (nameFirst(locale)) {
    return article === '' ? `${named.name} ${noun}` : `${article} ${named.name} ${noun}`;
  }
  // German compounds the type and the noun: `ein JPEG-Bild`, `eine ZIP-Datei`.
  if (locale === 'de') return `${article} ${named.name}-${noun}`;
  // Italian elides the feminine article before a vowel: `un'immagine`, not `una immagine`.
  if (locale === 'it' && article === 'una' && /^[aeiou]/iu.test(noun)) {
    return `un'${noun} ${named.name}`;
  }
  return article === '' ? `${noun} ${named.name}` : `${article} ${noun} ${named.name}`;
}

/** The plural classifier a locale gives one noun kind. */
function pluralOf(locale: CountryLocale, noun: MediaNoun): string {
  switch (noun) {
    case 'image':
      return NOUNS[locale].imagePlural;
    case 'audio':
      return NOUNS[locale].audioPlural;
    case 'video':
      return NOUNS[locale].videoPlural;
    case 'file':
      return NOUNS[locale].filePlural;
  }
}

/** A plural noun phrase for a media type, for the list a field accepts. */
export function mediaTypePluralIn(locale: CountryLocale, mediaType: string): string {
  const named = namedType(mediaType);
  if (named === undefined) return UNKNOWN[locale].many;
  const noun = pluralOf(locale, named.noun);
  if (nameFirst(locale)) return `${named.name} ${noun}`;
  if (locale === 'de') return `${named.name}-${noun}`;
  return `${noun} ${named.name}`;
}

/** The conjunction a locale joins two admitted media types with. */
export function mediaTypeSeparatorIn(locale: CountryLocale): string {
  switch (locale) {
    case 'en':
      return ' or ';
    case 'es':
      return ' o ';
    case 'pt':
      return ' ou ';
    case 'fr':
      return ' ou ';
    case 'ar':
      return ' أو ';
    case 'de':
      return ' oder ';
    case 'it':
      return ' o ';
    case 'ru':
      return ' или ';
    case 'zh':
      return '或';
  }
}

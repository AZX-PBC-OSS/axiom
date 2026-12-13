/**
 * `@azx-pbc/axiom-native/copy/de`: the German catalogue, one language and no sibling.
 *
 * A host that already knows its language imports this door rather than the aggregate
 * `@azx-pbc/axiom-native/copy`, so its Metro bundle instantiates one language's sentences and
 * one catalogue engine, not nine. `hostCopy()` returns the aggregate door's own object for this
 * language, so a form that reads both gets one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { createMediaConstraint, sharedFormCopy } from '@azx-pbc/axiom-react/copy/de';
import type { MediaConstraintFormatters } from '@azx-pbc/axiom-react/copy/de';
import { createLocaleHostCopy, projectShippedHostCopy } from './core.js';
import type { HostCopy, LocaleHostCopySpec, OwnedHostCopy } from './core.js';
import { bytesText, draftTimestampText, LATIN_BYTE_UNITS } from './display.js';
import type { DateWords, DisplayWords } from './display.js';
import { mediaTypeNameIn, mediaTypePluralIn } from './media.js';
import type { MediaWords } from './media.js';

export type { BufferParams, ExtraBufferReason, HostCopy, HostCopyLocale } from './core.js';

/** The words German answers a boolean with. */
const YES_NO: { readonly yes: string; readonly no: string } = { yes: 'Ja', no: 'Nein' };

/** What separates the members of a list in German. */
const LIST_SEPARATOR: string = ', ';

/** The marks German prints between digits, and when it starts grouping. */
const NUMERIC: DisplayWords['numeric'] = { group: '.', decimal: ',', minimumGroupingDigits: 1 };

/** The month names German reads, January first. */
const MONTHS: readonly string[] = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

/** What German places between a date and the clock that follows it. */
const INSTANT_GLUE: string = ', ';

/** The unit names German reads for a duration. */
const DURATION_FORMS: DisplayWords['durationUnits'] = Object.freeze({
  hours: { one: 'Stunde', other: 'Stunden' },
  minutes: { one: 'Minute', other: 'Minuten' },
  seconds: { one: 'Sekunde', other: 'Sekunden' },
});

/** The noun a list of unspellable records is counted with. */
const ROW_NOUNS: DisplayWords['rowNouns'] = { one: 'Zeile', other: 'Zeilen' };

/** Where German places a currency mark beside the amount. */
const MONEY: DisplayWords['money'] = { side: 'after', gap: '\u00A0' };

/** The metre symbol beside a coordinate accuracy radius. */
const METRE: string = 'm';

/** The byte-size unit symbols German prints. */
const BYTE_UNITS: DisplayWords['byteUnits'] = LATIN_BYTE_UNITS;

/** How German writes a civil date, and the glue before a clock. */
const DATE: DateWords = {
  kind: 'named',
  months: MONTHS,
  style: 'day-dot-month-year',
  dateTimeGlue: INSTANT_GLUE,
};

/** The media nouns German names a file with. */
const MEDIA_NOUNS: MediaWords['nouns'] = {
  image: 'Bild',
  audio: 'Audiodatei',
  video: 'Video',
  file: 'Datei',
};

/** The plural of each media noun. */
const MEDIA_PLURALS: MediaWords['plurals'] = {
  image: 'Bilder',
  audio: 'Audiodateien',
  video: 'Videos',
  file: 'Dateien',
};

/** What German calls a type this field does not take. */
const UNKNOWN_TYPE: { readonly one: string; readonly many: string } = {
  one: 'ein Typ, den dieses Feld nicht annimmt',
  many: 'andere Dateitypen',
};

/** How German frames a media type in a sentence. */
const MEDIA: MediaWords = {
  nouns: MEDIA_NOUNS,
  plurals: MEDIA_PLURALS,
  unknownType: UNKNOWN_TYPE.one,
  unknownTypes: UNKNOWN_TYPE.many,
  separator: ' oder ',
  grammar: {
    kind: 'gendered',
    articles: {
      image: 'ein',
      audio: 'eine',
      video: 'ein',
      file: 'eine',
    },
    compound: true,
    vowelElision: undefined,
  },
};

/** The German value vocabulary the display port and the media constraint sentence read. */
const DISPLAY: DisplayWords = {
  yes: YES_NO.yes,
  no: YES_NO.no,
  listSeparator: LIST_SEPARATOR,
  numeric: NUMERIC,
  date: DATE,
  durationUnits: DURATION_FORMS,
  rowNouns: ROW_NOUNS,
  money: MONEY,
  metreSymbol: METRE,
  byteUnits: BYTE_UNITS,
};

/** The sentences only this renderer states, in German. */
const OWNED: OwnedHostCopy = {
  optionsNeedDependencies: (labels) =>
    labels.length === 0
      ? 'Füllen Sie zuerst die erforderlichen vorherigen Felder aus, um Optionen anzuzeigen.'
      : `Beantworten Sie zuerst ${labels.join(LIST_SEPARATOR)}, um Optionen anzuzeigen.`,
  screenUnavailable: (screenId) => `Dieses Formular kann nicht abgesendet werden (${screenId}).`,
  positionClear: (label) => `${label} löschen`,
  searchOptions: (label) => `${label} durchsuchen`,
  stepPrevious: () => 'Zurück',
  stepNext: () => 'Weiter',
  timeFormat: () => 'Verwenden Sie das Format HH:MM oder HH:MM:SS.',
  instantFormat: () => 'Verwenden Sie das Format JJJJ-MM-TTTHH:mm:ss.sssZ.',
  cacheLoading: () => 'Das gespeicherte Formular wird geöffnet…',
  cacheOpenFailed: () => 'Dieses Formular kann nicht aus dem lokalen Speicher geöffnet werden.',
  cacheOpenFailedDetail: () =>
    'Die gespeicherte Kopie konnte nicht gelesen werden. Versuchen Sie es erneut und suchen Sie nach einer Aktualisierung, wenn es weiter fehlschlägt.',
  cacheReopenFailed: () =>
    'Der lokale Speicher konnte nicht erneut geöffnet werden. Ihre Antworten bleiben auf diesem Bildschirm.',
  cacheOffline: () => 'Dieses Formular kann offline nicht geöffnet werden.',
  cacheRetry: () => 'Erneut versuchen',
  cacheSubmit: () => 'Absenden',
  cacheSubmitWriteFailed: () =>
    'Der lokale Speicher hat das Schreiben abgelehnt. Ihre Antworten bleiben auf diesem Bildschirm; versuchen Sie es erneut.',
  cacheSubmitInvalid: () =>
    'Das Formular konnte nicht abgesendet werden. Prüfen Sie die markierten Felder und versuchen Sie es erneut.',
  cacheSavedQueued: () =>
    'Auf diesem Gerät gespeichert. Es wird gesendet, sobald Sie wieder online sind.',
  cacheSavedExisting: () =>
    'Dies war bereits auf diesem Gerät gespeichert. Es wird gesendet, sobald Sie wieder online sind.',
  cacheDraftTitle: () => 'Gespeicherte Antworten fortsetzen?',
  cacheDraftBody: (updatedAt) =>
    `Sie haben gespeicherte Antworten vom ${draftTimestampText(updatedAt, DATE)}. Sie können sie fortsetzen oder neu beginnen.`,
  cacheDraftResume: () => 'Gespeicherte Antworten fortsetzen',
  cacheDraftDiscard: () => 'Neu beginnen',
  cacheDraftDiscardFailed: () =>
    'Ihre gespeicherten Antworten konnten nicht gelöscht werden. Sie liegen weiterhin auf diesem Gerät; versuchen Sie es erneut.',
  cacheDraftReadFailed: () =>
    'Ihre gespeicherten Antworten konnten nicht gelesen werden. Auf diesem Gerät wurde nichts ersetzt; versuchen Sie es erneut.',
  cacheRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_hash':
        return 'Das gespeicherte Formular stimmt nicht mit der erwarteten Kopie überein. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      case 'no_record_date':
        return 'Dieses Formular benötigt ein Datensatzdatum, um offline geöffnet werden zu können. Öffnen Sie es mit einem gesetzten Datum.';
      case 'table_digest_missing':
        return 'Eine Tabelle, die dieses Formular benötigt, kann auf diesem Gerät nicht geprüft werden. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      case 'table_digest_mismatch':
        return 'Eine gespeicherte Tabelle stimmt nicht mit dem Formular überein, das sie bindet. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      case 'table_missing':
        return 'Eine Tabelle, die dieses Formular benötigt, ist auf diesem Gerät noch nicht gespeichert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      case 'table_stale':
        return 'Eine gespeicherte Tabelle ist für diesen Datensatz veraltet. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
    }
  },
  cachePublishRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_digest_mismatch':
        return 'Das gespeicherte Formular stimmt nicht mit der erwarteten Kopie überein, daher wurde es nicht installiert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      case 'artifact_conflict':
        return 'Eine andere Kopie dieses Formulars ist bereits auf diesem Gerät gespeichert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      case 'dataset_digest_mismatch':
        return 'Eine Tabelle stimmt nicht mit dem Formular überein, das sie bindet, daher wurde nichts installiert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      case 'dataset_conflict':
        return 'Eine andere Kopie einer Tabelle ist bereits auf diesem Gerät gespeichert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      case 'dataset_unpinned':
        return 'Die Aktualisierung enthält eine Tabelle, die dieses Formular nicht verwendet, daher wurde nichts installiert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
    }
  },
};

/**
 * The byte and type tables this catalogue's media constraint sentence is bound to.
 *
 * Every formatter answers in this file's language, which is the only one its sentence states.
 */
const MEDIA_FORMATTERS: MediaConstraintFormatters = {
  formatBytes: (bytes) => bytesText(bytes, NUMERIC, BYTE_UNITS),
  mediaTypeName: (_locale, mediaType) => mediaTypeNameIn(MEDIA, mediaType),
  mediaTypePlural: (_locale, mediaType) => mediaTypePluralIn(MEDIA, mediaType),
  mediaTypeSeparator: () => MEDIA.separator,
};

/** Everything the German catalogue is composed from. */
const SPEC: LocaleHostCopySpec = {
  locale: 'de',
  shared: sharedFormCopy(),
  mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
  owned: OWNED,
  display: DISPLAY,
  media: MEDIA,
};

/** The German catalogue, composed once from this file's words. */
const SHIPPED: HostCopy = createLocaleHostCopy(SPEC);

/**
 * The German catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function hostCopy(projectTimeslot?: TimeslotClockProjector): HostCopy {
  return projectTimeslot === undefined ? SHIPPED : projectShippedHostCopy(SHIPPED, projectTimeslot);
}

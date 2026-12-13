/**
 * `@azx-pbc/axiom-native/copy/it`: the Italian catalogue, one language and no sibling.
 *
 * A host that already knows its language imports this door rather than the aggregate
 * `@azx-pbc/axiom-native/copy`, so its Metro bundle instantiates one language's sentences and
 * one catalogue engine, not nine. `hostCopy()` returns the aggregate door's own object for this
 * language, so a form that reads both gets one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { createMediaConstraint, sharedFormCopy } from '@azx-pbc/axiom-react/copy/it';
import type { MediaConstraintFormatters } from '@azx-pbc/axiom-react/copy/it';
import { createLocaleHostCopy, projectShippedHostCopy } from './core.js';
import type { HostCopy, LocaleHostCopySpec, OwnedHostCopy } from './core.js';
import { bytesText, draftTimestampText, LATIN_BYTE_UNITS } from './display.js';
import type { DateWords, DisplayWords } from './display.js';
import { mediaTypeNameIn, mediaTypePluralIn } from './media.js';
import type { MediaWords } from './media.js';

export type { BufferParams, ExtraBufferReason, HostCopy, HostCopyLocale } from './core.js';

/** The words Italian answers a boolean with. */
const YES_NO: { readonly yes: string; readonly no: string } = { yes: 'sì', no: 'no' };

/** What separates the members of a list in Italian. */
const LIST_SEPARATOR: string = ', ';

/** The marks Italian prints between digits, and when it starts grouping. */
const NUMERIC: DisplayWords['numeric'] = { group: '.', decimal: ',', minimumGroupingDigits: 2 };

/** The month names Italian reads, January first. */
const MONTHS: readonly string[] = [
  'gennaio',
  'febbraio',
  'marzo',
  'aprile',
  'maggio',
  'giugno',
  'luglio',
  'agosto',
  'settembre',
  'ottobre',
  'novembre',
  'dicembre',
];

/** What Italian places between a date and the clock that follows it. */
const INSTANT_GLUE: string = ', ';

/** The unit names Italian reads for a duration. */
const DURATION_FORMS: DisplayWords['durationUnits'] = Object.freeze({
  hours: { one: 'ora', other: 'ore' },
  minutes: { one: 'minuto', other: 'minuti' },
  seconds: { one: 'secondo', other: 'secondi' },
});

/** The noun a list of unspellable records is counted with. */
const ROW_NOUNS: DisplayWords['rowNouns'] = { one: 'riga', other: 'righe' };

/** Where Italian places a currency mark beside the amount. */
const MONEY: DisplayWords['money'] = { side: 'after', gap: '\u00A0' };

/** The metre symbol beside a coordinate accuracy radius. */
const METRE: string = 'm';

/** The byte-size unit symbols Italian prints. */
const BYTE_UNITS: DisplayWords['byteUnits'] = LATIN_BYTE_UNITS;

/** How Italian writes a civil date, and the glue before a clock. */
const DATE: DateWords = {
  kind: 'named',
  months: MONTHS,
  style: 'day-month-year',
  dateTimeGlue: INSTANT_GLUE,
};

/** The media nouns Italian names a file with. */
const MEDIA_NOUNS: MediaWords['nouns'] = {
  image: 'immagine',
  audio: 'file audio',
  video: 'video',
  file: 'file',
};

/** The plural of each media noun. */
const MEDIA_PLURALS: MediaWords['plurals'] = {
  image: 'immagini',
  audio: 'file audio',
  video: 'video',
  file: 'file',
};

/** What Italian calls a type this field does not take. */
const UNKNOWN_TYPE: { readonly one: string; readonly many: string } = {
  one: 'un tipo che questo campo non accetta',
  many: 'altri tipi di file',
};

/** How Italian frames a media type in a sentence. */
const MEDIA: MediaWords = {
  nouns: MEDIA_NOUNS,
  plurals: MEDIA_PLURALS,
  unknownType: UNKNOWN_TYPE.one,
  unknownTypes: UNKNOWN_TYPE.many,
  separator: ' o ',
  grammar: {
    kind: 'gendered',
    articles: {
      image: 'una',
      audio: 'un',
      video: 'un',
      file: 'un',
    },
    compound: false,
    vowelElision: { from: 'una', to: "un'" },
  },
};

/** The Italian value vocabulary the display port and the media constraint sentence read. */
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

/** The sentences only this renderer states, in Italian. */
const OWNED: OwnedHostCopy = {
  optionsNeedDependencies: (labels) =>
    labels.length === 0
      ? 'Compila prima i campi precedenti necessari per vedere le opzioni.'
      : `Rispondi prima a ${labels.join(LIST_SEPARATOR)} per vedere le opzioni.`,
  screenUnavailable: (screenId) => `Questo modulo non può essere inviato (${screenId}).`,
  positionClear: (label) => `Cancella ${label}`,
  searchOptions: (label) => `Cerca in ${label}`,
  stepPrevious: () => 'Precedente',
  stepNext: () => 'Avanti',
  timeFormat: () => 'Usa il formato HH:MM o HH:MM:SS.',
  instantFormat: () => 'Usa il formato AAAA-MM-GGTHH:mm:ss.sssZ.',
  cacheLoading: () => 'Apertura del modulo salvato…',
  cacheOpenFailed: () => "Questo modulo non può essere aperto dall'archivio locale.",
  cacheOpenFailedDetail: () =>
    'Non è stato possibile leggere la copia salvata. Riprova e cerca un aggiornamento se il problema continua.',
  cacheReopenFailed: () =>
    "Non è stato possibile riaprire l'archivio locale. Le tue risposte sono ancora su questa schermata.",
  cacheOffline: () => 'Questo modulo non può essere aperto senza connessione.',
  cacheRetry: () => 'Riprova',
  cacheSubmit: () => 'Invia',
  cacheSubmitWriteFailed: () =>
    "L'archivio locale ha rifiutato il salvataggio. Le tue risposte sono ancora su questa schermata, quindi riprova.",
  cacheSubmitInvalid: () =>
    'Il modulo non è stato inviato. Controlla i campi evidenziati e riprova.',
  cacheSavedQueued: () => 'Salvato su questo dispositivo. Sarà inviato quando torni online.',
  cacheSavedExisting: () =>
    'Era già salvato su questo dispositivo. Sarà inviato quando torni online.',
  cacheDraftTitle: () => 'Riprendere le risposte salvate?',
  cacheDraftBody: (updatedAt) =>
    `Hai risposte salvate del ${draftTimestampText(updatedAt, DATE)}. Puoi riprenderle o ricominciare.`,
  cacheDraftResume: () => 'Riprendi le risposte salvate',
  cacheDraftDiscard: () => 'Ricomincia',
  cacheDraftDiscardFailed: () =>
    'Non è stato possibile eliminare le tue risposte salvate. Sono ancora su questo dispositivo, quindi riprova.',
  cacheDraftReadFailed: () =>
    'Non è stato possibile leggere le tue risposte salvate. Nulla è stato sostituito su questo dispositivo, quindi riprova.',
  cacheRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_hash':
        return 'Il modulo salvato non corrisponde alla copia prevista. Cerca un aggiornamento e riprova.';
      case 'no_record_date':
        return 'Questo modulo richiede una data di registrazione per aprirsi offline. Aprilo dopo aver impostato una data.';
      case 'table_digest_missing':
        return 'Una tabella necessaria a questo modulo non può essere verificata su questo dispositivo. Cerca un aggiornamento e riprova.';
      case 'table_digest_mismatch':
        return 'Una tabella salvata non corrisponde al modulo che la usa. Cerca un aggiornamento e riprova.';
      case 'table_missing':
        return 'Una tabella necessaria a questo modulo non è ancora salvata su questo dispositivo. Cerca un aggiornamento e riprova.';
      case 'table_stale':
        return 'Una tabella salvata non è aggiornata per questa registrazione. Cerca un aggiornamento e riprova.';
    }
  },
  cachePublishRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_digest_mismatch':
        return 'Il modulo salvato non corrisponde alla copia prevista, quindi non è stato installato. Cerca un aggiornamento e riprova.';
      case 'artifact_conflict':
        return "Un'altra copia di questo modulo è già salvata su questo dispositivo. Cerca un aggiornamento e riprova.";
      case 'dataset_digest_mismatch':
        return 'Una tabella non corrisponde al modulo che la usa, quindi non è stato installato nulla. Cerca un aggiornamento e riprova.';
      case 'dataset_conflict':
        return "Un'altra copia di una tabella è già salvata su questo dispositivo. Cerca un aggiornamento e riprova.";
      case 'dataset_unpinned':
        return "L'aggiornamento contiene una tabella che questo modulo non usa, quindi non è stato installato nulla. Cerca un aggiornamento e riprova.";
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

/** Everything the Italian catalogue is composed from. */
const SPEC: LocaleHostCopySpec = {
  locale: 'it',
  shared: sharedFormCopy(),
  mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
  owned: OWNED,
  display: DISPLAY,
  media: MEDIA,
};

/** The Italian catalogue, composed once from this file's words. */
const SHIPPED: HostCopy = createLocaleHostCopy(SPEC);

/**
 * The Italian catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function hostCopy(projectTimeslot?: TimeslotClockProjector): HostCopy {
  return projectTimeslot === undefined ? SHIPPED : projectShippedHostCopy(SHIPPED, projectTimeslot);
}

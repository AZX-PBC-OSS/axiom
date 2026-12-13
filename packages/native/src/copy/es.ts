/**
 * `@azx-pbc/axiom-native/copy/es`: the Spanish catalogue, one language and no sibling.
 *
 * A host that already knows its language imports this door rather than the aggregate
 * `@azx-pbc/axiom-native/copy`, so its Metro bundle instantiates one language's sentences and
 * one catalogue engine, not nine. `hostCopy()` returns the aggregate door's own object for this
 * language, so a form that reads both gets one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { createMediaConstraint, sharedFormCopy } from '@azx-pbc/axiom-react/copy/es';
import type { MediaConstraintFormatters } from '@azx-pbc/axiom-react/copy/es';
import { createLocaleHostCopy, projectShippedHostCopy } from './core.js';
import type { HostCopy, LocaleHostCopySpec, OwnedHostCopy } from './core.js';
import { bytesText, draftTimestampText, LATIN_BYTE_UNITS } from './display.js';
import type { DateWords, DisplayWords } from './display.js';
import { mediaTypeNameIn, mediaTypePluralIn } from './media.js';
import type { MediaWords } from './media.js';

export type { BufferParams, ExtraBufferReason, HostCopy, HostCopyLocale } from './core.js';

/** The words Spanish answers a boolean with. */
const YES_NO: { readonly yes: string; readonly no: string } = { yes: 'Sí', no: 'No' };

/** What separates the members of a list in Spanish. */
const LIST_SEPARATOR: string = ', ';

/** The marks Spanish prints between digits, and when it starts grouping. */
const NUMERIC: DisplayWords['numeric'] = { group: '.', decimal: ',', minimumGroupingDigits: 2 };

/** The month names Spanish reads, January first. */
const MONTHS: readonly string[] = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** What Spanish places between a date and the clock that follows it. */
const INSTANT_GLUE: string = ', ';

/** The unit names Spanish reads for a duration. */
const DURATION_FORMS: DisplayWords['durationUnits'] = Object.freeze({
  hours: { one: 'hora', other: 'horas' },
  minutes: { one: 'minuto', other: 'minutos' },
  seconds: { one: 'segundo', other: 'segundos' },
});

/** The noun a list of unspellable records is counted with. */
const ROW_NOUNS: DisplayWords['rowNouns'] = { one: 'fila', other: 'filas' };

/** Where Spanish places a currency mark beside the amount. */
const MONEY: DisplayWords['money'] = { side: 'after', gap: '\u00A0' };

/** The metre symbol beside a coordinate accuracy radius. */
const METRE: string = 'm';

/** The byte-size unit symbols Spanish prints. */
const BYTE_UNITS: DisplayWords['byteUnits'] = LATIN_BYTE_UNITS;

/** How Spanish writes a civil date, and the glue before a clock. */
const DATE: DateWords = {
  kind: 'named',
  months: MONTHS,
  style: 'day-de-month-de-year',
  dateTimeGlue: INSTANT_GLUE,
};

/** The media nouns Spanish names a file with. */
const MEDIA_NOUNS: MediaWords['nouns'] = {
  image: 'imagen',
  audio: 'archivo de audio',
  video: 'vídeo',
  file: 'archivo',
};

/** The plural of each media noun. */
const MEDIA_PLURALS: MediaWords['plurals'] = {
  image: 'imágenes',
  audio: 'archivos de audio',
  video: 'vídeos',
  file: 'archivos',
};

/** What Spanish calls a type this field does not take. */
const UNKNOWN_TYPE: { readonly one: string; readonly many: string } = {
  one: 'un tipo que este campo no admite',
  many: 'otros tipos de archivo',
};

/** How Spanish frames a media type in a sentence. */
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
    vowelElision: undefined,
  },
};

/** The Spanish value vocabulary the display port and the media constraint sentence read. */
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

/** The sentences only this renderer states, in Spanish. */
const OWNED: OwnedHostCopy = {
  optionsNeedDependencies: (labels) =>
    labels.length === 0
      ? 'Completa los campos previos necesarios para ver las opciones.'
      : `Responde primero a ${labels.join(LIST_SEPARATOR)} para ver las opciones.`,
  screenUnavailable: (screenId) => `Este formulario no se puede enviar (${screenId}).`,
  positionClear: (label) => `Borrar ${label}`,
  searchOptions: (label) => `Buscar en ${label}`,
  stepPrevious: () => 'Anterior',
  stepNext: () => 'Siguiente',
  timeFormat: () => 'Usa el formato HH:MM o HH:MM:SS.',
  instantFormat: () => 'Usa el formato AAAA-MM-DDTHH:mm:ss.sssZ.',
  cacheLoading: () => 'Abriendo el formulario guardado…',
  cacheOpenFailed: () => 'Este formulario no se puede abrir desde la memoria.',
  cacheOpenFailedDetail: () =>
    'La copia guardada no se pudo leer. Inténtalo de nuevo y busca una actualización si sigue fallando.',
  cacheReopenFailed: () =>
    'No se pudo volver a abrir la memoria. Tus respuestas siguen en esta pantalla.',
  cacheOffline: () => 'Este formulario no se puede abrir sin conexión.',
  cacheRetry: () => 'Reintentar',
  cacheSubmit: () => 'Enviar',
  cacheSubmitWriteFailed: () =>
    'La memoria rechazó el guardado. Tus respuestas siguen en esta pantalla, así que inténtalo de nuevo.',
  cacheSubmitInvalid: () =>
    'El formulario no se pudo enviar. Revisa los campos marcados e inténtalo de nuevo.',
  cacheSavedQueued: () =>
    'Guardado en este dispositivo. Se enviará cuando vuelvas a tener conexión.',
  cacheSavedExisting: () =>
    'Esto ya estaba guardado en este dispositivo. Se enviará cuando vuelvas a tener conexión.',
  cacheDraftTitle: () => '¿Quieres continuar con tus respuestas guardadas?',
  cacheDraftBody: (updatedAt) =>
    `Tienes respuestas guardadas de ${draftTimestampText(updatedAt, DATE)}. Puedes continuar con ellas o empezar de nuevo.`,
  cacheDraftResume: () => 'Continuar con las respuestas guardadas',
  cacheDraftDiscard: () => 'Empezar de nuevo',
  cacheDraftDiscardFailed: () =>
    'No se pudieron borrar tus respuestas guardadas. Siguen en este dispositivo, así que inténtalo de nuevo.',
  cacheDraftReadFailed: () =>
    'No se pudieron leer tus respuestas guardadas. No se reemplazó nada en este dispositivo, así que inténtalo de nuevo.',
  cacheRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_hash':
        return 'El formulario guardado no coincide con la copia esperada. Busca una actualización e inténtalo de nuevo.';
      case 'no_record_date':
        return 'Este formulario necesita una fecha de registro para abrirse sin conexión. Ábrelo con una fecha indicada.';
      case 'table_digest_missing':
        return 'Una tabla que este formulario necesita no se puede verificar en este dispositivo. Busca una actualización e inténtalo de nuevo.';
      case 'table_digest_mismatch':
        return 'Una tabla guardada no coincide con el formulario que la usa. Busca una actualización e inténtalo de nuevo.';
      case 'table_missing':
        return 'Una tabla que este formulario necesita aún no está guardada en este dispositivo. Busca una actualización e inténtalo de nuevo.';
      case 'table_stale':
        return 'Una tabla guardada está desactualizada para este registro. Busca una actualización e inténtalo de nuevo.';
    }
  },
  cachePublishRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_digest_mismatch':
        return 'El formulario guardado no coincide con la copia esperada, así que no se instaló. Busca una actualización e inténtalo de nuevo.';
      case 'artifact_conflict':
        return 'Ya hay otra copia de este formulario guardada en este dispositivo. Busca una actualización e inténtalo de nuevo.';
      case 'dataset_digest_mismatch':
        return 'Una tabla no coincide con el formulario que la usa, así que no se instaló nada. Busca una actualización e inténtalo de nuevo.';
      case 'dataset_conflict':
        return 'Ya hay otra copia de una tabla guardada en este dispositivo. Busca una actualización e inténtalo de nuevo.';
      case 'dataset_unpinned':
        return 'La actualización trae una tabla que este formulario no usa, así que no se instaló nada. Busca una actualización e inténtalo de nuevo.';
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

/** Everything the Spanish catalogue is composed from. */
const SPEC: LocaleHostCopySpec = {
  locale: 'es',
  shared: sharedFormCopy(),
  mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
  owned: OWNED,
  display: DISPLAY,
  media: MEDIA,
};

/** The Spanish catalogue, composed once from this file's words. */
const SHIPPED: HostCopy = createLocaleHostCopy(SPEC);

/**
 * The Spanish catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function hostCopy(projectTimeslot?: TimeslotClockProjector): HostCopy {
  return projectTimeslot === undefined ? SHIPPED : projectShippedHostCopy(SHIPPED, projectTimeslot);
}

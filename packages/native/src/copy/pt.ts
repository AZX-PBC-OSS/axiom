/**
 * `@azx-pbc/axiom-native/copy/pt`: the Portuguese catalogue, one language and no sibling.
 *
 * A host that already knows its language imports this door rather than the aggregate
 * `@azx-pbc/axiom-native/copy`, so its Metro bundle instantiates one language's sentences and
 * one catalogue engine, not nine. `hostCopy()` returns the aggregate door's own object for this
 * language, so a form that reads both gets one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { createMediaConstraint, sharedFormCopy } from '@azx-pbc/axiom-react/copy/pt';
import type { MediaConstraintFormatters } from '@azx-pbc/axiom-react/copy/pt';
import { createLocaleHostCopy, projectShippedHostCopy } from './core.js';
import type { HostCopy, LocaleHostCopySpec, OwnedHostCopy } from './core.js';
import { bytesText, draftTimestampText, LATIN_BYTE_UNITS } from './display.js';
import type { DateWords, DisplayWords } from './display.js';
import { mediaTypeNameIn, mediaTypePluralIn } from './media.js';
import type { MediaWords } from './media.js';

export type { BufferParams, ExtraBufferReason, HostCopy, HostCopyLocale } from './core.js';

/** The words Portuguese answers a boolean with. */
const YES_NO: { readonly yes: string; readonly no: string } = { yes: 'Sim', no: 'Não' };

/** What separates the members of a list in Portuguese. */
const LIST_SEPARATOR: string = ', ';

/** The marks Portuguese prints between digits, and when it starts grouping. */
const NUMERIC: DisplayWords['numeric'] = { group: '.', decimal: ',', minimumGroupingDigits: 1 };

/** The month names Portuguese reads, January first. */
const MONTHS: readonly string[] = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

/** What Portuguese places between a date and the clock that follows it. */
const INSTANT_GLUE: string = ', ';

/** The unit names Portuguese reads for a duration. */
const DURATION_FORMS: DisplayWords['durationUnits'] = Object.freeze({
  hours: { one: 'hora', other: 'horas' },
  minutes: { one: 'minuto', other: 'minutos' },
  seconds: { one: 'segundo', other: 'segundos' },
});

/** The noun a list of unspellable records is counted with. */
const ROW_NOUNS: DisplayWords['rowNouns'] = { one: 'linha', other: 'linhas' };

/** Where Portuguese places a currency mark beside the amount. */
const MONEY: DisplayWords['money'] = { side: 'before', gap: '\u00A0' };

/** The metre symbol beside a coordinate accuracy radius. */
const METRE: string = 'm';

/** The byte-size unit symbols Portuguese prints. */
const BYTE_UNITS: DisplayWords['byteUnits'] = LATIN_BYTE_UNITS;

/** How Portuguese writes a civil date, and the glue before a clock. */
const DATE: DateWords = {
  kind: 'named',
  months: MONTHS,
  style: 'day-de-month-de-year',
  dateTimeGlue: INSTANT_GLUE,
};

/** The media nouns Portuguese names a file with. */
const MEDIA_NOUNS: MediaWords['nouns'] = {
  image: 'imagem',
  audio: 'ficheiro de áudio',
  video: 'vídeo',
  file: 'ficheiro',
};

/** The plural of each media noun. */
const MEDIA_PLURALS: MediaWords['plurals'] = {
  image: 'imagens',
  audio: 'ficheiros de áudio',
  video: 'vídeos',
  file: 'ficheiros',
};

/** What Portuguese calls a type this field does not take. */
const UNKNOWN_TYPE: { readonly one: string; readonly many: string } = {
  one: 'um tipo que este campo não aceita',
  many: 'outros tipos de ficheiro',
};

/** How Portuguese frames a media type in a sentence. */
const MEDIA: MediaWords = {
  nouns: MEDIA_NOUNS,
  plurals: MEDIA_PLURALS,
  unknownType: UNKNOWN_TYPE.one,
  unknownTypes: UNKNOWN_TYPE.many,
  separator: ' ou ',
  grammar: {
    kind: 'gendered',
    articles: {
      image: 'uma',
      audio: 'um',
      video: 'um',
      file: 'um',
    },
    compound: false,
    vowelElision: undefined,
  },
};

/** The Portuguese value vocabulary the display port and the media constraint sentence read. */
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

/** The sentences only this renderer states, in Portuguese. */
const OWNED: OwnedHostCopy = {
  optionsNeedDependencies: (labels) =>
    labels.length === 0
      ? 'Preenche os campos anteriores necessários para ver as opções.'
      : `Responde primeiro a ${labels.join(LIST_SEPARATOR)} para ver as opções.`,
  screenUnavailable: (screenId) => `Este formulário não pode ser submetido (${screenId}).`,
  positionClear: (label) => `Limpar ${label}`,
  searchOptions: (label) => `Pesquisar em ${label}`,
  stepPrevious: () => 'Anterior',
  stepNext: () => 'Seguinte',
  timeFormat: () => 'Usa o formato HH:MM ou HH:MM:SS.',
  instantFormat: () => 'Usa o formato AAAA-MM-DDTHH:mm:ss.sssZ.',
  cacheLoading: () => 'A abrir o formulário guardado…',
  cacheOpenFailed: () => 'Este formulário não pode ser aberto a partir da memória.',
  cacheOpenFailedDetail: () =>
    'A cópia guardada não pôde ser lida. Tenta de novo e procura uma atualização se continuar a falhar.',
  cacheReopenFailed: () =>
    'Não foi possível reabrir a memória. As tuas respostas continuam neste ecrã.',
  cacheOffline: () => 'Este formulário não pode ser aberto sem ligação.',
  cacheRetry: () => 'Tentar de novo',
  cacheSubmit: () => 'Enviar',
  cacheSubmitWriteFailed: () =>
    'A memória recusou o guardado. As tuas respostas continuam neste ecrã, por isso tenta de novo.',
  cacheSubmitInvalid: () =>
    'O formulário não pôde ser enviado. Revê os campos assinalados e tenta de novo.',
  cacheSavedQueued: () => 'Guardado neste dispositivo. Será enviado quando voltares a ter ligação.',
  cacheSavedExisting: () =>
    'Isto já estava guardado neste dispositivo. Será enviado quando voltares a ter ligação.',
  cacheDraftTitle: () => 'Queres continuar com as tuas respostas guardadas?',
  cacheDraftBody: (updatedAt) =>
    `Tens respostas guardadas de ${draftTimestampText(updatedAt, DATE)}. Podes continuar com elas ou começar de novo.`,
  cacheDraftResume: () => 'Continuar com as respostas guardadas',
  cacheDraftDiscard: () => 'Começar de novo',
  cacheDraftDiscardFailed: () =>
    'Não foi possível apagar as tuas respostas guardadas. Continuam neste dispositivo, por isso tenta de novo.',
  cacheDraftReadFailed: () =>
    'Não foi possível ler as tuas respostas guardadas. Nada foi substituído neste dispositivo, por isso tenta de novo.',
  cacheRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_hash':
        return 'O formulário guardado não corresponde à cópia esperada. Procura uma atualização e tenta de novo.';
      case 'no_record_date':
        return 'Este formulário precisa de uma data de registo para abrir sem ligação. Abre-o com uma data indicada.';
      case 'table_digest_missing':
        return 'Uma tabela de que este formulário precisa não pode ser verificada neste dispositivo. Procura uma atualização e tenta de novo.';
      case 'table_digest_mismatch':
        return 'Uma tabela guardada não corresponde ao formulário que a usa. Procura uma atualização e tenta de novo.';
      case 'table_missing':
        return 'Uma tabela de que este formulário precisa ainda não está guardada neste dispositivo. Procura uma atualização e tenta de novo.';
      case 'table_stale':
        return 'Uma tabela guardada está desatualizada para este registo. Procura uma atualização e tenta de novo.';
    }
  },
  cachePublishRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_digest_mismatch':
        return 'O formulário guardado não corresponde à cópia esperada, por isso não foi instalado. Procura uma atualização e tenta de novo.';
      case 'artifact_conflict':
        return 'Já existe outra cópia deste formulário guardada neste dispositivo. Procura uma atualização e tenta de novo.';
      case 'dataset_digest_mismatch':
        return 'Uma tabela não corresponde ao formulário que a usa, por isso nada foi instalado. Procura uma atualização e tenta de novo.';
      case 'dataset_conflict':
        return 'Já existe outra cópia de uma tabela guardada neste dispositivo. Procura uma atualização e tenta de novo.';
      case 'dataset_unpinned':
        return 'A atualização traz uma tabela que este formulário não usa, por isso nada foi instalado. Procura uma atualização e tenta de novo.';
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

/** Everything the Portuguese catalogue is composed from. */
const SPEC: LocaleHostCopySpec = {
  locale: 'pt',
  shared: sharedFormCopy(),
  mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
  owned: OWNED,
  display: DISPLAY,
  media: MEDIA,
};

/** The Portuguese catalogue, composed once from this file's words. */
const SHIPPED: HostCopy = createLocaleHostCopy(SPEC);

/**
 * The Portuguese catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function hostCopy(projectTimeslot?: TimeslotClockProjector): HostCopy {
  return projectTimeslot === undefined ? SHIPPED : projectShippedHostCopy(SHIPPED, projectTimeslot);
}

/**
 * `@azx-pbc/axiom-native/copy/fr`: the French catalogue, one language and no sibling.
 *
 * A host that already knows its language imports this door rather than the aggregate
 * `@azx-pbc/axiom-native/copy`, so its Metro bundle instantiates one language's sentences and
 * one catalogue engine, not nine. `hostCopy()` returns the aggregate door's own object for this
 * language, so a form that reads both gets one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { createMediaConstraint, sharedFormCopy } from '@azx-pbc/axiom-react/copy/fr';
import type { MediaConstraintFormatters } from '@azx-pbc/axiom-react/copy/fr';
import { createLocaleHostCopy, projectShippedHostCopy } from './core.js';
import type { HostCopy, LocaleHostCopySpec, OwnedHostCopy } from './core.js';
import { bytesText, draftTimestampText } from './display.js';
import type { DateWords, DisplayWords } from './display.js';
import { mediaTypeNameIn, mediaTypePluralIn } from './media.js';
import type { MediaWords } from './media.js';

export type { BufferParams, ExtraBufferReason, HostCopy, HostCopyLocale } from './core.js';

/** The words French answers a boolean with. */
const YES_NO: { readonly yes: string; readonly no: string } = { yes: 'Oui', no: 'Non' };

/** What separates the members of a list in French. */
const LIST_SEPARATOR: string = ', ';

/** The marks French prints between digits, and when it starts grouping. */
const NUMERIC: DisplayWords['numeric'] = {
  group: '\u202F',
  decimal: ',',
  minimumGroupingDigits: 1,
};

/** The month names French reads, January first. */
const MONTHS: readonly string[] = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

/** What French places between a date and the clock that follows it. */
const INSTANT_GLUE: string = ', ';

/** The unit names French reads for a duration. */
const DURATION_FORMS: DisplayWords['durationUnits'] = Object.freeze({
  hours: { one: 'heure', other: 'heures' },
  minutes: { one: 'minute', other: 'minutes' },
  seconds: { one: 'seconde', other: 'secondes' },
});

/** The noun a list of unspellable records is counted with. */
const ROW_NOUNS: DisplayWords['rowNouns'] = { one: 'ligne', other: 'lignes' };

/** Where French places a currency mark beside the amount. */
const MONEY: DisplayWords['money'] = { side: 'after', gap: '\u00A0' };

/** The metre symbol beside a coordinate accuracy radius. */
const METRE: string = 'm';

/** The byte-size unit symbols French prints. */
const BYTE_UNITS: DisplayWords['byteUnits'] = Object.freeze({
  b: 'o',
  scaled: ['ko', 'Mo', 'Go', 'To'] as const,
});

/** How French writes a civil date, and the glue before a clock. */
const DATE: DateWords = {
  kind: 'named',
  months: MONTHS,
  style: 'day-month-year',
  dateTimeGlue: INSTANT_GLUE,
};

/** The media nouns French names a file with. */
const MEDIA_NOUNS: MediaWords['nouns'] = {
  image: 'image',
  audio: 'fichier audio',
  video: 'vidéo',
  file: 'fichier',
};

/** The plural of each media noun. */
const MEDIA_PLURALS: MediaWords['plurals'] = {
  image: 'images',
  audio: 'fichiers audio',
  video: 'vidéos',
  file: 'fichiers',
};

/** What French calls a type this field does not take. */
const UNKNOWN_TYPE: { readonly one: string; readonly many: string } = {
  one: "un type que ce champ n'accepte pas",
  many: "d'autres types de fichier",
};

/** How French frames a media type in a sentence. */
const MEDIA: MediaWords = {
  nouns: MEDIA_NOUNS,
  plurals: MEDIA_PLURALS,
  unknownType: UNKNOWN_TYPE.one,
  unknownTypes: UNKNOWN_TYPE.many,
  separator: ' ou ',
  grammar: {
    kind: 'gendered',
    articles: {
      image: 'une',
      audio: 'un',
      video: 'une',
      file: 'un',
    },
    compound: false,
    vowelElision: undefined,
  },
};

/** The French value vocabulary the display port and the media constraint sentence read. */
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

/** The sentences only this renderer states, in French. */
const OWNED: OwnedHostCopy = {
  optionsNeedDependencies: (labels) =>
    labels.length === 0
      ? 'Renseignez d’abord les champs préalables pour afficher les options.'
      : `Renseignez d’abord ${labels.join(LIST_SEPARATOR)} pour afficher les options.`,
  screenUnavailable: (screenId) => `Ce formulaire ne peut pas être envoyé (${screenId}).`,
  positionClear: (label) => `Effacer ${label}`,
  searchOptions: (label) => `Rechercher dans ${label}`,
  stepPrevious: () => 'Précédent',
  stepNext: () => 'Suivant',
  timeFormat: () => 'Utilisez le format HH:MM ou HH:MM:SS.',
  instantFormat: () => 'Utilisez le format AAAA-MM-JJTHH:mm:ss.sssZ.',
  cacheLoading: () => 'Ouverture du formulaire enregistré…',
  cacheOpenFailed: () => 'Ce formulaire ne peut pas être ouvert depuis la mémoire.',
  cacheOpenFailedDetail: () =>
    "La copie enregistrée n'a pas pu être lue. Réessayez, et cherchez une mise à jour si cela persiste.",
  cacheReopenFailed: () =>
    "La mémoire n'a pas pu être rouverte. Vos réponses sont toujours sur cet écran.",
  cacheOffline: () => 'Ce formulaire ne peut pas être ouvert hors connexion.',
  cacheRetry: () => 'Réessayer',
  cacheSubmit: () => 'Envoyer',
  cacheSubmitWriteFailed: () =>
    "La mémoire a refusé l'enregistrement. Vos réponses sont toujours sur cet écran, alors réessayez.",
  cacheSubmitInvalid: () =>
    'Le formulaire a été bloqué. Vérifiez les champs signalés et réessayez.',
  cacheSavedQueued: () => 'Enregistré sur cet appareil. Il sera envoyé à votre retour en ligne.',
  cacheSavedExisting: () =>
    'Ceci était déjà enregistré sur cet appareil. Il sera envoyé à votre retour en ligne.',
  cacheDraftTitle: () => 'Reprendre vos réponses enregistrées ?',
  cacheDraftBody: (updatedAt) =>
    `Vous avez des réponses enregistrées du ${draftTimestampText(updatedAt, DATE)}. Vous pouvez les reprendre ou recommencer.`,
  cacheDraftResume: () => 'Reprendre les réponses enregistrées',
  cacheDraftDiscard: () => 'Recommencer',
  cacheDraftDiscardFailed: () =>
    "Vos réponses enregistrées n'ont pas pu être supprimées. Elles sont toujours sur cet appareil, alors réessayez.",
  cacheDraftReadFailed: () =>
    "Vos réponses enregistrées n'ont pas pu être lues. Rien n'a été remplacé sur cet appareil, alors réessayez.",
  cacheRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_hash':
        return 'Le formulaire enregistré ne correspond pas à la copie attendue. Cherchez une mise à jour et réessayez.';
      case 'no_record_date':
        return "Ce formulaire a besoin d'une date d'enregistrement pour s'ouvrir hors connexion. Ouvrez-le avec une date renseignée.";
      case 'table_digest_missing':
        return 'Un tableau dont ce formulaire a besoin ne peut pas être vérifié sur cet appareil. Cherchez une mise à jour et réessayez.';
      case 'table_digest_mismatch':
        return "Un tableau enregistré ne correspond pas au formulaire qui l'utilise. Cherchez une mise à jour et réessayez.";
      case 'table_missing':
        return "Un tableau dont ce formulaire a besoin n'est pas encore enregistré sur cet appareil. Cherchez une mise à jour et réessayez.";
      case 'table_stale':
        return 'Un tableau enregistré est périmé pour cet enregistrement. Cherchez une mise à jour et réessayez.';
    }
  },
  cachePublishRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_digest_mismatch':
        return "Le formulaire enregistré ne correspond pas à la copie attendue, donc il n'a pas été installé. Cherchez une mise à jour et réessayez.";
      case 'artifact_conflict':
        return 'Une autre copie de ce formulaire est déjà enregistrée sur cet appareil. Cherchez une mise à jour et réessayez.';
      case 'dataset_digest_mismatch':
        return "Un tableau ne correspond pas au formulaire qui l'utilise, donc rien n'a été installé. Cherchez une mise à jour et réessayez.";
      case 'dataset_conflict':
        return "Une autre copie d'un tableau est déjà enregistrée sur cet appareil. Cherchez une mise à jour et réessayez.";
      case 'dataset_unpinned':
        return "La mise à jour apporte un tableau que ce formulaire n'utilise pas, donc rien n'a été installé. Cherchez une mise à jour et réessayez.";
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

/** Everything the French catalogue is composed from. */
const SPEC: LocaleHostCopySpec = {
  locale: 'fr',
  shared: sharedFormCopy(),
  mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
  owned: OWNED,
  display: DISPLAY,
  media: MEDIA,
};

/** The French catalogue, composed once from this file's words. */
const SHIPPED: HostCopy = createLocaleHostCopy(SPEC);

/**
 * The French catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function hostCopy(projectTimeslot?: TimeslotClockProjector): HostCopy {
  return projectTimeslot === undefined ? SHIPPED : projectShippedHostCopy(SHIPPED, projectTimeslot);
}

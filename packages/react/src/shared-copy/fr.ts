import { assertNever } from '@azx-pbc/axiom-runtime';
import type { BufferWords } from './buffer.js';
import type { DurationUnitLabels } from './duration-units.js';
import type { SharedFormCopy } from './form-copy.js';
import type {
  MediaConstraint,
  MediaConstraintFormatters,
  MediaSentences,
} from './media-constraint-core.js';
import { bindMediaConstraint } from './media-constraint-core.js';
import { countForm } from './plural.js';
import { signedTimeTextWithOrder } from './signature-core.js';

/** The French words for one refused buffered entry. */
const BUFFER_WORDS = Object.freeze<BufferWords>({
  'buffer.decimal.one_point': () => 'Utilisez un seul point décimal.',
  'buffer.decimal.digits': () =>
    'Utilisez uniquement des chiffres, avec un signe moins initial facultatif.',
  'buffer.decimal.fraction_digits': () => 'Utilisez des chiffres après le point décimal.',
  'buffer.decimal.not_canonical': () =>
    'Ce nombre ne peut pas être enregistré exactement tel que saisi.',
  'buffer.integer.digits': () => 'Utilisez uniquement des chiffres entiers.',
  'buffer.integer.no_point': () => "Un nombre entier n'a pas de point décimal.",
  'buffer.integer.not_safe': () =>
    'Ce nombre entier est trop grand pour être enregistré en toute sécurité.',
  'buffer.money.not_amount': () => 'Saisissez un montant.',
  'buffer.money.scale_exceeded': (params) =>
    `Utilisez au maximum ${String(params?.['scale'] ?? 0)} décimales.`,
  'buffer.quantity.scale_exceeded': (params) =>
    `Utilisez au maximum ${String(params?.['scale'] ?? 0)} décimales pour la quantité.`,
  'buffer.percentage.digits': () =>
    'Utilisez uniquement des chiffres entiers pour le pourcentage, avec un signe moins initial facultatif.',
  'buffer.percentage.no_point': () => "Un pourcentage n'a pas de point décimal.",
  'buffer.percentage.not_safe': () =>
    'Ce pourcentage est trop grand pour être enregistré en toute sécurité.',
  'buffer.integer.minimum': (params) => `Saisissez ${String(params?.['minimum'] ?? 0)} ou plus.`,
  'buffer.integer.maximum': (params) => `Saisissez ${String(params?.['maximum'] ?? 0)} ou moins.`,
  'buffer.integer.range': (params) =>
    `Saisissez une valeur entre ${String(params?.['minimum'] ?? 0)} et ${String(params?.['maximum'] ?? 0)}.`,
  'buffer.integer.step': (params) =>
    `Le pas déclaré est de ${String(params?.['step'] ?? 1)} ; saisissez la réponse.`,
  'buffer.phone.e164': () => 'Utilisez un numéro international, par exemple +14155550123.',
  'buffer.date.nonexistent_day': () => "Ce jour n'existe pas.",
  'buffer.date.format': () => 'Utilisez le format AAAA-MM-JJ.',
});

/** The French unit name a duration control shows beside its entry. */
const DURATION_UNIT_LABELS = Object.freeze<DurationUnitLabels>({
  hours: 'heures',
  minutes: 'minutes',
  seconds: 'secondes',
});

/** The French frames a media constraint sentence is written in. */
const MEDIA_SENTENCES = Object.freeze<MediaSentences>({
  accepted: (label, admitted, fileType) =>
    `${label} accepte ${admitted}. Le fichier est ${fileType}.`,
  bytes: (label, member, size, bound) =>
    member === 'minBytes'
      ? `${label} pèse ${size} ; le minimum est ${bound}.`
      : `${label} pèse ${size} ; la limite est ${bound}.`,
});

/**
 * A captured instant as the short civil reading a French signature line states:
 * `02/09/2026 11:00 UTC`.
 */
export function signedTimeText(iso: string): string {
  return signedTimeTextWithOrder(iso, 'day-first');
}

/** The French media constraint sentence, bound to a renderer's byte and media-type tables. */
export function createMediaConstraint(formatters: MediaConstraintFormatters): MediaConstraint {
  return bindMediaConstraint('fr', MEDIA_SENTENCES, formatters);
}

/** The French sentences, frozen where they are written. */
const SHARED_COPY: SharedFormCopy = Object.freeze<SharedFormCopy>({
  required: (label, rowName) =>
    rowName === undefined ? `${label} est obligatoire` : `${label} dans ${rowName} est obligatoire`,
  cardinality: (label, bound, count, limit) => {
    // Un minimum de zéro ne peut pas être enfreint : aucune phrase à afficher.
    if (bound === 'minItems' && limit === 0) return undefined;
    const noun = (value: number): string =>
      countForm('fr', value, { one: 'ligne', other: 'lignes' });
    return bound === 'minItems'
      ? `${label} a besoin d'au moins ${String(limit)} ${noun(limit)}. Il en contient ${String(count)}.`
      : `${label} autorise au plus ${String(limit)} ${noun(limit)}. Il en contient ${String(count)}.`;
  },
  invalidValue: (label) => `${label} n'offre plus cette valeur`,
  unavailableOption: (label) => `${label} ne peut pas être choisi avec cet enregistrement`,
  undeterminedOption: (label, optionLabel, cause) =>
    cause === 'deferred'
      ? `Impossible de vérifier si ${optionLabel} est disponible pour ${label}. Le serveur n'a pas encore répondu.`
      : `Impossible de vérifier si ${optionLabel} est disponible pour ${label}. La vérification n'a pas pu être tranchée ici.`,
  withheldMessage: () => 'Cette saisie ne satisfait pas une exigence restreinte.',
  deferredValue: () =>
    "En attente : le serveur a retenu cette valeur, elle n'a donc pas été renseignée ici.",
  notEditable: (label, access) => {
    switch (access) {
      case 'masked':
        return `${label} : la valeur vous est cachée`;
      case 'hidden':
        return `${label} : la valeur n'est pas affichée`;
      case 'write_only':
        return `${label} : vous pouvez saisir une valeur sans pouvoir la relire`;
      case 'read_only':
      case 'read_write':
        return `${label} n'est pas modifiable`;
      default:
        return assertNever(access);
    }
  },
  rowKey: (label, rowName) =>
    rowName === undefined
      ? `${label} : deux lignes partagent la même clé. Modifiez-en une pour que chaque ligne soit distincte.`
      : `${label} : une autre ligne utilise déjà ${rowName}. Choisissez-en un autre.`,
  notAnswered: (label, rowName) =>
    rowName === undefined
      ? `${label} attend encore une réponse.`
      : `${label} dans ${rowName} attend encore une réponse.`,
  rowAdded: (position, total) => `Ligne ${String(position)} sur ${String(total)} ajoutée.`,
  requiredMarker: () => 'obligatoire',
  signed: (at, covered) => {
    const parts = ['Signé'];
    if (at !== undefined) parts.push(signedTimeText(at));
    if (covered !== undefined) {
      parts.push(
        countForm('fr', covered, {
          one: `${String(covered)} champ couvert`,
          other: `${String(covered)} champs couverts`,
        }),
      );
    }
    return parts.join(' · ');
  },
  rowCount: (label, expected, actual, source, reason, ceiling) => {
    const noun = (value: number): string =>
      countForm('fr', value, { one: 'ligne', other: 'lignes' });
    return reason === undefined
      ? `${label} : ${String(expected)} ${noun(expected)} étaient attendues de ${source} ; l'enregistrement en contient ${String(actual)} ${noun(actual)}.`
      : reason === 'ceiling'
        ? `${label} : le compte ${source} dépasse la limite de ${String(ceiling ?? expected)}.`
        : `${label} : le compte ${source} n'est pas un nombre entier valide.`;
  },
  captureSignature: (label) => `Signer ${label}`,
  captureFailed: () => "Aucune signature n'a été capturée.",
  signerFailed: () => 'Le pavé de signature ne répond plus.',
  signatureUnavailable: (label) => `${label} ne peut pas être signé sur cet appareil.`,
  attachMedia: () => 'Joindre un fichier',
  removeMedia: (name) => `Retirer ${name}`,
  mediaFailed: () => "Le fichier n'a pas été joint.",
  scanBarcode: (label) => `Scanner le code-barres de ${label}`,
  barcodeScanning: () => 'Lecture du code-barres…',
  barcodeFailed: () => "Le code-barres n'a pas pu être scanné. Saisissez le code manuellement.",
  formRenderError: () =>
    'Ce formulaire n’a pas pu être affiché. Les réponses déjà saisies sont conservées.',
  sectionToggle: (title, expanded) =>
    title === undefined
      ? `${expanded ? 'Masquer' : 'Afficher'} la section`
      : `${title} : ${expanded ? 'masquer' : 'afficher'}`,
  stepsLabel: () => 'Étapes',
  stepAnnouncement: (position, total, title) =>
    `Étape ${String(position)} sur ${String(total)} : ${title}`,
  stepStateCurrent: () => 'page actuelle',
  stepStateComplete: () => 'terminée',
  stepStateUnvisited: () => 'pas encore visitée',
  stepStateBlocked: (count) =>
    countForm('fr', count, {
      one: `${String(count)} à corriger`,
      other: `${String(count)} à corriger`,
    }),
  rowsEmpty: () => 'Aucune ligne.',
  nestedListRefused: () =>
    'Cette liste contient des lignes imbriquées, que cette version ne sait pas encore afficher. Déplacez la liste intérieure au niveau supérieur du formulaire.',
  rowRemoved: (count) =>
    count === 0
      ? 'Ligne supprimée. Aucune ligne ne reste.'
      : countForm('fr', count, {
          one: `Ligne supprimée. ${String(count)} ligne reste.`,
          other: `Ligne supprimée. ${String(count)} lignes restent.`,
        }),
  rowAtPosition: (position) => `à la position ${String(position)}`,
  addRow: () => 'Ajouter une ligne',
  removeRow: (name) => `Supprimer la ligne ${name}`,
  rowRemoveFailed: () => "La ligne n'a pas été supprimée.",
  rowAddFailed: () => "La ligne n'a pas été ajoutée.",
  rowRefused: () => "l'enregistrement a refusé la modification",
  loadingOptions: () => 'Chargement des options…',
  optionsFailed: () => "Les options n'ont pas été chargées.",
  loadMoreOptions: () => 'Charger plus d’options',
  rankMoveUp: (label) => `Monter ${label}`,
  rankMoveDown: (label) => `Descendre ${label}`,
  rankRemove: (label) => `Retirer ${label}`,
  rankMoved: (label, position, total) =>
    `${label} est maintenant à la position ${String(position)} sur ${String(total)}.`,
  integerStep: (label, direction) =>
    direction === 'increase' ? `Augmenter ${label}` : `Diminuer ${label}`,
  durationUnit: (unit) => DURATION_UNIT_LABELS[unit],
  addressLine1: () => 'Ligne 1',
  addressLine2: () => 'Ligne 2',
  addressCity: () => 'Ville',
  addressRegion: () => 'Région / état',
  addressPostalCode: () => 'Code postal',
  addressCountry: () => 'Pays',
  coordinateLatitude: () => 'Latitude',
  coordinateLongitude: () => 'Longitude',
  coordinateRange: (low, high) => `Entre ${low} et ${high}`,
  coordinateOutOfRange: (member, low, high) => `${member} doit être entre ${low} et ${high}.`,
  coordinateNotDecimal: (member) =>
    `${member} : saisissez un nombre décimal, par exemple -33.8688.`,
  positionCapture: (label) => `Utiliser ma position pour ${label}`,
  positionRequesting: () => 'Demande de votre position…',
  positionIdleHint: () =>
    'Utilisez votre position actuelle ou saisissez les coordonnées ci-dessous.',
  positionManualHint: () => 'Saisissez les coordonnées ci-dessous.',
  positionDenied: () =>
    "L'autorisation de localisation a été refusée. Saisissez les coordonnées ci-dessous.",
  positionUnavailable: () =>
    'Cet appareil ne peut pas fournir de position. Saisissez les coordonnées ci-dessous.',
  positionTimedOut: () =>
    'La demande de localisation a expiré. Saisissez les coordonnées ci-dessous.',
  positionFailed: () => "La position n'a pas pu être lue.",
  positionInvalidReading: () =>
    "L'appareil a renvoyé une position hors de la plage valide. Saisissez les coordonnées ci-dessous.",
  buffer: (reason, params) => BUFFER_WORDS[reason](params),
  emptyOptions: () => 'Aucune option offerte.',
  noMatches: () => 'Aucune option ne correspond à cette recherche.',
});

/** The French sentences this catalogue shares with every renderer, as one frozen singleton. */
export function sharedFormCopy(): SharedFormCopy {
  return SHARED_COPY;
}

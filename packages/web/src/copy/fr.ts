/**
 * `@azx-pbc/axiom-web/copy/fr`: the French catalogue, and its own country-name table.
 *
 * A single-locale host imports this door rather than the aggregate `@azx-pbc/axiom-web/copy`,
 * so its bundle carries one language's sentences, one calendar table and one region table.
 * `formCopy()` is the aggregate door's own catalogue for French, so a form that reads both
 * states one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import {
  createMediaConstraint,
  sharedFormCopy,
  signedTimeText,
} from '@azx-pbc/axiom-react/copy/fr';
import { countForm } from '@azx-pbc/axiom-react/copy/mechanics';
import { fr } from 'date-fns/locale/fr';
import { COUNTRY_NAMES } from '../format/country-names/fr.js';
import type { CountryNames } from '../format/country-names/types.js';
import {
  createLocaleFormCopy,
  MEDIA_FORMATTERS,
  NO_COUNTRY_NAMES,
  projectShippedFormCopy,
} from './core.js';
import type { FormCopy, FormCopyOptions, LocaleFormCopySpec, OwnedFormCopy } from './core.js';

export type { FormCopy, FormCopyOptions, HostCopy } from './core.js';

/** The sentences only this renderer states, in French. */
const OWNED: OwnedFormCopy = {
  invalidSelection: () => "Une valeur sélectionnée n'est plus proposée",
  withheldValue: () => 'La valeur est masquée.',
  unanswered: (count) =>
    countForm('fr', count, {
      one: `${String(count)} élément n'a pas encore de réponse.`,
      other: `${String(count)} éléments n'ont pas encore de réponse.`,
    }),
  summaryHeading: () => 'Vérifiez le formulaire',
  mediaTooLarge: (size, limit) => `Ce fichier pèse ${size} ; la limite est ${limit}.`,
  mediaServerRefused: () => 'Le serveur a refusé ce fichier.',
  rowHeading: (position, key) =>
    key === '' ? `Ligne ${String(position)}` : `Ligne ${String(position)} : ${key}`,
  writeRefused: () => 'Cette modification a été refusée et la valeur est restée inchangée.',
  rankAdd: () => 'Ajouter une option…',
  rankEmpty: () => 'Choisissez une option à classer.',
  rankAddTo: (label) => `${label} : ajouter une option`,
  rankRemoved: (label, remaining) =>
    remaining === 0
      ? `${label} retiré. Aucune option ne reste.`
      : countForm('fr', remaining, {
          one: `${label} retiré. ${String(remaining)} option reste.`,
          other: `${label} retiré. ${String(remaining)} options restent.`,
        }),
  quantityAmount: (label) => `${label} : montant`,
  quantityUnit: (label) => `${label} : unité`,
  quantityStep: (label, direction) =>
    direction === 'increase' ? `Augmenter ${label} de un` : `Diminuer ${label} de un`,
  percentageSign: () => '%',
  addressCountryPlaceholder: () => 'Choisissez un pays…',
  memberScope: (label) => `dans ${label}`,
  positionAccuracyLabel: () => 'Précision',
  positionCapturedAtLabel: () => 'Capturée',
  positionCapturedAt: (iso) => signedTimeText(iso),
  selectPlaceholder: () => 'Choisissez une option…',
  freeformTagsHint: () => 'Séparez les entrées par des virgules.',
  freeformTagsCount: (count) =>
    countForm('fr', count, {
      one: `${String(count)} entrée.`,
      other: `${String(count)} entrées.`,
    }),
  deprecatedSuffix: () => ' (obsolète)',
  comboboxHint: () =>
    'Tapez pour réduire la liste, puis appuyez sur Entrée pour choisir l’option surlignée.',
};

/** The parts of a French catalogue, with the region table the caller states. */
function spec(countryNames: CountryNames): LocaleFormCopySpec {
  return {
    locale: 'fr',
    calendar: fr,
    shared: sharedFormCopy(),
    mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
    owned: OWNED,
    countryNames,
  };
}

/** The address-complete French catalogue, built once. */
let SHIPPED: FormCopy | undefined;

/**
 * The French catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function formCopy(projectTimeslot?: TimeslotClockProjector): FormCopy {
  SHIPPED ??= createLocaleFormCopy(spec(COUNTRY_NAMES));
  return projectTimeslot === undefined ? SHIPPED : projectShippedFormCopy(SHIPPED, projectTimeslot);
}

/**
 * A fresh French catalogue, with the host's region table when it states one.
 *
 * A host-composed catalogue is still recognised as a shipped one, so `useFormCopy` projects it
 * onto the provider's display clock instead of leaving its timeslots unformatted.
 */
export function createFormCopy(options?: FormCopyOptions): FormCopy {
  return createLocaleFormCopy(spec(options?.countryNames ?? NO_COUNTRY_NAMES));
}

export { COUNTRY_NAMES as countryNames };

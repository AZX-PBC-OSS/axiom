/**
 * `@azx-pbc/axiom-web/copy/it`: the Italian catalogue, and its own country-name table.
 *
 * A single-locale host imports this door rather than the aggregate `@azx-pbc/axiom-web/copy`,
 * so its bundle carries one language's sentences, one calendar table and one region table.
 * `formCopy()` is the aggregate door's own catalogue for Italian, so a form that reads both
 * states one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import {
  createMediaConstraint,
  sharedFormCopy,
  signedTimeText,
} from '@azx-pbc/axiom-react/copy/it';
import { countForm } from '@azx-pbc/axiom-react/copy/mechanics';
import { it } from 'date-fns/locale/it';
import { COUNTRY_NAMES } from '../format/country-names/it.js';
import type { CountryNames } from '../format/country-names/types.js';
import {
  createLocaleFormCopy,
  MEDIA_FORMATTERS,
  NO_COUNTRY_NAMES,
  projectShippedFormCopy,
} from './core.js';
import type { FormCopy, FormCopyOptions, LocaleFormCopySpec, OwnedFormCopy } from './core.js';

export type { FormCopy, FormCopyOptions, HostCopy } from './core.js';

/** The sentences only this renderer states, in Italian. */
const OWNED: OwnedFormCopy = {
  invalidSelection: () => 'Un valore selezionato non è più tra le opzioni',
  withheldValue: () => 'Il valore è trattenuto.',
  unanswered: (count) =>
    countForm('it', count, {
      one: `${String(count)} elemento senza risposta.`,
      other: `${String(count)} elementi senza risposta.`,
    }),
  summaryHeading: () => 'Controlla il modulo',
  mediaTooLarge: (size, limit) => `Questo file è ${size}; il limite è ${limit}.`,
  mediaServerRefused: () => 'Il server ha rifiutato questo file.',
  rowHeading: (position, key) =>
    key === '' ? `Riga ${String(position)}` : `Riga ${String(position)}: ${key}`,
  writeRefused: () => "La modifica è stata rifiutata e il valore è rimasto com'era.",
  rankAdd: () => "Aggiungi un'opzione…",
  rankEmpty: () => "Scegli un'opzione da ordinare.",
  rankAddTo: (label) => `${label}: aggiungi un'opzione`,
  rankRemoved: (label, remaining) =>
    remaining === 0
      ? `Rimosso: ${label}. L'ordine è vuoto.`
      : countForm('it', remaining, {
          one: `Rimosso: ${label}. Resta ${String(remaining)} opzione.`,
          other: `Rimosso: ${label}. Restano ${String(remaining)} opzioni.`,
        }),
  quantityAmount: (label) => `${label}: valore`,
  quantityUnit: (label) => `${label}: unità`,
  quantityStep: (label, direction) =>
    direction === 'increase' ? `Aumenta ${label} di uno` : `Riduci ${label} di uno`,
  percentageSign: () => '%',
  addressCountryPlaceholder: () => 'Scegli un paese…',
  memberScope: (label) => `nel campo ${label}`,
  positionAccuracyLabel: () => 'Precisione',
  positionCapturedAtLabel: () => 'Rilevata',
  positionCapturedAt: (iso) => signedTimeText(iso),
  selectPlaceholder: () => "Scegli un'opzione…",
  freeformTagsHint: () => 'Separa le voci con le virgole.',
  freeformTagsCount: (count) =>
    countForm('it', count, {
      one: `${String(count)} voce.`,
      other: `${String(count)} voci.`,
    }),
  deprecatedSuffix: () => ' (in disuso)',
  comboboxHint: () =>
    "Digita per restringere la lista, poi premi Invio per scegliere l'opzione evidenziata.",
};

/** The parts of an Italian catalogue, with the region table the caller states. */
function spec(countryNames: CountryNames): LocaleFormCopySpec {
  return {
    locale: 'it',
    calendar: it,
    shared: sharedFormCopy(),
    mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
    owned: OWNED,
    countryNames,
  };
}

/** The address-complete Italian catalogue, built once. */
let SHIPPED: FormCopy | undefined;

/**
 * The Italian catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function formCopy(projectTimeslot?: TimeslotClockProjector): FormCopy {
  SHIPPED ??= createLocaleFormCopy(spec(COUNTRY_NAMES));
  return projectTimeslot === undefined ? SHIPPED : projectShippedFormCopy(SHIPPED, projectTimeslot);
}

/**
 * A fresh Italian catalogue, with the host's region table when it states one.
 *
 * A host-composed catalogue is still recognised as a shipped one, so `useFormCopy` projects it
 * onto the provider's display clock instead of leaving its timeslots unformatted.
 */
export function createFormCopy(options?: FormCopyOptions): FormCopy {
  return createLocaleFormCopy(spec(options?.countryNames ?? NO_COUNTRY_NAMES));
}

export { COUNTRY_NAMES as countryNames };

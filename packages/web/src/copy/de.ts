/**
 * `@azx-pbc/axiom-web/copy/de`: the German catalogue, and its own country-name table.
 *
 * A single-locale host imports this door rather than the aggregate `@azx-pbc/axiom-web/copy`,
 * so its bundle carries one language's sentences, one calendar table and one region table.
 * `formCopy()` is the aggregate door's own catalogue for German, so a form that reads both
 * states one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import {
  createMediaConstraint,
  sharedFormCopy,
  signedTimeText,
} from '@azx-pbc/axiom-react/copy/de';
import { countForm } from '@azx-pbc/axiom-react/copy/mechanics';
import { de } from 'date-fns/locale/de';
import { COUNTRY_NAMES } from '../format/country-names/de.js';
import type { CountryNames } from '../format/country-names/types.js';
import {
  createLocaleFormCopy,
  MEDIA_FORMATTERS,
  NO_COUNTRY_NAMES,
  projectShippedFormCopy,
} from './core.js';
import type { FormCopy, FormCopyOptions, LocaleFormCopySpec, OwnedFormCopy } from './core.js';

export type { FormCopy, FormCopyOptions, HostCopy } from './core.js';

/** The sentences only this renderer states, in German. */
const OWNED: OwnedFormCopy = {
  invalidSelection: () => 'Ein ausgewählter Wert wird nicht mehr angeboten',
  withheldValue: () => 'Der Wert wird zurückgehalten.',
  unanswered: (count) =>
    countForm('de', count, {
      one: `${String(count)} Eintrag ist noch nicht beantwortet.`,
      other: `${String(count)} Einträge sind noch nicht beantwortet.`,
    }),
  summaryHeading: () => 'Bitte prüfen Sie das Formular',
  mediaTooLarge: (size, limit) => `Diese Datei ist ${size} groß; zulässig sind ${limit}.`,
  mediaServerRefused: () => 'Der Server hat diese Datei abgelehnt.',
  rowHeading: (position, key) =>
    key === '' ? `Zeile ${String(position)}` : `Zeile ${String(position)}: ${key}`,
  writeRefused: () => 'Diese Änderung wurde abgelehnt, und der Wert ist unverändert geblieben.',
  rankAdd: () => 'Option hinzufügen…',
  rankEmpty: () => 'Wählen Sie eine Option zum Sortieren.',
  rankAddTo: (label) => `${label}: Option hinzufügen`,
  rankRemoved: (label, remaining) =>
    remaining === 0
      ? `${label} entfernt. Die Reihenfolge ist leer.`
      : countForm('de', remaining, {
          one: `${label} entfernt. Es bleibt ${String(remaining)} Option.`,
          other: `${label} entfernt. Es bleiben ${String(remaining)} Optionen.`,
        }),
  quantityAmount: (label) => `${label}: Wert`,
  quantityUnit: (label) => `${label}: Einheit`,
  quantityStep: (label, direction) =>
    direction === 'increase' ? `${label} um eins erhöhen` : `${label} um eins verringern`,
  percentageSign: () => '%',
  addressCountryPlaceholder: () => 'Land auswählen…',
  memberScope: (label) => `im Feld ${label}`,
  positionAccuracyLabel: () => 'Genauigkeit',
  positionCapturedAtLabel: () => 'Erfasst',
  positionCapturedAt: (iso) => signedTimeText(iso),
  selectPlaceholder: () => 'Option wählen…',
  freeformTagsHint: () => 'Trennen Sie Einträge durch Kommas.',
  freeformTagsCount: (count) =>
    countForm('de', count, {
      one: `${String(count)} Eintrag.`,
      other: `${String(count)} Einträge.`,
    }),
  deprecatedSuffix: () => ' (veraltet)',
  comboboxHint: () =>
    'Geben Sie Text ein, um die Liste einzugrenzen, und drücken Sie dann die Eingabetaste, um die markierte Option zu wählen.',
};

/** The parts of a German catalogue, with the region table the caller states. */
function spec(countryNames: CountryNames): LocaleFormCopySpec {
  return {
    locale: 'de',
    calendar: de,
    shared: sharedFormCopy(),
    mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
    owned: OWNED,
    countryNames,
  };
}

/** The address-complete German catalogue, built once. */
let SHIPPED: FormCopy | undefined;

/**
 * The German catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function formCopy(projectTimeslot?: TimeslotClockProjector): FormCopy {
  SHIPPED ??= createLocaleFormCopy(spec(COUNTRY_NAMES));
  return projectTimeslot === undefined ? SHIPPED : projectShippedFormCopy(SHIPPED, projectTimeslot);
}

/**
 * A fresh German catalogue, with the host's region table when it states one.
 *
 * A host-composed catalogue is still recognised as a shipped one, so `useFormCopy` projects it
 * onto the provider's display clock instead of leaving its timeslots unformatted.
 */
export function createFormCopy(options?: FormCopyOptions): FormCopy {
  return createLocaleFormCopy(spec(options?.countryNames ?? NO_COUNTRY_NAMES));
}

export { COUNTRY_NAMES as countryNames };

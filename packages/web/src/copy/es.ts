/**
 * `@azx-pbc/axiom-web/copy/es`: the Spanish catalogue, and its own country-name table.
 *
 * A single-locale host imports this door rather than the aggregate `@azx-pbc/axiom-web/copy`,
 * so its bundle carries one language's sentences, one calendar table and one region table.
 * `formCopy()` is the aggregate door's own catalogue for Spanish, so a form that reads both
 * states one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import {
  createMediaConstraint,
  sharedFormCopy,
  signedTimeText,
} from '@azx-pbc/axiom-react/copy/es';
import { countForm } from '@azx-pbc/axiom-react/copy/mechanics';
import { es } from 'date-fns/locale/es';
import { COUNTRY_NAMES } from '../format/country-names/es.js';
import type { CountryNames } from '../format/country-names/types.js';
import {
  createLocaleFormCopy,
  MEDIA_FORMATTERS,
  NO_COUNTRY_NAMES,
  projectShippedFormCopy,
} from './core.js';
import type { FormCopy, FormCopyOptions, LocaleFormCopySpec, OwnedFormCopy } from './core.js';

export type { FormCopy, FormCopyOptions, HostCopy } from './core.js';

/** The sentences only this renderer states, in Spanish. */
const OWNED: OwnedFormCopy = {
  invalidSelection: () => 'Ya no se ofrece un valor seleccionado',
  withheldValue: () => 'El valor está oculto.',
  unanswered: (count) =>
    countForm('es', count, {
      one: `${String(count)} elemento aún no está respondido.`,
      other: `${String(count)} elementos aún no están respondidos.`,
    }),
  summaryHeading: () => 'Revisa el formulario',
  mediaTooLarge: (size, limit) => `El archivo pesa ${size}; el límite es ${limit}.`,
  mediaServerRefused: () => 'El servidor rechazó el archivo.',
  rowHeading: (position, key) =>
    key === '' ? `Fila ${String(position)}` : `Fila ${String(position)}: ${key}`,
  writeRefused: () => 'Ese cambio se rechazó y el valor quedó como estaba.',
  rankAdd: () => 'Añadir una opción…',
  rankEmpty: () => 'Elige una opción para ordenar.',
  rankAddTo: (label) => `${label}: añadir una opción`,
  rankRemoved: (label, remaining) =>
    remaining === 0
      ? `${label} eliminado. No quedan opciones.`
      : countForm('es', remaining, {
          one: `${label} eliminado. Queda ${String(remaining)} opción.`,
          other: `${label} eliminado. Quedan ${String(remaining)} opciones.`,
        }),
  quantityAmount: (label) => `${label}: importe`,
  quantityUnit: (label) => `${label}: unidad`,
  quantityStep: (label, direction) =>
    direction === 'increase' ? `Aumentar ${label} en uno` : `Disminuir ${label} en uno`,
  percentageSign: () => '%',
  addressCountryPlaceholder: () => 'Elige un país…',
  memberScope: (label) => `en ${label}`,
  positionAccuracyLabel: () => 'Precisión',
  positionCapturedAtLabel: () => 'Capturada',
  positionCapturedAt: (iso) => signedTimeText(iso),
  selectPlaceholder: () => 'Elige una opción…',
  freeformTagsHint: () => 'Separa las entradas con comas.',
  freeformTagsCount: (count) =>
    countForm('es', count, {
      one: `${String(count)} entrada.`,
      other: `${String(count)} entradas.`,
    }),
  deprecatedSuffix: () => ' (obsoleta)',
  comboboxHint: () => 'Escribe para acotar la lista y pulsa Intro para elegir la opción resaltada.',
};

/** The parts of a Spanish catalogue, with the region table the caller states. */
function spec(countryNames: CountryNames): LocaleFormCopySpec {
  return {
    locale: 'es',
    calendar: es,
    shared: sharedFormCopy(),
    mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
    owned: OWNED,
    countryNames,
  };
}

/** The address-complete Spanish catalogue, built once. */
let SHIPPED: FormCopy | undefined;

/**
 * The Spanish catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function formCopy(projectTimeslot?: TimeslotClockProjector): FormCopy {
  SHIPPED ??= createLocaleFormCopy(spec(COUNTRY_NAMES));
  return projectTimeslot === undefined ? SHIPPED : projectShippedFormCopy(SHIPPED, projectTimeslot);
}

/**
 * A fresh Spanish catalogue, with the host's region table when it states one.
 *
 * A host-composed catalogue is still recognised as a shipped one, so `useFormCopy` projects it
 * onto the provider's display clock instead of leaving its timeslots unformatted.
 */
export function createFormCopy(options?: FormCopyOptions): FormCopy {
  return createLocaleFormCopy(spec(options?.countryNames ?? NO_COUNTRY_NAMES));
}

export { COUNTRY_NAMES as countryNames };

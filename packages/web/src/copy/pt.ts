/**
 * `@azx-pbc/axiom-web/copy/pt`: the Portuguese catalogue, and its own country-name table.
 *
 * A single-locale host imports this door rather than the aggregate `@azx-pbc/axiom-web/copy`,
 * so its bundle carries one language's sentences, one calendar table and one region table.
 * `formCopy()` is the aggregate door's own catalogue for Portuguese, so a form that reads both
 * states one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import {
  createMediaConstraint,
  sharedFormCopy,
  signedTimeText,
} from '@azx-pbc/axiom-react/copy/pt';
import { countForm } from '@azx-pbc/axiom-react/copy/mechanics';
import { pt } from 'date-fns/locale/pt';
import { COUNTRY_NAMES } from '../format/country-names/pt.js';
import type { CountryNames } from '../format/country-names/types.js';
import {
  createLocaleFormCopy,
  MEDIA_FORMATTERS,
  NO_COUNTRY_NAMES,
  projectShippedFormCopy,
} from './core.js';
import type { FormCopy, FormCopyOptions, LocaleFormCopySpec, OwnedFormCopy } from './core.js';

export type { FormCopy, FormCopyOptions, HostCopy } from './core.js';

/** The sentences only this renderer states, in Portuguese. */
const OWNED: OwnedFormCopy = {
  invalidSelection: () => 'Um valor selecionado já não é oferecido',
  withheldValue: () => 'O valor está oculto.',
  unanswered: (count) =>
    countForm('pt', count, {
      one: `${String(count)} item ainda não foi respondido.`,
      other: `${String(count)} itens ainda não foram respondidos.`,
    }),
  summaryHeading: () => 'Verifique o formulário',
  mediaTooLarge: (size, limit) => `O ficheiro tem ${size}; o limite é ${limit}.`,
  mediaServerRefused: () => 'O servidor recusou o ficheiro.',
  rowHeading: (position, key) =>
    key === '' ? `Linha ${String(position)}` : `Linha ${String(position)}: ${key}`,
  writeRefused: () => 'Essa alteração foi recusada e o valor ficou como estava.',
  rankAdd: () => 'Adicionar uma opção…',
  rankEmpty: () => 'Escolhe uma opção para ordenar.',
  rankAddTo: (label) => `${label}: adicionar uma opção`,
  rankRemoved: (label, remaining) =>
    remaining === 0
      ? `${label} removido. Não restam opções.`
      : countForm('pt', remaining, {
          one: `${label} removido. Resta ${String(remaining)} opção.`,
          other: `${label} removido. Restam ${String(remaining)} opções.`,
        }),
  quantityAmount: (label) => `${label}: valor`,
  quantityUnit: (label) => `${label}: unidade`,
  quantityStep: (label, direction) =>
    direction === 'increase' ? `Aumentar ${label} em um` : `Diminuir ${label} em um`,
  percentageSign: () => '%',
  addressCountryPlaceholder: () => 'Escolhe um país…',
  memberScope: (label) => `em ${label}`,
  positionAccuracyLabel: () => 'Precisão',
  positionCapturedAtLabel: () => 'Capturada',
  positionCapturedAt: (iso) => signedTimeText(iso),
  selectPlaceholder: () => 'Escolhe uma opção…',
  freeformTagsHint: () => 'Separa as entradas com vírgulas.',
  freeformTagsCount: (count) =>
    countForm('pt', count, {
      one: `${String(count)} entrada.`,
      other: `${String(count)} entradas.`,
    }),
  deprecatedSuffix: () => ' (obsoleta)',
  comboboxHint: () => 'Escreve para reduzir a lista e prime Enter para escolher a opção destacada.',
};

/** The parts of a Portuguese catalogue, with the region table the caller states. */
function spec(countryNames: CountryNames): LocaleFormCopySpec {
  return {
    locale: 'pt',
    calendar: pt,
    shared: sharedFormCopy(),
    mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
    owned: OWNED,
    countryNames,
  };
}

/** The address-complete Portuguese catalogue, built once. */
let SHIPPED: FormCopy | undefined;

/**
 * The Portuguese catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function formCopy(projectTimeslot?: TimeslotClockProjector): FormCopy {
  SHIPPED ??= createLocaleFormCopy(spec(COUNTRY_NAMES));
  return projectTimeslot === undefined ? SHIPPED : projectShippedFormCopy(SHIPPED, projectTimeslot);
}

/**
 * A fresh Portuguese catalogue, with the host's region table when it states one.
 *
 * A host-composed catalogue is still recognised as a shipped one, so `useFormCopy` projects it
 * onto the provider's display clock instead of leaving its timeslots unformatted.
 */
export function createFormCopy(options?: FormCopyOptions): FormCopy {
  return createLocaleFormCopy(spec(options?.countryNames ?? NO_COUNTRY_NAMES));
}

export { COUNTRY_NAMES as countryNames };

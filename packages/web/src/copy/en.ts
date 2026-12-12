/**
 * `@azx-pbc/axiom-web/copy/en`: the English catalogue, and its own country-name table.
 *
 * A single-locale host imports this door rather than the aggregate `@azx-pbc/axiom-web/copy`,
 * so its bundle carries one language's sentences, one calendar table and one region table.
 * `formCopy()` is the aggregate door's own catalogue for English, so a form that reads both
 * states one sentence.
 *
 * `createFormCopy()` composes a fresh catalogue a host may keep beside the shipped one. It takes
 * no region table unless the host supplies one, which is what lets a form with no address field
 * drop `format/country-names/en.js` from its bundle entirely; a code it cannot name is painted
 * as its code.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import {
  createMediaConstraint,
  sharedFormCopy,
  signedTimeText,
} from '@azx-pbc/axiom-react/copy/en';
import { countForm } from '@azx-pbc/axiom-react/copy/mechanics';
import { enUS } from 'date-fns/locale/en-US';
import { COUNTRY_NAMES } from '../format/country-names/en.js';
import type { CountryNames } from '../format/country-names/types.js';
import {
  createLocaleFormCopy,
  MEDIA_FORMATTERS,
  NO_COUNTRY_NAMES,
  projectShippedFormCopy,
} from './core.js';
import type { FormCopy, FormCopyOptions, LocaleFormCopySpec, OwnedFormCopy } from './core.js';

export type { FormCopy, FormCopyOptions, HostCopy } from './core.js';

/** The sentences only this renderer states, in English. */
const OWNED: OwnedFormCopy = {
  invalidSelection: () => 'One of your answers is no longer available. Pick another.',
  withheldValue: () => 'The server did not send this value.',
  unanswered: (count) =>
    countForm('en', count, {
      one: `${String(count)} item is not answered yet.`,
      other: `${String(count)} items are not answered yet.`,
    }),
  summaryHeading: () => 'Check these answers',
  mediaTooLarge: (size, limit) => `This file is ${size}; the limit is ${limit}.`,
  mediaServerRefused: () => 'The server refused this file.',
  rowHeading: (position, key) =>
    key === '' ? `Row ${String(position)}` : `Row ${String(position)}: ${key}`,
  writeRefused: () => 'The change was not saved. The value is unchanged.',
  rankAdd: () => 'Add an option…',
  rankEmpty: () => 'Choose an option to rank.',
  rankAddTo: (label) => `Add an option to ${label}`,
  rankRemoved: (label, remaining) =>
    remaining === 0
      ? `${label} removed. No options remain.`
      : countForm('en', remaining, {
          one: `${label} removed. ${String(remaining)} option remains.`,
          other: `${label} removed. ${String(remaining)} options remain.`,
        }),
  quantityAmount: (label) => `${label}, amount`,
  quantityUnit: (label) => `${label}, unit`,
  quantityStep: (label, direction) =>
    direction === 'increase' ? `Increase ${label}` : `Decrease ${label}`,
  percentageSign: () => '%',
  addressCountryPlaceholder: () => 'Choose a country…',
  memberScope: (label) => `in ${label}`,
  positionAccuracyLabel: () => 'Accuracy',
  positionCapturedAtLabel: () => 'Captured',
  positionCapturedAt: (iso) => signedTimeText(iso),
  selectPlaceholder: () => 'Choose an option…',
  freeformTagsHint: () => 'Separate entries with commas.',
  freeformTagsCount: (count) =>
    countForm('en', count, {
      one: `${String(count)} entry.`,
      other: `${String(count)} entries.`,
    }),
  deprecatedSuffix: () => ' (no longer recommended)',
  comboboxHint: () => 'Type to narrow the list, then press Enter to choose the highlighted option.',
};

/** The parts of an English catalogue, with the region table the caller states. */
function spec(countryNames: CountryNames): LocaleFormCopySpec {
  return {
    locale: 'en',
    calendar: enUS,
    shared: sharedFormCopy(),
    mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
    owned: OWNED,
    countryNames,
  };
}

/** The address-complete English catalogue, built once. */
let SHIPPED: FormCopy | undefined;

/**
 * The English catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function formCopy(projectTimeslot?: TimeslotClockProjector): FormCopy {
  SHIPPED ??= createLocaleFormCopy(spec(COUNTRY_NAMES));
  return projectTimeslot === undefined ? SHIPPED : projectShippedFormCopy(SHIPPED, projectTimeslot);
}

/**
 * A fresh English catalogue, with the host's region table when it states one.
 *
 * A host-composed catalogue is still recognised as a shipped one, so `useFormCopy` projects it
 * onto the provider's display clock instead of leaving its timeslots unformatted.
 */
export function createFormCopy(options?: FormCopyOptions): FormCopy {
  return createLocaleFormCopy(spec(options?.countryNames ?? NO_COUNTRY_NAMES));
}

export { COUNTRY_NAMES as countryNames };

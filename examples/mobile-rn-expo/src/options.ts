import type { OptionItem } from '@azx-pbc/axiom-runtime';
import type { OptionLoader, OptionRequest } from '@azx-pbc/axiom-react';

/**
 * The device's own answers for the host option sources the fixtures declare.
 *
 * A host source belongs to whoever serves it. A served browser asks its server; a device that
 * runs offline has no server to ask, so this host answers the same `s_availability` contract from
 * the window the form states. The values are the platform's `timeslot` wire shape, which the
 * artifact validates on selection exactly as it validates one the server offered, so the picker
 * is the render tree's and not a second control.
 */

/**
 * The visit windows this service books, in the order it offers them.
 *
 * The hours are the service's own, stated in UTC because that is what the wire holds: this device
 * has no zone database, so it publishes the clock its crews keep rather than copying the
 * requested date's wall hours into a `Z` stamp and calling them a local time. The numeric ids are
 * the service's existing booking identities; adding a display name must not orphan a held slot.
 */
const BOOKABLE_WINDOWS = [
  { id: '1', name: 'Morning', start: '09:00', end: '11:00' },
  { id: '2', name: 'Midday', start: '11:00', end: '13:00' },
  { id: '3', name: 'Afternoon', start: '14:00', end: '16:00' },
] as const;

/** One dependency's wire value as the civil date the source reads, or `undefined`. */
function dateDependency(value: OptionRequest['dependsOn'][string]): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The slots one window offers; an absent bound offers none rather than a guessed date. */
export function availabilityItems(start: string): readonly OptionItem[] {
  return BOOKABLE_WINDOWS.map((window) => ({
    value: {
      slotId: `slot_${window.id}`,
      localDate: start,
      start: `${start}T${window.start}:00.000Z`,
      end: `${start}T${window.end}:00.000Z`,
    },
    // The service that books the window names it, so the label can state the hours the crew keeps
    // instead of leaving the reader the renderer's UTC-only fallback for an unlabelled slot.
    labelKey: `${window.name} callout, ${window.start} to ${window.end} UTC`,
  }));
}

/**
 * The loader registered for `s_availability`.
 *
 * `dependsOn` carries the current value of each dependency the artifact declares, so the slots
 * are the window the form holds and a change to either date is one load for one source.
 */
export const availabilitySource: OptionLoader = async (request) => {
  const start = dateDependency(request.dependsOn['f_start_date']);
  const end = dateDependency(request.dependsOn['f_end_date']);
  if (start === undefined || end === undefined) return { items: [], nextCursor: null };
  return { items: availabilityItems(start), nextCursor: null };
};

/**
 * The delivery area this device offers.
 *
 * The laptop artifact declares `us_states` as a host source precisely because the list of states
 * a shop serves belongs to the shop: a device that ships to a smaller area answers a smaller
 * page, and the artifact is unchanged. The label keys are the plain names, because the document
 * declares no catalogue entry for a list it does not own.
 */
const DELIVERY_STATES: readonly { readonly code: string; readonly name: string }[] = [
  { code: 'AK', name: 'Alaska' },
  { code: 'CA', name: 'California' },
  { code: 'HI', name: 'Hawaii' },
  { code: 'OR', name: 'Oregon' },
  { code: 'TX', name: 'Texas' },
];

/** The loader registered for `us_states`: one page, because this device ships to five states. */
export const statesSource: OptionLoader = async () => ({
  items: DELIVERY_STATES.map((state) => ({ value: state.code, labelKey: state.name })),
  nextCursor: null,
});

/** Every host source this device answers, by the id the artifact names. */
export const DEVICE_OPTION_SOURCES: Readonly<Record<string, OptionLoader>> = {
  s_availability: availabilitySource,
  us_states: statesSource,
};

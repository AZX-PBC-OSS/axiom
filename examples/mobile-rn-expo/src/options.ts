import {
  type OptionItem,
  civilFromDays,
  daysFromCivil,
  formatPlainDate,
  tryParsePlainDate,
} from '@azx-pbc/axiom-runtime';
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
 * the service's window identities; a booking is one window on one day, so the slot id below pairs
 * the window with the day it falls on and a display name cannot orphan a held slot.
 */
const BOOKABLE_WINDOWS = [
  { id: '1', start: '09:00', end: '11:00' },
  { id: '2', start: '11:00', end: '13:00' },
  { id: '3', start: '14:00', end: '16:00' },
] as const;

/** One dependency's wire value as the civil date the source reads, or `undefined`. */
function dateDependency(value: OptionRequest['dependsOn'][string]): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * The most days one answer offers.
 *
 * A booking window is a visit, not a season: a reader who states a year of dates should not wait
 * for a thousand radios, so the device answers with the first fortnight of the window it was
 * given.
 */
const MAX_BOOKABLE_DAYS = 14;

/** Every civil day of the requested window, oldest first, bounded to `MAX_BOOKABLE_DAYS`. */
function bookableDays(start: string, end: string): readonly string[] {
  const from = tryParsePlainDate(start);
  const to = tryParsePlainDate(end);
  if (from === undefined || to === undefined) return [];
  const first = daysFromCivil(from.year, from.month, from.day);
  const last = daysFromCivil(to.year, to.month, to.day);
  const days: string[] = [];
  for (let day = first; day <= last && days.length < MAX_BOOKABLE_DAYS; day += 1) {
    days.push(formatPlainDate(civilFromDays(day)));
  }
  return days;
}

/**
 * The slots a requested window offers; a window without a readable bound offers none rather than
 * a guessed date.
 *
 * A visit can fall on any day of the window the form states, so the offer states every day of it
 * and pairs each window id with the civil day in `slotId`. `labelKey` is left empty so the active
 * locale's native display port formats the date and UTC clock range instead of hard-coding English
 * prose or raw ISO dates.
 */
export function availabilityItems(start: string, end: string): readonly OptionItem[] {
  return bookableDays(start, end).flatMap((day) =>
    BOOKABLE_WINDOWS.map((window) => ({
      value: {
        slotId: `slot_${window.id}_${day}`,
        localDate: day,
        start: `${day}T${window.start}:00.000Z`,
        end: `${day}T${window.end}:00.000Z`,
      },
      labelKey: '',
    })),
  );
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
  return { items: availabilityItems(start, end), nextCursor: null };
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

/**
 * The loader registered for `us_states`.
 *
 * Returns all five delivery states for an empty query (used by the `laptop` select fixture) and
 * filters by state name or code when a host-sourced `combobox` submits `request.query`.
 */
export const statesSource: OptionLoader = async (request) => {
  const needle = request.query.trim().toLowerCase();
  const matching =
    needle === ''
      ? DELIVERY_STATES
      : DELIVERY_STATES.filter(
          (state) =>
            state.name.toLowerCase().includes(needle) || state.code.toLowerCase().includes(needle),
        );
  return {
    items: matching.map((state) => ({ value: state.code, labelKey: state.name })),
    nextCursor: null,
  };
};

/** Every host source this device answers, by the id the artifact names. */
export const DEVICE_OPTION_SOURCES: Readonly<Record<string, OptionLoader>> = {
  s_availability: availabilitySource,
  us_states: statesSource,
};

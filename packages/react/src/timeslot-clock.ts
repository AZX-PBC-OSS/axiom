import { createContext, useContext } from 'react';
import type { Context } from 'react';
import type { TimeslotValue } from '@azx-pbc/axiom-runtime';

/**
 * One timeslot projected into a host-chosen display clock's civil date and minute-of-day window.
 *
 * `localDate` is the civil date (`YYYY-MM-DD`) in the target clock, `startMinutes` and
 * `endMinutes` are minutes since midnight in that clock, and `zoneLabel` is the optional
 * host-formatted zone label shown beside the window.
 */
export interface TimeslotClockProjection {
  readonly localDate: string;
  readonly startMinutes: number;
  readonly endMinutes: number;
  readonly zoneLabel?: string | undefined;
}

/**
 * Projects a canonical `TimeslotValue` into a display clock, or returns `undefined` to fall back
 * to the slot's default representation.
 */
export type TimeslotClockProjector = (slot: TimeslotValue) => TimeslotClockProjection | undefined;

/**
 * Narrow context carrying `SessionProps.projectTimeslot`, stored off `DisplayOptions`.
 *
 * Keeping the projector in its own context ensures toggling the display clock re-renders only
 * timeslot controls that subscribe to it, never unrelated field bindings.
 */
export const TimeslotClockProjectorContext: Context<TimeslotClockProjector | undefined> =
  createContext<TimeslotClockProjector | undefined>(undefined);

/**
 * Reads the nearest provider's `projectTimeslot` projector, or `undefined` when none is installed.
 */
export function useTimeslotClockProjector(): TimeslotClockProjector | undefined {
  return useContext(TimeslotClockProjectorContext);
}

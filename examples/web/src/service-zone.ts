import {
  addDays,
  addMinutesToInstant,
  formatPlainDate,
  tryParsePlainDate,
} from '@azx-pbc/axiom-runtime';
import type { TimeslotValue } from '@azx-pbc/axiom-runtime';
import type { CivilDateString } from '@azx-pbc/axiom-web/format';

/**
 * The service's own clock, the one fact a wire timeslot cannot carry.
 *
 * A `timeslot` states the UTC instants of a window and the service-local civil date it belongs
 * to; the service's wall clock is the host's, because Axiom ships no timezone database and reads
 * no device zone. This module is that host fact for the demonstration: one fixed offset and the
 * conversions that read it. The server states its availability in service time and derives the
 * UTC instants from it; the client reads those instants back onto the service clock to label
 * them. One offset, one set of conversions, so the halves cannot disagree about the zone.
 *
 * The offset is fixed rather than a named zone. A zone's offset moves twice a year and this
 * repository owns no tzdb to move it, so the demonstration states what it can keep: a constant
 * offset. A host with a real zone resolves its offset in its own process, at the instant the
 * window starts, and passes it where these conversions are called.
 */

/** Service time is UTC minus one hour: the whole of the demonstration's zone choice. */
const SERVICE_UTC_OFFSET_MINUTES = -60;

const MINUTES_PER_DAY = 24 * 60;

/**
 * Whether the text names a day the wire can spell, branded as the date formatters take.
 *
 * The one reader both halves of the demonstration ask: the server validates the window a form
 * states and the day a record holds with it, and the client validates the `localDate` it is
 * about to label. The parse is the runtime's, so a day the engine could not read back is
 * refused here rather than painted.
 */
export function isServiceDay(value: unknown): value is CivilDateString {
  return typeof value === 'string' && tryParsePlainDate(value) !== undefined;
}

/**
 * One instant's reading on the service clock, in minutes after service midnight.
 *
 * The reading is the instant's UTC clock moved by the offset and wrapped inside the day, so a
 * window the wire spells across UTC midnight reads as the wall-clock hours the service keeps.
 * Both clocks come from the platform's UTC fields rather than a local-time read, so the answer
 * is the same in a server process and in a browser.
 */
export function serviceClockMinutes(instant: string): number | undefined {
  const at = Date.parse(instant);
  if (!Number.isFinite(at)) return undefined;
  const time = new Date(at);
  const shifted = time.getUTCHours() * 60 + time.getUTCMinutes() + SERVICE_UTC_OFFSET_MINUTES;
  const wrapped = shifted % MINUTES_PER_DAY;
  return wrapped < 0 ? wrapped + MINUTES_PER_DAY : wrapped;
}

/** The civil day one service day later. */
export function nextServiceDay(day: string): string {
  const parsed = tryParsePlainDate(day);
  if (parsed === undefined) throw new Error(`${day} is not a civil date`);
  return formatPlainDate(addDays(parsed, 1));
}

/** One window as the host states it: a service day and the service clock it is offered at. */
export interface ServiceWindowRequest {
  readonly slotId: string;
  readonly localDate: string;
  /** Minutes after service midnight; `1440` and beyond name a time on the next service day. */
  readonly fromMinutes: number;
  readonly toMinutes: number;
}

/**
 * The wire value a service-local window names.
 *
 * The service day's midnight is a UTC instant one offset away, so both bounds use the runtime's
 * exact instant arithmetic and a window ending after the service day still states a real
 * `start < end` range rather than a second day's spelling.
 */
export function serviceWindow(request: ServiceWindowRequest): TimeslotValue {
  const parsed = tryParsePlainDate(request.localDate);
  if (parsed === undefined) throw new Error(`${request.localDate} is not a civil date`);
  const midnight = `${formatPlainDate(parsed)}T00:00:00.000Z`;
  const at = (minutes: number): string =>
    addMinutesToInstant(midnight, minutes - SERVICE_UTC_OFFSET_MINUTES);
  return {
    slotId: request.slotId,
    localDate: request.localDate,
    start: at(request.fromMinutes),
    end: at(request.toMinutes),
  };
}
